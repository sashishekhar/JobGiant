import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Prisma } from "@/generated/prisma/client";
import { loadFilters } from "@/lib/config";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/log";
import { getAutomation, getMasterResume, getProfile } from "@/lib/settings";
import { deleteFile, putFile, signedUrl } from "@/lib/storage";
import { ClaudeQuotaError } from "@/llm/claude";
import { hunterConfigured } from "@/outreach/people";
import { isReferralCompany } from "@/outreach/referral";
import { candidateSummary } from "@/rank/review";
import { resolveAnswers } from "./answers";
import { findOnCompanyBoard } from "./board-match";
import { draftAnswers } from "./draft";
import { fillForm, submitForm, withBrowser } from "./fill";
import { readForm } from "./forms";
import { formUrl, targetForJob } from "./targets";
import type { FilledAnswer } from "./types";

/**
 * Applying, after tailoring. For each tailored job:
 *   read the form → answer it (rules, your approved answers, Claude drafts) →
 *   fill it in a browser and screenshot it →
 *   submit ONLY if auto-apply is on and every rule below passes; otherwise the
 *   job gets an apply kit (screenshot + answers + resume) for you to finish.
 *
 * Submitted automatically only when: auto-apply switch on · the form has no part
 * we can't fill · every required question answered with nothing awaiting your
 * approval · under the daily cap and the per-company cap · no CAPTCHA challenge ·
 * not waiting for a referral (big companies: a few days after the referral ask,
 * unless you started this one job by hand with "Apply now") · pay listed above the
 * floor or vouched for by the company's tier (jobs without listed pay can be on the
 * shortlist, but only "Apply now" submits them).
 */

const log = logger("apply");
const SCREENSHOT_DAYS = 30;

export interface ApplyStats {
  prepared: number;
  needsReview: number;
  submitted: number;
  blocked: number;
  failed: number;
  manual: number; // no supported form: apply on the job site
}

function istDayStart(now = new Date()): Date {
  const ist = new Date(now.getTime() + 5.5 * 3600_000);
  ist.setUTCHours(0, 0, 0, 0);
  return new Date(ist.getTime() - 5.5 * 3600_000);
}

async function capsAllow(companyId: number, caps: { applications_per_day: number; per_company_per_30d: number }): Promise<string | null> {
  const [today, company] = await Promise.all([
    prisma.application.count({ where: { status: "submitted", submittedAt: { gte: istDayStart() } } }),
    prisma.application.count({
      where: { status: "submitted", submittedAt: { gte: new Date(Date.now() - 30 * 86_400_000) }, job: { companyId } },
    }),
  ]);
  if (today >= caps.applications_per_day) return `daily cap (${caps.applications_per_day}) reached`;
  if (company >= caps.per_company_per_30d) return `already ${company} application(s) to this company in 30 days`;
  return null;
}

async function cleanOldScreenshots(): Promise<void> {
  const old = await prisma.application.findMany({
    where: { screenshotKey: { not: null }, updatedAt: { lt: new Date(Date.now() - SCREENSHOT_DAYS * 86_400_000) } },
    select: { id: true, screenshotKey: true },
  });
  for (const a of old) {
    await deleteFile(a.screenshotKey!).catch(() => undefined);
    await prisma.application.update({ where: { id: a.id }, data: { screenshotKey: null } });
  }
}

export async function runApply(opts: { jobId?: number; dryRun?: boolean } = {}): Promise<ApplyStats> {
  const stats: ApplyStats = { prepared: 0, needsReview: 0, submitted: 0, blocked: 0, failed: 0, manual: 0 };
  const f = loadFilters();
  const [profile, master, automation, approvedRows] = await Promise.all([
    getProfile(),
    getMasterResume(),
    getAutomation(),
    prisma.answer.findMany(),
  ]);
  const approved = new Map(approvedRows.map((r) => [r.key, r.value as string | string[]]));
  const candidate = candidateSummary(profile, master);
  await cleanOldScreenshots();

  // Tailored jobs with no application yet, plus kits waiting on you (re-checked: you may have answered since).
  const jobs = await prisma.job.findMany({
    where: opts.jobId
      ? { id: opts.jobId }
      : {
          status: "tailored",
          closedAt: null,
          OR: [{ applications: { none: {} } }, { applications: { some: { status: { in: ["needs_review", "prepared"] } } } }],
        },
    include: {
      company: { select: { id: true, name: true, atsType: true, atsToken: true, payTier: true, teamSize: true, radarCheckedAt: true } },
      resumes: { orderBy: { createdAt: "desc" }, take: 1 },
      applications: { orderBy: { createdAt: "desc" }, take: 1 },
    },
    orderBy: { score: "desc" },
  });

  const DATE = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
  for (const job of jobs) {
    const existing = job.applications[0];
    if (existing?.status === "submitted") continue; // never apply twice

    // Big company with no referral yet: start (or keep) the wait so a referral can go in first.
    // Only when outreach can actually ask someone; "Apply now" for one job (opts.jobId) skips it.
    let referralWait: string | null = null;
    if (!opts.jobId && !job.referredBy && isReferralCompany(job.company, f.outreach.referrals) && (job.referralHoldUntil || hunterConfigured())) {
      let until = job.referralHoldUntil;
      if (!until && f.outreach.referrals.hold_days > 0) {
        until = new Date(Date.now() + f.outreach.referrals.hold_days * 86_400_000);
        if (!opts.dryRun) await prisma.job.update({ where: { id: job.id }, data: { referralHoldUntil: until } });
      }
      if (until && until.getTime() > Date.now()) referralWait = `waiting for a referral until ${DATE.format(until)}`;
    }
    const resume = job.resumes[0];
    // A job site's link → the same posting on the company's own Greenhouse / Lever / Ashby board, when there is one.
    let target = targetForJob(job);
    if (!target && resume) {
      target = await findOnCompanyBoard(job, opts).catch((err) => {
        log.warn(`job ${job.id}: couldn't look for ${job.company.name}'s job board: ${(err as Error).message.slice(0, 200)}`);
        return null;
      });
    }
    const save = (data: Omit<Prisma.ApplicationUncheckedCreateInput, "jobId">) =>
      existing
        ? prisma.application.update({ where: { id: existing.id }, data })
        : prisma.application.create({ data: { ...data, jobId: job.id } });

    // The same posting can reach us from several sources; one application per form.
    if (target) {
      const twin = await prisma.application.findFirst({
        where: { status: "submitted", applyUrl: formUrl(target), jobId: { not: job.id } },
        select: { jobId: true },
      });
      if (twin) {
        log.info(`${job.company.name} — ${job.title}: already applied to this posting (job ${twin.jobId})`);
        if (!opts.dryRun) await prisma.job.update({ where: { id: job.id }, data: { status: "applied" } });
        continue;
      }
    }

    if (!target || !resume) {
      await save({ method: "manual", status: "prepared", resumeId: resume?.id, applyUrl: job.applyUrl ?? job.url, ats: null, error: resume ? null : "no tailored resume yet" });
      stats.manual++;
      continue;
    }

    try {
      const spec = await readForm(target);
      let answers = resolveAnswers(spec.questions, {
        profile,
        master,
        company: job.company.name,
        tier: job.locationTier,
        engagement: job.engagement,
        source: job.source,
        referredBy: job.referredBy,
        approved,
        ctcToBaseRatio: f.salary.ctc_to_base_ratio,
        internStipendFloor: f.salary.intern_min_stipend_inr_month,
      });

      // Keep what you already approved on this application (incl. legal ones, which are never reused elsewhere).
      const prior = new Map(((existing?.answers ?? []) as unknown as FilledAnswer[]).filter((a) => a.source === "approved").map((a) => [a.key, a]));
      answers = answers.map((a) => prior.get(a.key) ?? a);

      // Claude drafts for required questions still empty (each needs your approval).
      const missing = answers.filter((a) => a.required && a.value === null && a.source === "missing" && a.kind !== "file" && a.kind !== "location");
      if (missing.length) {
        try {
          const drafts = await draftAnswers(missing, {
            candidate,
            title: job.title,
            company: job.company.name,
            description: job.jdText,
            options: new Map(spec.questions.filter((q) => q.options).map((q) => [q.key, q.options!])),
          });
          answers = answers.map((a) => (drafts.has(a.key) ? { ...a, value: drafts.get(a.key)!, source: "draft", needsReview: true, note: "drafted by Claude — check it" } : a));
        } catch (err) {
          if (err instanceof ClaudeQuotaError) log.warn("Claude usage limit: drafts wait for the next run");
          else throw err;
        }
      }

      const waiting = answers.filter((a) => a.needsReview || (a.required && a.value === null));
      const blockers = [
        ...spec.manualReasons,
        ...(waiting.length ? [`${waiting.length} answer(s) need you`] : []),
        ...(!automation.autoApply ? ["auto-apply is off"] : []),
        // The pay floor is hard: only a listed or vouched-for pay is applied to on your behalf
        // ("Apply now" on one job is you deciding, so it goes ahead).
        ...(!opts.jobId && job.salaryStatus !== "confirmed_pass" && job.salaryStatus !== "likely_pass" ? ["pay not confirmed"] : []),
        ...(referralWait ? [referralWait] : []),
        ...(opts.dryRun ? ["dry run"] : []),
      ];
      const capBlock = blockers.length ? null : await capsAllow(job.company.id, f.caps);
      if (capBlock) blockers.push(capBlock);
      const willSubmit = blockers.length === 0;

      // Download the tailored PDF under a name a recruiter would expect.
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jobgiant-apply-"));
      const resumePath = path.join(tmp, `${profile.name.replace(/[^A-Za-z0-9]+/g, "_")}_Resume.pdf`);
      fs.writeFileSync(resumePath, Buffer.from(await (await fetch(await signedUrl(resume.pdfKey, 300))).arrayBuffer()));

      const outcome = await withBrowser(async (page) => {
        const filled = await fillForm(page, target, answers, resumePath);
        if (filled.failed.some((x) => answers.find((a) => a.key === x.key)?.required)) {
          return { filled, result: { status: "failed" as const, reason: `couldn't fill: ${filled.failed.map((x) => x.label).join("; ")}` } };
        }
        if (!willSubmit) return { filled, result: null };
        const result = await submitForm(page, target);
        const after = await page.screenshot({ fullPage: true, type: "jpeg", quality: 60 });
        return { filled: { ...filled, screenshot: after }, result };
      });
      fs.rmSync(tmp, { recursive: true, force: true });

      const shotKey = `screenshots/${job.id}-${Date.now()}.jpg`;
      await putFile(shotKey, outcome.filled.screenshot, "image/jpeg");
      if (existing?.screenshotKey) await deleteFile(existing.screenshotKey).catch(() => undefined);

      const r = outcome.result;
      const status = r ? r.status : waiting.length || spec.manualReasons.length ? "needs_review" : "prepared";
      await save({
        method: "auto",
        status,
        ats: target.type,
        applyUrl: formUrl(target),
        resumeId: resume.id,
        questions: spec.questions as unknown as Prisma.InputJsonValue,
        answers: answers as unknown as Prisma.InputJsonValue,
        needsReview: waiting.length > 0,
        error: r && r.status !== "submitted" ? r.reason : spec.manualReasons.length ? `needs you: ${spec.manualReasons.join("; ")}` : null,
        screenshotKey: shotKey,
        ...(r?.status === "submitted" ? { submittedAt: new Date() } : {}),
      });
      if (r?.status === "submitted") await prisma.job.update({ where: { id: job.id }, data: { status: "applied" } });
      if (r && r.status !== "submitted") await prisma.job.update({ where: { id: job.id }, data: { status: "manual" } });

      if (status === "submitted") stats.submitted++;
      else if (status === "blocked") stats.blocked++;
      else if (status === "failed") stats.failed++;
      else if (status === "needs_review") stats.needsReview++;
      else stats.prepared++;
      log.info(`${job.company.name} — ${job.title}: ${status}${blockers.length && !r ? ` (${blockers.join("; ")})` : r && r.status !== "submitted" ? ` — ${r.reason}` : ""}`);
    } catch (err) {
      if (err instanceof ClaudeQuotaError) break;
      stats.failed++;
      log.error(`job ${job.id}: ${(err as Error).message.slice(0, 300)}`);
      await save({ method: "auto", status: "failed", ats: target.type, applyUrl: formUrl(target), error: (err as Error).message.slice(0, 500) });
    }
  }
  log.info(`applications: ${JSON.stringify(stats)} (auto-apply ${automation.autoApply ? "ON" : "off"})`);
  return stats;
}
