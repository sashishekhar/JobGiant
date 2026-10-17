import type { Prisma } from "@/generated/prisma/client";
import { loadFilters, type Filters } from "@/lib/config";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/log";
import { getMasterResume, getProfile } from "@/lib/settings";
import { verifiedSkills } from "@/resume/master";
import { mapLimit } from "@/sources/http";
import { loadInrRates, type InrRates } from "./fx";
import { classifyLocation, type Tier } from "./location";
import { candidateSummary, REVIEW_PROMPT_VERSION, reviewJobs, ReviewSchema, type Review, type ReviewJob } from "./review";
import { inferMissing, judgeSalary, parseSalaryText, type Money, type SalaryFloors, type SalaryVerdict } from "./salary";
import { fresherScore, needsEnrollment, wrongBatch, yearsRequired } from "./signals";
import { canonicalSkills, skillsCoverage } from "./skills";

/**
 * Ranking, run after every fetch:
 *  1. rules for every open job: location tier, salary vs floor, experience,
 *     enrollment, the "office roles only at good companies" rule, a pre-score
 *  2. Claude reviews the best pre-scored jobs it hasn't seen (batched)
 *  3. final score + status: shortlisted / new (e.g. unknown salary) / skipped
 * Jobs you've acted on (dismissed, applied, ...) are never touched.
 */

const log = logger("rank");

const RANKABLE_STATUSES = ["new", "shortlisted", "skipped"];

type JobRow = Prisma.JobGetPayload<{ include: { company: { select: { name: true; payTier: true; blocked: true } } } }>;

interface Assessment {
  tier: Tier | null;
  salary: SalaryVerdict;
  yoeMin?: number;
  fresher: number;
  skills: number;
  needsEnrollment: boolean;
  wrongBatch: boolean;
  duplicate: boolean; // same company + same title already listed from another source
  eligibility: string;
  prescore: number;
}

const TIER_FACTOR: Record<string, number> = { A: 1, B: 0.6, C: 0.5, D: 0.4 };
const SALARY_FACTOR: Record<string, number> = { confirmed_pass: 1, likely_pass: 0.7, unknown: 0.3, unlikely: 0.1, fail: 0 };
const COMPANY_FACTOR: Record<string, number> = { T1: 1, T2: 0.8 };

/** Pay as stated by the source, else parsed from the salary text, else from a pay line in the description. */
function moneyOf(job: JobRow): Money | undefined {
  let money: Money | undefined;
  if (job.salaryMin || job.salaryMax) {
    money = {
      min: job.salaryMin ?? undefined,
      max: job.salaryMax ?? undefined,
      currency: job.currency ?? undefined,
      period: (job.salaryPeriod as Money["period"]) ?? undefined,
      ctc: job.salaryRaw ? /\bctc\b/i.test(job.salaryRaw) : undefined,
    };
  } else {
    money = parseSalaryText(job.salaryRaw);
    if (!money) {
      const payLine = job.jdText
        .split("\n")
        .find((l) => /\b(salary|compensation|ctc|stipend|pay range|base pay|lpa)\b/i.test(l) && /\d/.test(l));
      money = parseSalaryText(payLine);
    }
  }
  return money && inferMissing(money, job.source);
}

function freshness(job: JobRow, now: Date): number {
  const days = (now.getTime() - (job.postedAt ?? job.firstSeen).getTime()) / 86_400_000;
  return days <= 3 ? 1 : days <= 7 ? 0.7 : days <= 14 ? 0.4 : 0.1;
}

function eligibilityOf(a: Omit<Assessment, "eligibility" | "prescore">, payTier: string | null, f: Filters): string {
  if (a.tier === "X") return "location";
  if (a.yoeMin !== undefined && a.yoeMin > f.roles.stretch_required_yoe) return "experience";
  if (a.duplicate) return "duplicate";
  if (a.needsEnrollment) return "needs_enrollment";
  if (a.wrongBatch) return "graduation_year";
  if (a.salary.status === "fail") return "salary_below_floor";
  if (a.tier && !f.location.allowed_tiers.includes(a.tier)) return "location";
  const officeRole = a.tier === "B" || a.tier === "C";
  const goodCompany = (payTier && f.location.office_roles_require_tier.includes(payTier as never)) || a.salary.status === "confirmed_pass";
  if (officeRole && !goodCompany) return "office_role_company";
  if (a.tier === null) return "location_unclear";
  return "ok";
}

interface Ctx {
  f: Filters;
  floors: SalaryFloors;
  rates: InrRates;
  mySkills: Set<string>;
  gradYear: number;
  now: Date;
}

function assess(job: JobRow, ctx: Ctx, duplicate: boolean): Assessment {
  const { f, floors, rates, mySkills, gradYear, now } = ctx;
  const tier = classifyLocation(job);
  const salary = judgeSalary(moneyOf(job), { engagement: job.engagement, payTier: job.company.payTier, floors, rates });
  const yoeMin = job.yoeMin ?? yearsRequired(job.jdText);
  const base = {
    tier,
    salary,
    yoeMin,
    fresher: fresherScore(job.title, job.jdText, yoeMin, f.roles.stretch_required_yoe),
    skills: skillsCoverage(job.jdText, job.title, mySkills),
    needsEnrollment: job.engagement === "internship" && needsEnrollment(job.title, job.jdText),
    wrongBatch: wrongBatch(job.title, job.jdText, gradYear),
    duplicate,
  };
  const w = f.fit.weights;
  const prescore =
    100 *
    ((w.skills ?? 0) * base.skills +
      (w.fresher ?? 0) * base.fresher +
      (w.location ?? 0) * (tier ? (TIER_FACTOR[tier] ?? 0) : 0.5) +
      (w.salary ?? 0) * (SALARY_FACTOR[salary.status] ?? 0) +
      (w.company ?? 0) * (COMPANY_FACTOR[job.company.payTier ?? ""] ?? 0.4) +
      (w.freshness ?? 0) * freshness(job, now));
  const eligibility = job.company.blocked ? "blocked_company" : eligibilityOf(base, job.company.payTier, f); // you ignored the company
  return { ...base, eligibility, prescore: Math.round(prescore * 10) / 10 };
}

/** Fold the review's answers into the rule-based assessment. */
function applyReview(a: Assessment, r: Review, job: JobRow, f: Filters, floors: SalaryFloors): Assessment {
  const next = { ...a, salary: { ...a.salary } };
  // The review reads the whole description, so its "not open to India" beats header-based rules.
  if (r.india_eligible === "no") next.tier = "X";
  else if (next.tier === null && r.india_eligible === "yes") next.tier = r.workplace === "hybrid" ? "B" : r.workplace === "onsite" ? "C" : "A";
  // Many Indian postings name a city but are remote in the description.
  if ((next.tier === "B" || next.tier === "C") && r.workplace === "remote" && r.india_eligible === "yes") next.tier = "A";
  if (r.years_required !== null && next.yoeMin === undefined) next.yoeMin = r.years_required;
  if (job.engagement === "internship" && r.requires_current_enrollment) next.needsEnrollment = true;

  if (next.salary.status === "unknown") {
    const internship = job.engagement === "internship";
    const estimate = internship ? r.stipend_inr_month_estimate : r.base_salary_inr_lpa_estimate;
    if (estimate !== null) {
      const floor = internship ? floors.internMinStipendInrMonth : floors.minBaseInrLpa;
      const label = internship ? `₹${Math.round(estimate).toLocaleString("en-IN")}/month` : `₹${estimate} LPA base`;
      next.salary.evidence = `no salary listed; Claude estimates ${label} (${r.estimate_confidence} confidence)`;
      // Hard floor: only a high-confidence estimate can pass or fail a job. A lower-confidence
      // estimate far below the floor still demotes it out of the "worth a look" list.
      if (r.estimate_confidence === "high") next.salary.status = estimate >= floor ? "likely_pass" : "fail";
      else if (estimate < floor * 0.6) next.salary.status = "unlikely";
    }
  }
  return { ...next, eligibility: job.company.blocked ? "blocked_company" : eligibilityOf(next, job.company.payTier, f) };
}

// Company boards are the canonical copy of a posting (direct apply link, complete description).
const SOURCE_PRIORITY: Record<string, number> = { greenhouse: 0, lever: 0, ashby: 0 };

/**
 * The same posting often arrives from several sources (LinkedIn + Indeed +
 * Naukri ...), or once per city. Keep one per company + title: the company's
 * own board first, then the longest description. Returns the ids to skip.
 */
function findDuplicates(jobs: JobRow[]): Set<number> {
  const groups = new Map<string, JobRow[]>();
  for (const j of jobs) {
    const title = j.title.toLowerCase().replace(/\(.*?\)|remote|hybrid|onsite|[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
    const key = `${j.companyId}|${title}`;
    groups.set(key, [...(groups.get(key) ?? []), j]);
  }
  const dupes = new Set<number>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => (SOURCE_PRIORITY[a.source] ?? 1) - (SOURCE_PRIORITY[b.source] ?? 1) || b.jdText.length - a.jdText.length);
    for (const j of group.slice(1)) dupes.add(j.id);
  }
  return dupes;
}

export interface RankStats {
  ranked: number;
  reviewed: number;
  shortlisted: number;
  unknownSalary: number;
  byEligibility: Record<string, number>;
  stoppedByQuota: boolean;
}

export async function runRank(): Promise<RankStats> {
  const started = Date.now();
  const now = new Date();
  const f = loadFilters();
  const [profile, master, rates] = await Promise.all([getProfile(), getMasterResume(), loadInrRates()]);
  const floors: SalaryFloors = {
    minBaseInrLpa: f.salary.min_base_inr_lpa,
    contractorMinInrLpa: f.salary.contractor_min_inr_lpa,
    ctcToBaseRatio: f.salary.ctc_to_base_ratio,
    internMinStipendInrMonth: f.salary.intern_min_stipend_inr_month,
  };
  const gradYear = Number(profile.answers.graduation_year ?? profile.education.graduation?.slice(0, 4) ?? now.getFullYear());
  const ctx: Ctx = { f, floors, rates, mySkills: canonicalSkills(verifiedSkills(master)), gradYear, now };

  const jobs = await prisma.job.findMany({
    where: { closedAt: null, status: { in: RANKABLE_STATUSES } },
    include: { company: { select: { name: true, payTier: true, blocked: true } } },
  });
  const duplicates = findDuplicates(jobs);
  const assessed = new Map(jobs.map((j) => [j.id, assess(j, ctx, duplicates.has(j.id))]));

  // Reviews already on file stay valid until the description or the prompt changes.
  const reviewKey = (j: JobRow) => `${REVIEW_PROMPT_VERSION}:${j.jdHash}`;
  const stored = new Map<number, Review>();
  for (const j of jobs) {
    const parsed = j.reviewedHash === reviewKey(j) ? ReviewSchema.safeParse(j.review) : null;
    if (parsed?.success) stored.set(j.id, parsed.data);
  }

  const candidates = jobs
    .filter((j) => !stored.has(j.id))
    .filter((j) => ["ok", "location_unclear", "office_role_company"].includes(assessed.get(j.id)!.eligibility))
    // Only a passing salary can be shortlisted, so review those first, best pre-score first.
    .sort((x, y) => {
      const ax = assessed.get(x.id)!;
      const ay = assessed.get(y.id)!;
      const pass = (a: Assessment) => (a.salary.status === "confirmed_pass" || a.salary.status === "likely_pass" ? 1 : 0);
      return pass(ay) - pass(ax) || ay.prescore - ax.prescore;
    })
    .slice(0, f.ranking.reviews_per_night);

  let stoppedByQuota = false;
  if (candidates.length) {
    const reviewInput: ReviewJob[] = candidates.map((j) => ({
      id: String(j.id),
      title: j.title,
      company: j.company.name,
      location: [j.locationRaw, j.workplaceType].filter(Boolean).join(" · ") || "not stated",
      engagement: j.engagement === "internship" ? "internship" : j.engagement === "contractor" ? "contract" : "full-time",
      salary: j.salaryRaw ?? (j.salaryMax ? `${j.currency ?? ""} ${j.salaryMin ?? ""}-${j.salaryMax} per ${j.salaryPeriod ?? "?"}` : "not listed"),
      description: j.jdText,
    }));
    const res = await reviewJobs(reviewInput, candidateSummary(profile, master), {
      batchSize: f.ranking.review_batch_size,
      model: f.ranking.review_model,
    });
    stoppedByQuota = res.stoppedByQuota;
    for (const [id, review] of res.reviews) stored.set(Number(id), review);
    log.info(`reviewed ${res.reviews.size} of ${candidates.length} candidates${stoppedByQuota ? " (stopped: Claude usage limit)" : ""}`);
  }

  const stats: RankStats = { ranked: jobs.length, reviewed: 0, shortlisted: 0, unknownSalary: 0, byEligibility: {}, stoppedByQuota };
  await mapLimit(jobs, 8, async (job) => {
    let a = assessed.get(job.id)!;
    const review = stored.get(job.id);
    if (review) {
      a = applyReview(a, review, job, f, floors);
      stats.reviewed++;
    }
    const salaryOk = a.salary.status === "confirmed_pass" || a.salary.status === "likely_pass";
    const fitOk = review ? review.fit >= f.fit.min_fit_for_auto_apply && review.verdict !== "skip" : false;
    const status = a.eligibility !== "ok" && a.eligibility !== "location_unclear" ? "skipped" : salaryOk && fitOk ? "shortlisted" : "new";
    const score = review ? 0.5 * a.prescore + 5 * review.fit : 0.5 * a.prescore;

    stats.byEligibility[a.eligibility] = (stats.byEligibility[a.eligibility] ?? 0) + 1;
    if (status === "shortlisted") stats.shortlisted++;
    if (a.eligibility === "ok" && a.salary.status === "unknown") stats.unknownSalary++;

    await prisma.job.update({
      where: { id: job.id },
      data: {
        locationTier: a.tier,
        salaryStatus: a.salary.status,
        salaryEvidence: a.salary.evidence,
        baseInrEst: a.salary.baseInrAnnual ?? null,
        stipendInrMonth: a.salary.stipendInrMonth ?? null,
        yoeMin: a.yoeMin ?? null,
        prescore: a.prescore,
        eligibility: a.eligibility,
        fitScore: review?.fit ?? null,
        ...(review ? { review: review as Prisma.InputJsonValue, reviewedHash: reviewKey(job) } : {}),
        score: Math.round(score * 10) / 10,
        rankedAt: now,
        status,
      },
    });
  });

  log.info(
    `ranked ${stats.ranked}: shortlisted ${stats.shortlisted}, unknown salary ${stats.unknownSalary}; ` +
      `eligibility ${JSON.stringify(stats.byEligibility)} (${((Date.now() - started) / 1000).toFixed(0)}s)`,
  );
  return stats;
}
