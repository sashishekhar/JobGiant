import type { Prisma } from "@/generated/prisma/client";
import { loadCompanies, loadFilters, type Filters } from "@/lib/config";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/log";
import { getMasterResume, getProfile } from "@/lib/settings";
import { verifiedSkills } from "@/resume/master";
import { COMPANY_BOARDS } from "@/pipeline/ingest";
import { agencyRules, looksLikeAgency, type AgencyRules } from "@/pipeline/prefilter";
import { mapLimit } from "@/sources/http";
import { loadInrRates, type InrRates } from "./fx";
import { classifyLocation, type Tier } from "./location";
import { candidateSummary, payDoubt, REVIEW_PROMPT_VERSION, reviewJobs, ReviewSchema, type Review, type ReviewJob } from "./review";
import { baseFloorLpa, inferMissing, judgeSalary, parseSalaryText, type Money, type SalaryFloors, type SalaryVerdict } from "./salary";
import { fresherScore, needsEnrollment, wrongBatch, yearsRequired } from "./signals";
import { canonicalSkills, skillsCoverage } from "./skills";
import { syncPayTiers } from "./tiers";

/**
 * Ranking, run after every fetch:
 *  0. well-known companies get their pay tier (companies.yaml → pay_tiers)
 *  1. rules for every open job: location tier, salary vs floor (lower for
 *     remote roles), experience, enrollment, the "office roles only at good
 *     companies" rule, a pre-score
 *  2. Claude reviews the best pre-scored jobs it hasn't seen (batched)
 *  3. final score + status: shortlisted / new (e.g. unknown salary) / skipped
 * Jobs you've acted on (dismissed, applied, ...) are never touched.
 */

const log = logger("rank");

// "tailored" is automatic too: a tailored job that no longer qualifies leaves the shortlist.
const RANKABLE_STATUSES = ["new", "shortlisted", "tailored", "skipped"];

type JobRow = Prisma.JobGetPayload<{
  include: { company: { select: { name: true; payTier: true; blocked: true } }; _count: { select: { resumes: true } } };
}>;

interface Assessment {
  tier: Tier | null;
  money?: Money;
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

// Pay quoted only for hires in another country ("For a US-based hire, base salary is ...")
// says nothing about what an India hire gets.
const FOREIGN_PAY =
  /\b(us|u\.s\.|usa|uk|eu|canada)[- ]based (hire|candidate|employee|applicant)s?\b|\bfor (a |an )?(us|u\.s\.|usa|united states)\b|\b(in|within) the (us|u\.s\.|usa|united states)\b|\b(us|u\.s\.) (hires|candidates|applicants|employees)\b|\b(california|colorado|new york|washington state|san francisco|seattle)\b/i;

/** Pay as stated by the source, else parsed from the salary text, else from a pay line in the description. */
function moneyOf(job: JobRow, tier: Tier | null): Money | undefined {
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
      const forIndia = tier === "A" || tier === "B" || tier === "C";
      const payLine = job.jdText
        .split("\n")
        .find((l) => /\b(salary|compensation|ctc|stipend|pay range|base pay|lpa)\b/i.test(l) && /\d/.test(l) && !(forIndia && FOREIGN_PAY.test(l)));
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
  const officeRole = a.tier === "B" || a.tier === "C";
  // Pay that's enough for a remote role but not an office one: the review may still find it's remote.
  if (a.salary.status === "fail") return officeRole && a.salary.passesIfRemote ? "office_role_pay" : "salary_below_floor";
  if (a.tier && !f.location.allowed_tiers.includes(a.tier)) return "location";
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
  agency: AgencyRules;
}

/** Out whatever else is true: a company you blocked, or a recruitment agency / consultancy. */
function companyBlock(job: JobRow, ctx: Ctx): string | null {
  if (job.company.blocked) return "blocked_company";
  if (looksLikeAgency(job.company.name, job.jdText, ctx.agency)) return "agency";
  return null;
}

function assess(job: JobRow, ctx: Ctx, duplicate: boolean): Assessment {
  const { f, floors, rates, mySkills, gradYear, now } = ctx;
  const tier = classifyLocation(job);
  const money = moneyOf(job, tier);
  // Unclear location gets the remote floor for now so the review gets to look; it re-judges the pay.
  const salary = judgeSalary(money, { engagement: job.engagement, payTier: job.company.payTier, floors, rates, remote: tier === "A" || tier === null });
  const yoeMin = job.yoeMin ?? yearsRequired(job.jdText);
  const base = {
    tier,
    money,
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
  const eligibility = companyBlock(job, ctx) ?? eligibilityOf(base, job.company.payTier, f);
  return { ...base, eligibility, prescore: Math.round(prescore * 10) / 10 };
}

/** Fold the review's answers into the rule-based assessment. */
function applyReview(a: Assessment, r: Review, job: JobRow, ctx: Ctx): Assessment {
  const { f, floors, rates } = ctx;
  const next = { ...a };
  // The review reads the whole description, so its "not open to India" beats header-based rules.
  if (r.india_eligible === "no") next.tier = "X";
  else if (next.tier === null && r.india_eligible === "yes") next.tier = r.workplace === "hybrid" ? "B" : r.workplace === "onsite" ? "C" : "A";
  // Many Indian postings name a city but are remote in the description.
  if ((next.tier === "B" || next.tier === "C") && r.workplace === "remote" && r.india_eligible === "yes") next.tier = "A";
  if (r.years_required !== null && next.yoeMin === undefined) next.yoeMin = r.years_required;
  if (job.engagement === "internship" && r.requires_current_enrollment) next.needsEnrollment = true;

  // Judge the pay again now that we know where the job is: remote roles have the lower floor,
  // and a location still unclear after the review gets the office one.
  const remote = next.tier === "A";
  next.salary = judgeSalary(a.money, { engagement: job.engagement, payTier: job.company.payTier, floors, rates, remote });
  const doubt = payDoubt(r);
  if (doubt && next.salary.status === "confirmed_pass") next.salary = { status: "unknown", evidence: `listed pay looks wrong (review: "${doubt}")` };

  if (next.salary.status === "unknown") {
    const internship = job.engagement === "internship";
    const estimate = internship ? r.stipend_inr_month_estimate : r.base_salary_inr_lpa_estimate;
    if (estimate !== null) {
      const floor = internship ? floors.internMinStipendInrMonth : baseFloorLpa(floors, { remote, engagement: job.engagement });
      const label = internship ? `₹${Math.round(estimate).toLocaleString("en-IN")}/month` : `₹${estimate} LPA base`;
      next.salary.evidence = `${next.salary.evidence}; Claude estimates ${label} (${r.estimate_confidence} confidence)`;
      // Hard floor: only a high-confidence estimate can pass or fail a job. A lower-confidence
      // estimate far below the floor still demotes it out of the "worth a look" list.
      if (r.estimate_confidence === "high") next.salary.status = estimate >= floor ? "likely_pass" : "fail";
      else if (estimate < floor * 0.6) next.salary.status = "unlikely";
    }
  }
  return { ...next, eligibility: companyBlock(job, ctx) ?? eligibilityOf(next, job.company.payTier, f) };
}

// The company's own listing (ATS board or careers site) is the canonical copy of a posting.
const SOURCE_PRIORITY: Record<string, number> = Object.fromEntries(COMPANY_BOARDS.map((s) => [s, 0]));

// Jobs you're already handling (or turned down). They win their duplicate group, so the same
// posting arriving from another source never becomes a second application or kit.
const HANDLED_STATUSES = ["applied", "manual", "dismissed"];
const handledRank = (status: string) => (status === "applied" ? 0 : HANDLED_STATUSES.includes(status) || status === "tailored" ? 1 : 2);

type DupRow = { id: number; companyId: number; title: string; source: string; status: string; jdText: string };

/**
 * The same posting often arrives from several sources (LinkedIn + Indeed +
 * Naukri ...), or once per city. Keep one per company + title: the one you're
 * already handling, then the company's own listing, then the longest
 * description. Returns the ids to skip.
 */
export function findDuplicates(jobs: DupRow[]): Set<number> {
  const groups = new Map<string, DupRow[]>();
  for (const j of jobs) {
    const title = j.title.toLowerCase().replace(/\(.*?\)|remote|hybrid|onsite|[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
    const key = `${j.companyId}|${title}`;
    groups.set(key, [...(groups.get(key) ?? []), j]);
  }
  const dupes = new Set<number>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    group.sort(
      (a, b) =>
        handledRank(a.status) - handledRank(b.status) ||
        (SOURCE_PRIORITY[a.source] ?? 1) - (SOURCE_PRIORITY[b.source] ?? 1) ||
        b.jdText.length - a.jdText.length ||
        a.id - b.id, // full tie: the older one, so the pick doesn't flip night to night
    );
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

export interface RankMove {
  id: number;
  company: string;
  title: string;
  from: string;
  to: string;
  eligibility: string;
  salary: string;
  fit: number | null;
}

/**
 * `dryRun`: no Claude reviews (stored ones are used) and nothing is written;
 * returns the status changes a real run would make.
 */
export async function runRank(opts: { dryRun?: boolean } = {}): Promise<RankStats & { moves: RankMove[] }> {
  const { dryRun = false } = opts;
  const started = Date.now();
  const now = new Date();
  const f = loadFilters();
  const [profile, master, rates] = await Promise.all([getProfile(), getMasterResume(), loadInrRates()]);
  const floors: SalaryFloors = {
    officeBaseLpa: f.salary.min_base_inr_lpa,
    remoteBaseLpa: f.salary.min_base_remote_inr_lpa,
    contractorMarkup: f.salary.contractor_markup,
    ctcToBaseRatio: f.salary.ctc_to_base_ratio,
    internMinStipendInrMonth: f.salary.intern_min_stipend_inr_month,
    maxRangeSpread: f.salary.max_range_spread,
  };
  const gradYear = Number(profile.answers.graduation_year ?? profile.education.graduation?.slice(0, 4) ?? now.getFullYear());
  const companies = loadCompanies();
  const ctx: Ctx = { f, floors, rates, mySkills: canonicalSkills(verifiedSkills(master)), gradYear, now, agency: agencyRules(companies) };

  const tierChanges = await syncPayTiers(companies.pay_tiers, { dryRun });
  if (tierChanges.size) log.info(`pay tiers set on ${tierChanges.size} companies from companies.yaml`);

  const jobs = await prisma.job.findMany({
    where: { closedAt: null, status: { in: RANKABLE_STATUSES } },
    include: { company: { select: { name: true, payTier: true, blocked: true } }, _count: { select: { resumes: true } } },
  });
  for (const j of jobs) j.company.payTier = tierChanges.get(j.companyId) ?? j.company.payTier; // dry run: nothing was written
  // Jobs you're handling aren't re-ranked, but they count when spotting duplicates.
  const handled = await prisma.job.findMany({
    where: { closedAt: null, status: { in: HANDLED_STATUSES } },
    select: { id: true, companyId: true, title: true, source: true, status: true, jdText: true, company: { select: { name: true } } },
  });
  const duplicates = findDuplicates([...jobs, ...handled]);
  const assessed = new Map(jobs.map((j) => [j.id, assess(j, ctx, duplicates.has(j.id))]));

  // Reviews already on file stay valid until the description or the prompt changes.
  const reviewKey = (j: JobRow) => `${REVIEW_PROMPT_VERSION}:${j.jdHash}`;
  const stored = new Map<number, Review>();
  for (const j of jobs) {
    const parsed = j.reviewedHash === reviewKey(j) ? ReviewSchema.safeParse(j.review) : null;
    if (parsed?.success) stored.set(j.id, parsed.data);
  }

  const perCompany = new Map<number, number>();
  const candidates = jobs
    .filter((j) => !stored.has(j.id))
    .filter((j) => ["ok", "location_unclear", "office_role_company", "office_role_pay"].includes(assessed.get(j.id)!.eligibility))
    // Only a passing salary can be shortlisted, so review those first, best pre-score first.
    .sort((x, y) => {
      const ax = assessed.get(x.id)!;
      const ay = assessed.get(y.id)!;
      const pass = (a: Assessment) => (a.salary.status === "confirmed_pass" || a.salary.status === "likely_pass" ? 1 : 0);
      return pass(ay) - pass(ax) || ay.prescore - ax.prescore;
    })
    // A few per company per night, so one big careers site (Amazon lists ~170) doesn't crowd out the rest.
    .filter((j) => {
      const n = (perCompany.get(j.companyId) ?? 0) + 1;
      perCompany.set(j.companyId, n);
      return n <= f.ranking.reviews_per_company;
    })
    .slice(0, f.ranking.reviews_per_night);

  let stoppedByQuota = false;
  if (dryRun) log.info(`dry run: would review ${candidates.length} jobs`);
  else if (candidates.length) {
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
  const moves: RankMove[] = [];
  await mapLimit(jobs, 8, async (job) => {
    let a = assessed.get(job.id)!;
    const review = stored.get(job.id);
    if (review) {
      a = applyReview(a, review, job, ctx);
      stats.reviewed++;
    }
    const salaryOk = a.salary.status === "confirmed_pass" || a.salary.status === "likely_pass";
    // A stretch is still worth a shot at a T1 company.
    const minFit = job.company.payTier === "T1" ? Math.min(f.fit.min_fit_t1, f.fit.min_fit_for_auto_apply) : f.fit.min_fit_for_auto_apply;
    const fitOk = review ? review.fit >= minFit && review.verdict !== "skip" : false;
    // Pay not listed (and not estimated well below the floor) but a strong fit: on the list for you
    // to judge; applying never happens automatically (see apply/run.ts).
    const unlistedOk =
      f.fit.unlisted_pay_min_fit > 0 && a.eligibility === "ok" && a.salary.status === "unknown" && review !== undefined && review.fit >= f.fit.unlisted_pay_min_fit && review.verdict !== "skip";
    const shortlisted = (salaryOk && fitOk) || unlistedOk;
    // A job that already has a tailored resume stays (or goes back to) "tailored", ready to apply.
    const status =
      a.eligibility !== "ok" && a.eligibility !== "location_unclear" ? "skipped" : !shortlisted ? "new" : job._count.resumes ? "tailored" : "shortlisted";
    const score = review ? 0.5 * a.prescore + 5 * review.fit : 0.5 * a.prescore;

    stats.byEligibility[a.eligibility] = (stats.byEligibility[a.eligibility] ?? 0) + 1;
    if (shortlisted) stats.shortlisted++;
    if (a.eligibility === "ok" && a.salary.status === "unknown") stats.unknownSalary++;
    if (status !== job.status) {
      moves.push({ id: job.id, company: job.company.name, title: job.title, from: job.status, to: status, eligibility: a.eligibility, salary: a.salary.evidence, fit: review?.fit ?? null });
    }
    if (dryRun) return;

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

  // An "apply by hand" job that turned out to be a copy of one you're also handling retires
  // (applied and dismissed jobs are never touched).
  const retired = handled.filter((j) => j.status === "manual" && duplicates.has(j.id));
  for (const j of retired) moves.push({ id: j.id, company: j.company.name, title: j.title, from: j.status, to: "skipped", eligibility: "duplicate", salary: "", fit: null });
  if (!dryRun && retired.length) {
    await prisma.job.updateMany({ where: { id: { in: retired.map((j) => j.id) }, status: "manual" }, data: { status: "skipped", eligibility: "duplicate" } });
  }

  log.info(
    `${dryRun ? "dry run: " : ""}ranked ${stats.ranked}: shortlisted ${stats.shortlisted}, unknown salary ${stats.unknownSalary}, ` +
      `${moves.length} status changes; eligibility ${JSON.stringify(stats.byEligibility)} (${((Date.now() - started) / 1000).toFixed(0)}s)`,
  );
  return { ...stats, moves };
}
