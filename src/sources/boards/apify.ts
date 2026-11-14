import { loadSources } from "@/lib/config";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/log";
import { normalizeWorkplace } from "../ats/shared";
import { htmlToText, parseDate, unique, withCountry } from "../text";
import type { RawJob } from "../types";

/**
 * Job sites without a working open-source scraper, through paid Apify actors
 * (configured in config/sources.yaml → apify.runs):
 *  - "India Jobs Feed" for Wellfound, Hirist, Internshala, Instahyre, CutShort
 *  - a LinkedIn jobs actor (LinkedIn blocks GitHub's servers for JobSpy)
 * Pay per row, so each run has a row cap and a schedule (every_days, counted
 * from the run's last success, so a late or skipped night just moves it to the
 * next one), and all runs are skipped once the Apify account's monthly usage
 * reaches the budget. The account total is used because some boards bill
 * through child actors. One failing run doesn't stop the others.
 *
 * Env: APIFY_TOKEN. Without it this source is skipped.
 */

const log = logger("apify");
const API = "https://api.apify.com/v2";

export interface FeedItem {
  sourcePlatform: string; // wellfound | hirist | internshala | instahyre | cutshort
  sourceRecordId?: string;
  listingKey: string;
  inventoryType?: string; // job | internship
  title: string;
  company?: string | null;
  employer?: string | null;
  description?: string | null;
  location?: string | string[] | null;
  isRemote?: boolean | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  salaryCurrency?: string | null;
  salaryRaw?: string | null;
  contractTypes?: string[] | null;
  skills?: string[] | null;
  postedAt?: string | null;
  listingUrl?: string | null;
  sourceUrl?: string | null;
}

function periodFrom(raw: string | null | undefined): "year" | "month" | "hour" {
  if (/\/\s*month|per month|monthly|\/mo\b/i.test(raw ?? "")) return "month";
  if (/\/\s*h(ou)?r|per hour|hourly/i.test(raw ?? "")) return "hour";
  return "year";
}

export function parseFeed(items: FeedItem[]): RawJob[] {
  return items
    .filter((i) => i.title && (i.listingUrl || i.sourceUrl))
    .map((i) => {
      const internship = i.inventoryType === "internship";
      // Internshala titles are just the field ("Web Development"); name the internship explicitly.
      const title = internship && !/\bintern/i.test(i.title) ? `${i.title.trim()} Intern` : i.title.trim();
      const location = Array.isArray(i.location) ? i.location.join(", ") : (i.location ?? "");
      const hasNumbers = Boolean(i.salaryMin || i.salaryMax);
      return {
        source: i.sourcePlatform,
        sourceJobId: i.sourceRecordId || i.listingKey,
        company: { name: (i.company || i.employer || "Unknown").trim() },
        title,
        url: (i.listingUrl || i.sourceUrl)!,
        locationRaw: withCountry(location, "India"), // the feed only carries India roles
        workplaceType: i.isRemote ? ("remote" as const) : undefined,
        salary:
          hasNumbers || i.salaryRaw
            ? {
                min: i.salaryMin ?? undefined,
                max: i.salaryMax ?? undefined,
                currency: i.salaryCurrency ?? undefined,
                period: hasNumbers ? periodFrom(i.salaryRaw) : undefined,
                raw: i.salaryRaw ?? undefined,
              }
            : undefined,
        jdText: [htmlToText(i.description ?? ""), i.skills?.length ? `Skills: ${i.skills.join(", ")}` : ""].filter(Boolean).join("\n\n"),
        postedAt: parseDate(i.postedAt),
        tags: unique([internship ? "Internship" : undefined, ...(i.contractTypes ?? [])]),
      };
    });
}

export interface LinkedInItem {
  jobId: string;
  jobTitle: string;
  companyName?: string | null;
  location?: string | null;
  jobUrl?: string | null;
  applyUrl?: string | null;
  jobDescription?: string | null;
  publishedAt?: string | null;
  contractType?: string | null; // Full-time | Internship | Part-time
  experienceLevel?: string | null; // Entry level | Associate | Mid-Senior level | Internship | Not Applicable
  yearsOfExperience?: { years?: string }[] | null;
  workType?: string | null;
  salaryInfo?: string[] | null; // e.g. ["$1200000.00", "$2500000.00"] (symbol not reliable)
  sector?: string | null;
  dynamicFilterMatch?: boolean | null; // false = flagged by the actor's filters (e.g. recruiting agency)
}

/** Smallest "years" figure the posting asks for ("1-2", "3", "5+"). */
function yearsAsked(entries: LinkedInItem["yearsOfExperience"]): RawJob["yoe"] {
  const mins = (entries ?? []).map((e) => Number(e.years?.match(/\d+/)?.[0])).filter((n) => Number.isFinite(n));
  return mins.length ? { min: Math.min(...mins) } : undefined;
}

export function parseLinkedIn(items: LinkedInItem[]): RawJob[] {
  return items
    .filter((i) => i.jobId && i.jobTitle && i.dynamicFilterMatch !== false)
    .map((i) => {
      const amounts = (i.salaryInfo ?? []).map((v) => Number(v.replace(/[^\d.]/g, ""))).filter((n) => n > 0);
      return {
        source: "linkedin",
        sourceJobId: `li-${i.jobId}`, // same id format as JobSpy, so both find the same row
        company: { name: (i.companyName || "Unknown").trim() },
        title: i.jobTitle.trim(),
        url: `https://www.linkedin.com/jobs/view/${i.jobId}`,
        applyUrl: i.applyUrl ?? undefined,
        locationRaw: withCountry(i.location, "India"), // searches are scoped to India
        workplaceType: normalizeWorkplace(i.workType),
        // Currency symbols from this actor aren't reliable, so keep numbers + raw text; ranking interprets them.
        salary: amounts.length ? { min: Math.min(...amounts), max: Math.max(...amounts), raw: (i.salaryInfo ?? []).join(" – ") } : undefined,
        jdText: htmlToText(i.jobDescription ?? ""),
        postedAt: parseDate(i.publishedAt),
        tags: unique([i.contractType, i.experienceLevel, i.sector]),
        yoe: yearsAsked(i.yearsOfExperience),
        level: i.experienceLevel ?? undefined,
      };
    });
}

const PARSERS: Record<"india_feed" | "linkedin", (items: never[]) => RawJob[]> = {
  india_feed: parseFeed,
  linkedin: parseLinkedIn,
};

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const sep = path.includes("?") ? "&" : "?";
  const res = await fetch(`${API}${path}${sep}token=${process.env.APIFY_TOKEN}`, init);
  const body = (await res.json()) as { data?: T; error?: { message: string } };
  if (!res.ok || !body.data) throw new Error(`Apify ${res.status}: ${body.error?.message ?? "no data"}`);
  return body.data;
}

/** Usage of the whole Apify account in the current billing month, child actors included. */
export async function monthlyUsageUsd(): Promise<number> {
  const limits = await api<{ current?: { monthlyUsageUsd?: number } }>("/users/me/limits");
  return limits.current?.monthlyUsageUsd ?? 0;
}

interface ActorRun {
  id: string;
  status: string;
  defaultDatasetId: string;
}

async function runActor(actor: string, input: object): Promise<unknown[]> {
  let run = await api<ActorRun>(`/acts/${actor}/runs?waitForFinish=240`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  for (let i = 0; i < 10 && !["SUCCEEDED", "FAILED", "ABORTED", "TIMED-OUT"].includes(run.status); i++) {
    run = await api<ActorRun>(`/actor-runs/${run.id}?waitForFinish=60`);
  }
  if (run.status !== "SUCCEEDED") throw new Error(`run ${run.id} ended ${run.status}`);
  const res = await fetch(`${API}/datasets/${run.defaultDatasetId}/items?clean=true&format=json&token=${process.env.APIFY_TOKEN}`);
  return (await res.json()) as unknown[];
}

/** Days since 1970, so keyword rotation is stable across runs. */
const dayNumber = (now = new Date()) => Math.floor(now.getTime() / 86_400_000);

// ---------- schedule: "every N days" counted from the last successful run ----------

const LAST_RUNS_KEY = "apify_last_runs"; // Setting row: { [run name]: ISO time of its last success }
const SLACK_HOURS = 12; // nightly runs start at different times; 1.5 days after the last one counts as 2

/** True when the run hasn't succeeded within its every_days (or never has). */
export function isDue(lastSuccess: string | undefined, everyDays: number, now: Date): boolean {
  if (!lastSuccess) return true;
  return now.getTime() - new Date(lastSuccess).getTime() >= everyDays * 86_400_000 - SLACK_HOURS * 3_600_000;
}

async function lastRuns(): Promise<Record<string, string>> {
  const row = await prisma.setting.findUnique({ where: { key: LAST_RUNS_KEY } });
  return (row?.value ?? {}) as Record<string, string>;
}

async function markSucceeded(name: string, at: Date): Promise<void> {
  const value = { ...(await lastRuns()), [name]: at.toISOString() };
  await prisma.setting.upsert({ where: { key: LAST_RUNS_KEY }, create: { key: LAST_RUNS_KEY, value }, update: { value } });
}

export async function fetchApify(): Promise<RawJob[]> {
  if (!process.env.APIFY_TOKEN) {
    log.info("APIFY_TOKEN not set; skipping");
    return [];
  }
  const { apify } = loadSources();
  const now = new Date();
  const last = await lastRuns();
  const jobs: RawJob[] = [];
  const failed: string[] = [];
  for (const run of apify.runs) {
    if (!isDue(last[run.name], run.every_days, now)) continue;
    const used = await monthlyUsageUsd();
    if (used >= apify.monthly_budget_usd) {
      log.warn(`monthly budget reached ($${used.toFixed(2)} of $${apify.monthly_budget_usd}); skipping ${run.name}`);
      break;
    }
    const keyword = run.keywords?.[dayNumber(now) % run.keywords.length];
    try {
      const items = await runActor(run.actor, keyword ? { ...run.input, keyword } : run.input);
      jobs.push(...PARSERS[run.parser](items as never[]));
      await markSucceeded(run.name, now);
      log.info(`${run.name}${keyword ? ` ("${keyword}")` : ""}: ${items.length} rows`);
    } catch (err) {
      // Keep what the other runs found; this one is tried again next night.
      failed.push(`${run.name}: ${(err as Error).message}`);
      log.warn(`${run.name} failed, retried next night: ${(err as Error).message}`);
    }
  }
  log.info(`Apify usage this billing month: $${(await monthlyUsageUsd()).toFixed(2)} of $${apify.monthly_budget_usd}`);
  if (failed.length && !jobs.length) throw new Error(failed.join("; ")); // nothing came back: report it as a source error
  return jobs;
}
