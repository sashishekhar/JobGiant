import { loadSources } from "@/lib/config";
import { logger } from "@/lib/log";
import { htmlToText, parseDate, unique, withCountry } from "../text";
import type { RawJob } from "../types";

/**
 * Job sites that block open-source scrapers (Wellfound, Hirist, Internshala,
 * Instahyre, CutShort) through one Apify actor, "India Jobs Feed". Pay per row,
 * so every run is capped by `max_rows` and skipped entirely once the Apify
 * account's monthly usage reaches the budget. The account total is used (not
 * the run's own cost) because some boards bill through child actors.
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

async function runActor(actor: string, input: object): Promise<FeedItem[]> {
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
  return (await res.json()) as FeedItem[];
}

/** Rotate keywords night by night so the same budget covers more searches over a week. */
function keywordForTonight(keywords: string[], now = new Date()): string {
  const day = Math.floor(now.getTime() / 86_400_000);
  return keywords[day % keywords.length]!;
}

export async function fetchApify(): Promise<RawJob[]> {
  if (!process.env.APIFY_TOKEN) {
    log.info("APIFY_TOKEN not set; skipping");
    return [];
  }
  const { apify } = loadSources();
  const jobs: RawJob[] = [];
  for (const run of apify.runs) {
    const used = await monthlyUsageUsd();
    if (used >= apify.monthly_budget_usd) {
      log.warn(`monthly budget reached ($${used.toFixed(2)} of $${apify.monthly_budget_usd}); skipping ${run.name}`);
      break;
    }
    const keyword = keywordForTonight(run.keywords);
    const items = await runActor(apify.actor, {
      sources: run.sources,
      keyword,
      includeDetails: true,
      maxTotalRows: run.max_rows,
      ...(run.internships ? { internshalaMode: "internships" } : {}),
    });
    log.info(`${run.name} ("${keyword}"): ${items.length} rows`);
    jobs.push(...parseFeed(items));
  }
  log.info(`Apify usage this month: $${(await monthlyUsageUsd()).toFixed(2)} of $${apify.monthly_budget_usd}`);
  return jobs;
}
