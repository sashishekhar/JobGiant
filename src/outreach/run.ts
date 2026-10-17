import type { Company, Outreach, Prisma } from "@/generated/prisma/client";
import { loadFilters, type Profile } from "@/lib/config";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/log";
import { getAutomation, getMasterResume, getProfile } from "@/lib/settings";
import { ClaudeQuotaError } from "@/llm/claude";
import { domainOf } from "@/radar/detect";
import { findWebsites } from "@/radar/sources";
import { candidateSummary } from "@/rank/review";
import { classifyReply, draftEmail, followupEmail, frameEmail, TRIAGE_VERSION, triageCompanies, type EmailFacts, type Triage } from "./compose";
import { createDraft, deleteDraft, getThread, gmailConfigured, NotFoundError, type ThreadMessage } from "./gmail";
import { contactRank, findPeople, hunterConfigured, HunterQuotaError, hunterSearchesLeft, trustedAddress } from "./people";
import { cleanUpSkipped, queueDrafts, setStatus, unqueueAll } from "./queue";

/**
 * Hiring-manager outreach, every night:
 *   sync Gmail (sent / replied / bounced / opted out) → pause or queue drafts per
 *   the auto-email switch → write follow-ups that are due → pick companies, check
 *   they're worth it, find a contact, write a first email as a Gmail draft.
 *
 * Nothing is sent from here. Drafts labelled "JobGiant/queued" are sent by the
 * Apps Script on weekday mornings; drafts are only queued while auto-email is on
 * and the draft doesn't need your review (unverified address, failed a check).
 */

const log = logger("outreach");
const DAY = 86_400_000;
const STAGE: Record<string, string> = { pre_seed: "pre-seed", seed: "seed", series_a: "Series A", series_b: "Series B", series_c_plus: "Series C+" };
const MONTH = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric" });

export interface OutreachStats {
  sent: number;
  replied: number;
  bounced: number;
  optedOut: number;
  triaged: number;
  lookedUp: number;
  drafted: number;
  needsReview: number;
  followups: number;
  queued: number;
  unqueued: number;
  stoppedBy: string | null;
}

const newStats = (): OutreachStats => ({
  sent: 0,
  replied: 0,
  bounced: 0,
  optedOut: 0,
  triaged: 0,
  lookedUp: 0,
  drafted: 0,
  needsReview: 0,
  followups: 0,
  queued: 0,
  unqueued: 0,
  stoppedBy: null,
});

async function suppress(email: string, reason: string): Promise<void> {
  await prisma.suppression.upsert({ where: { email }, create: { email, reason }, update: { reason } });
}

// ---------- 1. what happened in Gmail ----------

const isSent = (m: ThreadMessage) => m.labelIds.includes("SENT") && !m.labelIds.includes("DRAFT");
const isDraft = (m: ThreadMessage) => m.labelIds.includes("DRAFT");

async function syncThreads(stats: OutreachStats, followupDays: number): Promise<void> {
  const rows = await prisma.outreach.findMany({ where: { gmailThreadId: { not: null }, status: { in: ["drafted", "queued", "sent"] } }, orderBy: { createdAt: "asc" } });
  const threads = new Map<string, Outreach[]>();
  for (const r of rows) threads.set(r.gmailThreadId!, [...(threads.get(r.gmailThreadId!) ?? []), r]);

  for (const [threadId, list] of threads) {
    let msgs: ThreadMessage[];
    try {
      msgs = await getThread(threadId);
    } catch (err) {
      if (!(err instanceof NotFoundError)) throw err;
      for (const r of list) if (r.status !== "sent") await setStatus(r.id, { status: "skipped", reviewNote: "draft deleted in Gmail" });
      continue;
    }

    for (const r of list) {
      if (r.status === "sent") continue;
      const after = r.createdAt.getTime() - 60_000;
      const sent = msgs.find((m) => isSent(m) && m.internalDate >= after);
      if (sent) {
        r.status = "sent";
        r.sentAt = new Date(sent.internalDate);
        const followupDue = r.kind === "initial" && r.followups === 0 ? new Date(r.sentAt.getTime() + followupDays * DAY) : null;
        await setStatus(r.id, { status: "sent", sentAt: r.sentAt, gmailMessageId: sent.id, followupDue });
        stats.sent++;
      } else if (!msgs.some((m) => isDraft(m) && m.internalDate >= after)) {
        r.status = "skipped";
        await setStatus(r.id, { status: "skipped", reviewNote: "draft deleted in Gmail" });
      }
    }

    const sentTimes = list.filter((r) => r.status === "sent" && r.sentAt).map((r) => r.sentAt!.getTime());
    if (!sentTimes.length) continue;
    const inbound = msgs.filter((m) => !m.labelIds.includes("SENT") && !isDraft(m) && m.internalDate > Math.min(...sentTimes));
    const last = inbound.at(-1);
    if (!last) continue;

    const outcome = classifyReply(last.from, last.snippet);
    for (const r of list) {
      if (r.status === "sent") await setStatus(r.id, { status: outcome, repliedAt: new Date(last.internalDate), followupDue: null });
      else if (r.status === "drafted" || r.status === "queued") {
        // A follow-up still waiting: never send it after they've answered.
        if (r.gmailDraftId) await deleteDraft(r.gmailDraftId);
        await setStatus(r.id, { status: "skipped", reviewNote: "they replied first" });
      }
    }
    const to = list[0]!.toEmail;
    if (outcome !== "replied") await suppress(to, outcome);
    if (outcome === "bounced") await prisma.emailAddr.updateMany({ where: { address: to }, data: { verification: "bounced" } });
    stats[outcome === "replied" ? "replied" : outcome === "bounced" ? "bounced" : "optedOut"]++;
    log.info(`${to}: ${outcome.replace("_", " ")}`);
  }
}

// ---------- 3. follow-ups ----------

const firstName = (person: { name: string }, method: string) => (method === "public" ? null : person.name.split(/\s+/)[0] || null);

async function writeFollowups(profile: Profile, stats: OutreachStats): Promise<void> {
  const due = await prisma.outreach.findMany({
    where: { kind: "initial", status: "sent", followups: 0, followupDue: { lte: new Date() }, gmailThreadId: { not: null } },
    include: { person: { include: { company: true, emails: true } } },
  });
  for (const o of due) {
    const msgs = await getThread(o.gmailThreadId!).catch(() => null);
    const original = msgs?.find((m) => m.id === o.gmailMessageId) ?? msgs?.find(isSent);
    if (!original?.messageIdHeader) {
      await setStatus(o.id, { followupDue: null });
      continue;
    }
    const method = o.person.emails.find((e) => e.address === o.toEmail)?.method ?? "hunter";
    const subject = /^re:/i.test(o.subject) ? o.subject : `Re: ${o.subject}`;
    const body = followupEmail({ firstName: firstName(o.person, method), company: o.person.company.name, profile });
    const d = await createDraft({ to: o.toEmail, subject, body, inReplyTo: original.messageIdHeader }, o.gmailThreadId!);
    await prisma.$transaction([
      prisma.outreach.create({
        data: { personId: o.personId, jobId: o.jobId, toEmail: o.toEmail, kind: "followup", subject, body, gmailDraftId: d.draftId, gmailMessageId: d.messageId, gmailThreadId: d.threadId },
      }),
      prisma.outreach.update({ where: { id: o.id }, data: { followups: { increment: 1 }, followupDue: null } }),
    ]);
    stats.followups++;
  }
}

// ---------- 4. new first emails ----------

type CompanyRow = Company & { _count: { people: number } };

interface Target {
  company: CompanyRow;
  job: { id: number; title: string; url: string; status: string; jdText: string; review: Prisma.JsonValue } | null;
}

const triageOf = (c: Company): Triage | null => {
  const t = (c.radarNotes as { outreach?: Triage & { v?: string } } | null)?.outreach;
  return t?.v === TRIAGE_VERSION ? t : null;
};

/** Companies to write to, best first: ones with a job on your shortlist, then the radar's best prospects. */
async function pickTargets(cfg: { min_radar_score: number; recontact_after_days: number }): Promise<Target[]> {
  const recent = await prisma.outreach.findMany({
    where: { createdAt: { gte: new Date(Date.now() - cfg.recontact_after_days * DAY) }, status: { not: "bounced" } },
    select: { person: { select: { companyId: true } } },
  });
  const skip = new Set(recent.map((r) => r.person.companyId));
  const exhausted = (c: CompanyRow) => c.peopleCheckedAt && c._count.people === 0 && !c.hiringEmail; // Hunter found nobody to email
  const targets: Target[] = [];

  const jobs = await prisma.job.findMany({
    where: { status: { in: ["shortlisted", "tailored", "applied", "manual"] }, closedAt: null, company: { blocked: false } },
    orderBy: { score: { sort: "desc", nulls: "last" } },
    include: { company: { include: { _count: { select: { people: true } } } } },
  });
  for (const j of jobs) {
    if (skip.has(j.companyId) || exhausted(j.company)) continue;
    skip.add(j.companyId);
    targets.push({ company: j.company, job: j });
  }

  // Companies that posted a hiring address asked for exactly this email, so they go first whatever their score.
  const radar = await prisma.company.findMany({
    where: { blocked: false, discoveredVia: { not: null }, OR: [{ hiringEmail: { not: null } }, { radarScore: { gte: cfg.min_radar_score }, domain: { not: null } }] },
    orderBy: { radarScore: { sort: "desc", nulls: "last" } },
    take: 300,
    include: { _count: { select: { people: true } } },
  });
  radar.sort((a, b) => Number(Boolean(b.hiringEmail)) - Number(Boolean(a.hiringEmail)));
  for (const c of radar) {
    if (skip.has(c.id) || exhausted(c) || triageOf(c)?.verdict === "skip") continue;
    skip.add(c.id);
    targets.push({ company: c, job: null });
  }
  return targets;
}

/** Claude's "is this company worth emailing" check, saved on the company so it's asked once. */
async function triage(targets: Target[], candidate: string, limit: number, stats: OutreachStats): Promise<void> {
  const todo = targets.filter((t) => !t.job && !triageOf(t.company)).slice(0, limit);
  if (!todo.length) return;
  const verdicts = await triageCompanies(
    todo.map(({ company: c }) => ({
      id: String(c.id),
      name: c.name,
      website: c.website,
      description: c.description,
      country: c.hqCountry,
      stage: c.fundingStage,
      roles: ((c.radarNotes as { roles?: string[] } | null)?.roles ?? []).slice(0, 6),
    })),
    candidate,
  );
  for (const t of todo) {
    const v = verdicts.get(String(t.company.id));
    if (!v) continue;
    const radarNotes = { ...((t.company.radarNotes as object | null) ?? {}), outreach: { ...v, v: TRIAGE_VERSION } };
    t.company = { ...t.company, radarNotes };
    await prisma.company.update({ where: { id: t.company.id }, data: { radarNotes } });
    stats.triaged++;
  }
}

/** Job-linked companies often come from a job board with no website on file; look it up so Hunter has a domain. */
async function fillDomains(targets: Target[]): Promise<void> {
  const missing = targets.filter((t) => !t.company.domain && !t.company.hiringEmail);
  if (!missing.length) return;
  const found = await findWebsites(missing.map((t) => ({ name: t.company.name, context: t.job ? `${t.job.title}. ${t.job.jdText.slice(0, 300)}` : (t.company.description ?? "") })));
  for (const t of missing) {
    const website = found.get(t.company.name);
    const domain = website ? domainOf(website) : null;
    if (!domain || (await prisma.company.findUnique({ where: { domain } }))) continue;
    await prisma.company.update({ where: { id: t.company.id }, data: { domain, website: t.company.website ?? website } });
    t.company = { ...t.company, domain, website: t.company.website ?? website! };
  }
}

function companyFacts(t: Target): EmailFacts {
  const c = t.company;
  const notes = (c.radarNotes as { roles?: string[]; sector?: string; yc_batch?: string } | null) ?? {};
  const about = [
    c.description && `What they do: ${c.description}`,
    notes.sector && `Sector: ${notes.sector}`,
    triageOf(c)?.angle && `How the candidate's work connects: ${triageOf(c)!.angle}`,
    c.fundingStage &&
      STAGE[c.fundingStage] &&
      `Recent funding: ${STAGE[c.fundingStage]} round${c.lastRoundUsdM ? ` of $${Number(c.lastRoundUsdM.toFixed(1))}M` : ""}${c.lastRoundDate ? ` (${MONTH.format(c.lastRoundDate)})` : ""}`,
    c.discoveredVia === "yc" && `Y Combinator company${notes.yc_batch ? ` (${notes.yc_batch})` : ""}`,
    c.hqCountry && `Based in: ${c.hqCountry}`,
    notes.roles?.length && `Roles they advertised: ${notes.roles.slice(0, 5).join(", ")}`,
    t.job && `Job description (start): ${t.job.jdText.slice(0, 700)}`,
  ].filter((x): x is string => Boolean(x));
  const review = t.job?.review as { why_you?: string } | null;
  return {
    company: c.name,
    about,
    contactRole: null,
    job: t.job ? { title: t.job.title, url: t.job.url, whyYou: review?.why_you ?? null, applied: t.job.status === "applied" } : null,
  };
}

/** The best not-yet-emailed contact at a company: public hiring address, then engineering leaders, founders, recruiters. */
async function bestContact(companyId: number) {
  const people = await prisma.person.findMany({ where: { companyId }, include: { emails: true, _count: { select: { outreach: true } } } });
  const addresses = people.flatMap((p) => p.emails.map((e) => e.address));
  const suppressed = new Set((await prisma.suppression.findMany({ where: { email: { in: addresses } } })).map((s) => s.email));
  return people
    .filter((p) => p._count.outreach === 0)
    .flatMap((p) => p.emails.filter((e) => e.verification !== "bounced" && !suppressed.has(e.address)).map((e) => ({ person: p, email: e, rank: e.method === "public" ? 0 : (contactRank(p.role) ?? 9) })))
    .sort((a, b) => a.rank - b.rank || (b.email.confidence ?? 0) - (a.email.confidence ?? 0))[0];
}

async function pushDraft(o: Outreach): Promise<void> {
  const d = await createDraft({ to: o.toEmail, subject: o.subject, body: o.body });
  await setStatus(o.id, { gmailDraftId: d.draftId, gmailMessageId: d.messageId, gmailThreadId: d.threadId });
}

async function writeFirstEmails(
  profile: Profile,
  candidate: string,
  cfg: ReturnType<typeof loadFilters>["outreach"],
  opts: { gmail: boolean; limit?: number },
  stats: OutreachStats,
): Promise<void> {
  const limit = opts.limit ?? cfg.drafts_per_night;
  if (limit <= 0) return;
  const targets = await pickTargets(cfg);
  await triage(targets, candidate, cfg.triage_per_night, stats);
  const worth = targets.filter((t) => t.job || triageOf(t.company)?.verdict === "email");
  await fillDomains(worth.filter((t) => t.job).slice(0, limit));

  let hunter = hunterConfigured() && cfg.hunter_lookups_per_night > 0;
  if (hunter && (await hunterSearchesLeft().catch(() => null)) === 0) {
    hunter = false;
    stats.stoppedBy = "Hunter credits used up for this month";
  }

  for (const t of worth) {
    if (stats.drafted >= limit) break;
    const c = t.company;
    const lookup = hunter && !c.peopleCheckedAt && Boolean(c.domain) && stats.lookedUp < cfg.hunter_lookups_per_night;
    if (!lookup && !c.hiringEmail && c._count.people === 0) continue; // nobody to write to (yet)
    try {
      await findPeople(c, { hunter: lookup });
      if (lookup) stats.lookedUp++;
    } catch (err) {
      if (!(err instanceof HunterQuotaError)) throw err;
      hunter = false;
      stats.stoppedBy = "Hunter credits used up for this month";
    }
    const contact = await bestContact(c.id);
    if (!contact) continue;

    const facts = { ...companyFacts(t), contactRole: contact.person.role };
    let result: Awaited<ReturnType<typeof draftEmail>>;
    try {
      result = await draftEmail(candidate, facts);
    } catch (err) {
      if (err instanceof ClaudeQuotaError) {
        stats.stoppedBy = "Claude usage limit reached";
        return;
      }
      log.warn(`${c.name}: draft failed: ${(err as Error).message.slice(0, 200)}`);
      continue;
    }

    const notes = [
      ...(trustedAddress({ method: contact.email.method as "hunter" | "public", verification: contact.email.verification, confidence: contact.email.confidence })
        ? []
        : [`address not verified (${contact.email.verification ?? "unknown"}${contact.email.confidence ? `, ${contact.email.confidence}% confidence` : ""})`]),
      ...result.problems,
    ];
    const row = await prisma.outreach.create({
      data: {
        personId: contact.person.id,
        jobId: t.job?.id ?? null,
        toEmail: contact.email.address,
        subject: result.draft.subject,
        body: frameEmail(result.draft.body, { firstName: firstName(contact.person, contact.email.method), company: c.name, profile }),
        needsReview: notes.length > 0,
        reviewNote: notes.join("; ") || null,
      },
    });
    if (opts.gmail) await pushDraft(row);
    stats.drafted++;
    if (notes.length) stats.needsReview++;
    log.info(`drafted for ${contact.person.name} (${contact.person.role ?? "contact"}) at ${c.name}${notes.length ? ` — needs review: ${notes.join("; ")}` : ""}`);
  }
}

// ---------- the run ----------

export async function runOutreach(opts: { syncOnly?: boolean; limit?: number } = {}): Promise<OutreachStats> {
  const stats = newStats();
  const filters = loadFilters();
  const cfg = filters.outreach;
  const gmail = gmailConfigured();
  if (!gmail) log.warn("Gmail isn't connected yet (run `npm run jg -- gmail:auth`): drafts are kept in the app only");

  if (gmail) {
    await syncThreads(stats, cfg.followup_after_days);
    await cleanUpSkipped();
  }
  const { autoEmail } = await getAutomation();
  if (gmail && !autoEmail) stats.unqueued = await unqueueAll();

  if (!opts.syncOnly) {
    const [profile, master] = await Promise.all([getProfile(), getMasterResume()]);
    if (gmail) {
      await writeFollowups(profile, stats);
      // Drafts written before Gmail was connected.
      for (const o of await prisma.outreach.findMany({ where: { status: "drafted", gmailDraftId: null } })) await pushDraft(o);
    }
    await writeFirstEmails(profile, candidateSummary(profile, master), cfg, { gmail, limit: opts.limit }, stats);
  }

  if (gmail && autoEmail) stats.queued = await queueDrafts(filters.caps.outreach_sends_per_day);
  log.info(
    `sent ${stats.sent} · replies ${stats.replied} · bounced ${stats.bounced} · opted out ${stats.optedOut} · ` +
      `checked ${stats.triaged} companies · ${stats.lookedUp} Hunter lookups · drafted ${stats.drafted} (${stats.needsReview} need review) · ` +
      `follow-ups ${stats.followups} · queued ${stats.queued}${stats.unqueued ? ` · unqueued ${stats.unqueued}` : ""}${stats.stoppedBy ? ` · stopped: ${stats.stoppedBy}` : ""}`,
  );
  return stats;
}
