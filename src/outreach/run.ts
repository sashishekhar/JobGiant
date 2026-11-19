import type { Company, Prisma } from "@/generated/prisma/client";
import { loadFilters, type Profile } from "@/lib/config";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/log";
import { getMasterResume, getProfile } from "@/lib/settings";
import { ClaudeQuotaError } from "@/llm/claude";
import { domainOf } from "@/radar/detect";
import { findWebsites } from "@/radar/sources";
import { candidateSummary } from "@/rank/review";
import { draftEmail, followupEmail, frameEmail, TRIAGE_VERSION, triageCompanies, type EmailFacts, type Triage } from "./compose";
import { findPeople, foundInIndia, hunterConfigured, HunterQuotaError, hunterSearchesLeft, placesFor, rankFor, trustedAddress, type Place, type Purpose } from "./people";
import { isReferralCompany, type ReferralConfig } from "./referral";

/**
 * Hiring-manager outreach, every night:
 *   write follow-ups that are due → pick companies, check they're worth it,
 *   find a contact, write a first email.
 *
 * Shortlisted jobs at big companies (referral.ts) get a referral ask to one of
 * their engineers instead of an email to a leader.
 *
 * Nothing is ever sent from here. Drafts wait in the app; you send them from
 * your own mail and mark them sent (and later replied / said no / bounced).
 * Drafts with something to check first (unverified address, failed a check)
 * carry a note.
 */

const log = logger("outreach");
const DAY = 86_400_000;
const STAGE: Record<string, string> = { pre_seed: "pre-seed", seed: "seed", series_a: "Series A", series_b: "Series B", series_c_plus: "Series C+" };
const MONTH = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric" });

export interface OutreachStats {
  triaged: number;
  lookedUp: number;
  drafted: number;
  referralAsks: number; // of drafted
  needsReview: number;
  followups: number;
  stoppedBy: string | null;
}

const newStats = (): OutreachStats => ({
  triaged: 0,
  lookedUp: 0,
  drafted: 0,
  referralAsks: 0,
  needsReview: 0,
  followups: 0,
  stoppedBy: null,
});

const setStatus = (id: number, data: Prisma.OutreachUpdateInput) => prisma.outreach.update({ where: { id }, data });

// ---------- 1. follow-ups ----------

const firstName = (person: { name: string }, method: string) => (method === "public" ? null : person.name.split(/\s+/)[0] || null);

/**
 * A week after you mark an email sent with no answer marked, a follow-up draft
 * appears. It quotes the first email, since it may not land in the same thread.
 */
async function writeFollowups(profile: Profile, followupDays: number, stats: OutreachStats): Promise<void> {
  const sent = await prisma.outreach.findMany({
    where: { kind: "initial", status: "sent", followups: 0, sentAt: { not: null } },
    include: { person: { include: { company: true, emails: true } }, job: { select: { title: true } } },
  });
  for (const o of sent) {
    const due = new Date(o.sentAt!.getTime() + followupDays * DAY);
    if (due.getTime() > Date.now()) {
      if (!o.followupDue) await setStatus(o.id, { followupDue: due }); // shown in the app
      continue;
    }
    const method = o.person.emails.find((e) => e.address === o.toEmail)?.method ?? "hunter";
    const subject = /^re:/i.test(o.subject) ? o.subject : `Re: ${o.subject}`;
    const body = followupEmail({
      firstName: firstName(o.person, method),
      company: o.person.company.name,
      profile,
      original: { sentAt: o.sentAt!, body: o.body },
      referralFor: o.purpose === "referral" ? o.job?.title : null,
    });
    await prisma.$transaction([
      prisma.outreach.create({ data: { personId: o.personId, jobId: o.jobId, toEmail: o.toEmail, kind: "followup", purpose: o.purpose, subject, body } }),
      prisma.outreach.update({ where: { id: o.id }, data: { followups: { increment: 1 }, followupDue: null } }),
    ]);
    stats.followups++;
  }
}

// ---------- 2. new first emails ----------

type CompanyRow = Company & { _count: { people: number } };

interface Target {
  company: CompanyRow;
  job: { id: number; title: string; url: string; status: string; jdText: string; review: Prisma.JsonValue; referredBy: string | null; referralHoldUntil: Date | null; locationRaw: string | null } | null;
  purpose: Purpose; // "referral" only for a job at a big company
}

const triageOf = (c: Company): Triage | null => {
  const t = (c.radarNotes as { outreach?: Triage & { v?: string } } | null)?.outreach;
  return t?.v === TRIAGE_VERSION ? t : null;
};

/** Companies to write to, best first: ones with a job on your shortlist, then the radar's best prospects. */
async function pickTargets(cfg: { min_radar_score: number; recontact_after_days: number; referrals: ReferralConfig }): Promise<Target[]> {
  const recent = await prisma.outreach.findMany({
    // A draft you discarded doesn't count: someone else at the company can still be asked.
    where: { createdAt: { gte: new Date(Date.now() - cfg.recontact_after_days * DAY) }, status: { notIn: ["bounced", "skipped"] } },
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
    if (skip.has(j.companyId)) continue;
    const purpose: Purpose = isReferralCompany(j.company, cfg.referrals) ? "referral" : "hiring";
    if (purpose === "hiring" && exhausted(j.company)) continue;
    // A referral only helps before you apply, and not once you have one.
    if (purpose === "referral" && (j.status === "applied" || j.referredBy || (j.company.referralCheckedAt && j.company._count.people === 0))) continue;
    skip.add(j.companyId);
    targets.push({ company: j.company, job: j, purpose });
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
    targets.push({ company: c, job: null, purpose: "hiring" });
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

/**
 * The best not-yet-emailed contact at a company. Hiring email: public hiring address,
 * then engineering leaders, founders, recruiters. Referral ask: engineers, then engineering managers.
 */
async function bestContact(companyId: number, purpose: Purpose) {
  const rankOf = rankFor(purpose);
  const all = await prisma.person.findMany({ where: { companyId }, include: { emails: true, _count: { select: { outreach: true } } } });
  // Referral asks go only to people found in India: someone abroad rarely answers about a role here.
  const people = purpose === "referral" ? all.filter((p) => foundInIndia(p.sourceUrl)) : all;
  const addresses = people.flatMap((p) => p.emails.map((e) => e.address));
  const suppressed = new Set((await prisma.suppression.findMany({ where: { email: { in: addresses } } })).map((s) => s.email));
  return people
    .filter((p) => p._count.outreach === 0)
    .flatMap((p) =>
      p.emails
        .filter((e) => e.verification !== "bounced" && !suppressed.has(e.address))
        .map((e) => ({ person: p, email: e, rank: e.method === "public" ? (purpose === "hiring" ? 0 : null) : rankOf(p.role) })),
    )
    .filter((x): x is typeof x & { rank: number } => x.rank !== null)
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        Number(foundInIndia(b.person.sourceUrl)) - Number(foundInIndia(a.person.sourceUrl)) ||
        (b.email.confidence ?? 0) - (a.email.confidence ?? 0),
    )[0];
}

/**
 * Where to look for contacts for a target, nearest first. Referral asks: the job's
 * city, then India. Hiring emails: India first when the role or the company is here.
 */
function placesForTarget(t: Target): Place[] | undefined {
  const loc = t.job?.locationRaw ?? "";
  if (t.purpose === "referral") return placesFor(loc);
  const indianRole = /\bindia\b/i.test(loc) || placesFor(loc).length > 1;
  if (indianRole) return placesFor(loc);
  if (t.company.hqCountry === "IN" || t.company.indiaPresence) return [{ country: "IN" }];
  return undefined;
}

async function writeFirstEmails(
  profile: Profile,
  candidate: string,
  cfg: ReturnType<typeof loadFilters>["outreach"],
  opts: { limit?: number },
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
    const referral = t.purpose === "referral";
    const checked = referral ? c.referralCheckedAt : c.peopleCheckedAt;
    const lookup = hunter && !checked && Boolean(c.domain) && stats.lookedUp < cfg.hunter_lookups_per_night;
    if (!lookup && (referral || !c.hiringEmail) && c._count.people === 0) continue; // nobody to write to (yet)
    try {
      await findPeople(c, { hunter: lookup, purpose: t.purpose, places: placesForTarget(t) });
      if (lookup) stats.lookedUp++;
    } catch (err) {
      if (!(err instanceof HunterQuotaError)) throw err;
      hunter = false; // out of credits or Hunter is down: no more lookups tonight, drafts from known contacts go on
      stats.stoppedBy = err.message;
    }
    const contact = await bestContact(c.id, t.purpose);
    if (!contact) continue;

    const facts = { ...companyFacts(t), contactRole: contact.person.role };
    let result: Awaited<ReturnType<typeof draftEmail>>;
    try {
      result = await draftEmail(candidate, facts, t.purpose);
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
    await prisma.outreach.create({
      data: {
        personId: contact.person.id,
        jobId: t.job?.id ?? null,
        toEmail: contact.email.address,
        purpose: t.purpose,
        subject: result.draft.subject,
        body: frameEmail(result.draft.body, {
          firstName: firstName(contact.person, contact.email.method),
          company: c.name,
          profile,
          job: referral && t.job ? { title: t.job.title, url: t.job.url } : null,
        }),
        needsReview: notes.length > 0,
        reviewNote: notes.join("; ") || null,
      },
    });
    // Give the referral time to land before the application goes in (apply also sets this on its own).
    if (referral && t.job && !t.job.referralHoldUntil && cfg.referrals.hold_days > 0) {
      await prisma.job.update({ where: { id: t.job.id }, data: { referralHoldUntil: new Date(Date.now() + cfg.referrals.hold_days * DAY) } });
    }
    stats.drafted++;
    if (referral) stats.referralAsks++;
    if (notes.length) stats.needsReview++;
    log.info(`${referral ? "referral ask" : "drafted"} for ${contact.person.name} (${contact.person.role ?? "contact"}) at ${c.name}${notes.length ? ` — needs review: ${notes.join("; ")}` : ""}`);
  }
}

// ---------- the run ----------

export async function runOutreach(opts: { limit?: number } = {}): Promise<OutreachStats> {
  const stats = newStats();
  const cfg = loadFilters().outreach;
  const [profile, master] = await Promise.all([getProfile(), getMasterResume()]);
  await writeFollowups(profile, cfg.followup_after_days, stats);
  await writeFirstEmails(profile, candidateSummary(profile, master), cfg, opts, stats);
  log.info(
    `checked ${stats.triaged} companies · ${stats.lookedUp} Hunter lookups · drafted ${stats.drafted} (${stats.referralAsks} referral asks, ${stats.needsReview} to check first) · ` +
      `follow-ups ${stats.followups}${stats.stoppedBy ? ` · stopped: ${stats.stoppedBy}` : ""}`,
  );
  return stats;
}
