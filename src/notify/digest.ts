import { LIVE_KIT } from "@/apply/kits";
import { getClaudeHealth } from "@/lib/health";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/log";
import type { OutreachStats } from "@/outreach/run";
import type { SourceStats } from "@/pipeline/fetch";
import type { RankStats } from "@/rank";
import { digestEmailBody, emailConfigured, sendEmail } from "./email";
import { escapeHtml, sendTelegram, telegramConfigured } from "./telegram";
import { emailsText, funnelText, weekStats } from "./weekly";

/**
 * The nightly digest: what's new on the shortlist, what's waiting on you, good
 * fits with unknown pay, and whether every source and budget is healthy. Sent by
 * email (Resend, email.ts) and/or Telegram, whichever is set up.
 */

const log = logger("digest");
const DIGEST_KEY = "digest";

async function lastSentAt(): Promise<Date | null> {
  const row = await prisma.setting.findUnique({ where: { key: DIGEST_KEY } });
  const at = (row?.value as { lastSentAt?: string } | null)?.lastSentAt;
  return at ? new Date(at) : null;
}

function jobLine(j: { title: string; url: string; fitScore: number | null; salaryEvidence: string | null; company: { name: string } }) {
  const fit = j.fitScore !== null ? ` · fit ${j.fitScore}` : "";
  return `• <a href="${escapeHtml(j.url)}">${escapeHtml(j.title)}</a> — ${escapeHtml(j.company.name)}${fit}\n   <i>${escapeHtml(j.salaryEvidence ?? "")}</i>`;
}

export interface Digest {
  subject: string; // the headline: new jobs, emails to send, problems
  text: string; // Telegram-style HTML, one item per line
}

export async function buildDigest(run: { fetch?: SourceStats[]; rank?: RankStats; outreach?: OutreachStats } = {}): Promise<Digest> {
  const since = (await lastSentAt()) ?? new Date(Date.now() - 86_400_000);
  const include = { company: { select: { name: true } } } as const;
  const month = new Date().toISOString().slice(0, 7);

  const [kits, shortlist, unknownSalary, openJobs, applied, budget, emails, replies, draftsWaiting, kitsWaiting] = await Promise.all([
    // Submitted ones, plus kits whose job is still open and on your list
    prisma.application.groupBy({ by: ["status", "method"], where: { updatedAt: { gte: since }, OR: [{ status: "submitted" }, LIVE_KIT] }, _count: true }),
    prisma.job.findMany({ where: { status: { in: ["shortlisted", "tailored", "manual"] }, closedAt: null }, orderBy: { score: "desc" }, take: 15, include }),
    prisma.job.findMany({
      where: { status: "new", closedAt: null, eligibility: "ok", salaryStatus: "unknown", fitScore: { gte: 7 }, rankedAt: { gte: since } },
      orderBy: { score: "desc" },
      take: 5,
      include,
    }),
    prisma.job.count({ where: { closedAt: null } }),
    prisma.application.count({ where: { status: "submitted" } }),
    prisma.budget.findUnique({ where: { month } }),
    prisma.outreach.groupBy({ by: ["status", "needsReview"], where: { kind: "initial" }, _count: true }),
    prisma.outreach.findMany({ where: { status: "replied", repliedAt: { gte: since } }, include: { person: { include: { company: { select: { name: true } } } } } }),
    prisma.outreach.count({ where: { status: "drafted" } }),
    prisma.application.count({ where: { status: { in: ["needs_review", "blocked", "failed"] }, ...LIVE_KIT } }),
  ]);
  const fresh = shortlist.filter((j) => j.firstSeen >= since || (j.rankedAt && j.rankedAt >= since && j.fitScore !== null));

  const lines: string[] = ["<b>JobGiant — nightly digest</b>"];
  const claude = await getClaudeHealth();
  if (claude.failingSince) {
    lines.push(`⚠ <b>Claude has stopped working</b> (since ${claude.failingSince.slice(0, 10)}): nothing is reviewed, tailored or drafted. Run <code>claude setup-token</code> and update the CLAUDE_CODE_OAUTH_TOKEN secret.`);
  }
  lines.push(`Shortlisted: <b>${shortlist.length}</b> · open jobs: ${openJobs} · applied: ${applied}`);
  const week = await weekStats();
  lines.push(`<b>Last 7 days</b>: ${funnelText(week)}`, `Emails: ${emailsText(week)}`);

  if (shortlist.length) {
    lines.push("", fresh.length ? `<b>New on the shortlist (${fresh.length})</b>` : "<b>Shortlist</b>");
    for (const j of (fresh.length ? fresh : shortlist).slice(0, 10)) lines.push(jobLine(j));
  } else {
    lines.push("", "Nothing passes every rule tonight.");
  }

  const count = (st: string, method?: string) => kits.filter((k) => k.status === st && (!method || k.method === method)).reduce((sum, k) => sum + k._count, 0);
  if (kits.length) {
    lines.push(
      "",
      `<b>Applications</b>: submitted ${count("submitted")} · ready ${count("prepared", "auto")} · need you ${count("needs_review")} · apply by hand ${count("prepared", "manual")}` +
        (count("blocked") ? ` · ⚠ blocked by CAPTCHA (apply by hand) ${count("blocked")}` : "") +
        (count("failed") ? ` · ⚠ couldn't submit ${count("failed")}` : ""),
    );
  }

  if (replies.length) {
    lines.push("", `<b>📬 Replies (${replies.length})</b>`);
    for (const r of replies) lines.push(`• ${escapeHtml(r.person.name)} — ${escapeHtml(r.person.company.name)}: “${escapeHtml(r.subject)}”`);
  }
  if (emails.length) {
    const n = (pred: (e: (typeof emails)[number]) => boolean) => emails.filter(pred).reduce((sum, e) => sum + e._count, 0);
    const check = n((e) => e.status === "drafted" && e.needsReview);
    lines.push(
      "",
      `<b>Emails</b>: drafts to send ${n((e) => e.status === "drafted")}${check ? ` (${check} to check first)` : ""} · ` +
        `sent ${n((e) => ["sent", "replied", "opted_out", "bounced"].includes(e.status))} · replied ${n((e) => e.status === "replied")}` +
        (run.outreach?.referralAsks ? ` · ${run.outreach.referralAsks} new referral ask(s)` : "") +
        (run.outreach?.stoppedBy ? ` · ⚠ ${escapeHtml(run.outreach.stoppedBy)}` : ""),
    );
  }

  if (unknownSalary.length) {
    lines.push("", "<b>Good fit, salary not listed</b>");
    for (const j of unknownSalary) lines.push(jobLine(j));
  }

  if (run.fetch) {
    const created = run.fetch.reduce((n, s) => n + s.created, 0);
    const failing = run.fetch.filter((s) => s.error).map((s) => s.source);
    lines.push("", `Fetched: ${created} new jobs${failing.length ? ` · ⚠ errors: ${escapeHtml(failing.join(", "))}` : ""}`);
  }
  if (run.rank) {
    lines.push(`Reviewed by Claude: ${run.rank.reviewed}${run.rank.stoppedByQuota ? " · ⚠ Claude usage limit reached, rest tomorrow" : ""}`);
  }
  if (budget) lines.push(`Apify this month: $${budget.apifyUsd.toFixed(2)} · Claude calls: ${budget.claudeCalls}`);
  if (process.env.APP_URL) lines.push("", `<a href="${escapeHtml(process.env.APP_URL)}/shortlist">Open the shortlist</a>`);

  const headline = [
    fresh.length && `${fresh.length} new on your shortlist`,
    draftsWaiting && `${draftsWaiting} email${draftsWaiting > 1 ? "s" : ""} to send`,
    kitsWaiting && `${kitsWaiting} application${kitsWaiting > 1 ? "s" : ""} need you`,
    replies.length && `${replies.length} repl${replies.length > 1 ? "ies" : "y"}`,
  ].filter(Boolean);
  const subject = `${claude.failingSince ? "⚠ Claude has stopped working · " : ""}JobGiant: ${headline.join(" · ") || "nothing new tonight"}`;
  return { subject, text: lines.join("\n") };
}

/** Sends the digest by every channel that's set up; fails only if none of them worked. */
export async function sendDigest(run: { fetch?: SourceStats[]; rank?: RankStats; outreach?: OutreachStats } = {}): Promise<boolean> {
  if (!emailConfigured() && !telegramConfigured()) {
    log.info("no digest channel set up (RESEND_API_KEY + DIGEST_EMAIL, or Telegram); skipping the digest");
    return false;
  }
  const digest = await buildDigest(run);
  const sent: string[] = [];
  const failed: string[] = [];
  const attempt = async (name: string, send: () => Promise<void>) => {
    try {
      await send();
      sent.push(name);
    } catch (err) {
      failed.push(`${name}: ${(err as Error).message}`);
    }
  };
  if (emailConfigured()) await attempt("email", () => sendEmail({ subject: digest.subject, ...digestEmailBody(digest.text) }));
  if (telegramConfigured()) await attempt("Telegram", () => sendTelegram(digest.text));
  if (!sent.length) throw new Error(`digest not sent: ${failed.join("; ")}`);
  if (failed.length) log.warn(`digest: ${failed.join("; ")}`);
  const value = { lastSentAt: new Date().toISOString() };
  await prisma.setting.upsert({ where: { key: DIGEST_KEY }, create: { key: DIGEST_KEY, value }, update: { value } });
  log.info(`digest sent by ${sent.join(" and ")}: "${digest.subject}"`);
  return true;
}
