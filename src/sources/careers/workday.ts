import type { CareerSite } from "@/lib/config";
import { inferWorkplace } from "../ats/shared";
import { getJson, mapLimit, postJson } from "../http";
import { htmlToText, parseDate, unique, withCountry } from "../text";
import type { RawJob } from "../types";
import { INDIA_HINT, type SiteResult, type TitleFilter } from "./shared";

/**
 * Workday careers sites (Salesforce, NVIDIA, Adobe, PayPal, ...). Every Workday
 * site serves the same JSON its own pages use: a search (POST .../jobs) that
 * returns titles and paths, and one call per posting for the full description.
 */

interface ListItem {
  title: string;
  externalPath: string; // "/job/Bangalore-Karnataka-India/Software-Engineer_R0138600"
  locationsText?: string; // "Bangalore, Karnataka, India" or "2 Locations"
}

export interface WorkdayJob {
  jobPostingInfo: {
    id: string;
    title: string;
    jobDescription?: string;
    location?: string;
    additionalLocations?: string[];
    country?: { descriptor?: string };
    startDate?: string; // "2026-11-13": when the posting went up
    timeType?: string; // "Full time"
    jobReqId?: string;
    externalUrl: string;
  };
}

/** "https://paypal.wd1.myworkdayjobs.com/en-US/jobs" → "https://paypal.wd1.myworkdayjobs.com/wday/cxs/paypal/jobs" */
export function workdayApi(siteUrl: string): string {
  const u = new URL(siteUrl);
  const tenant = u.hostname.split(".")[0];
  const site = u.pathname.split("/").filter((p) => p && !/^[a-z]{2}-[A-Z]{2}$/.test(p))[0];
  if (!tenant || !site) throw new Error(`not a Workday careers site: ${siteUrl}`);
  return `${u.origin}/wday/cxs/${tenant}/${site}`;
}

export function parseWorkdayJob(data: WorkdayJob, company: string, tenant: string): RawJob {
  const j = data.jobPostingInfo;
  let locationRaw = unique([j.location, ...(j.additionalLocations ?? [])]).join("; ");
  if (j.country?.descriptor) locationRaw = withCountry(locationRaw, j.country.descriptor);
  return {
    source: "workday",
    sourceJobId: `${tenant}:${j.jobReqId ?? j.id}`,
    company: { name: company },
    title: j.title.trim(),
    url: j.externalUrl,
    applyUrl: j.externalUrl,
    locationRaw,
    workplaceType: inferWorkplace(locationRaw),
    jdText: htmlToText(j.jobDescription ?? ""),
    postedAt: parseDate(j.startDate),
    tags: unique([j.timeType]),
  };
}

const PAGE = 20;
const MAX_PER_SEARCH = 200;

export async function fetchWorkday(site: CareerSite, titleOk: TitleFilter): Promise<SiteResult> {
  const api = workdayApi(site.url!);
  const tenant = new URL(site.url!).hostname.split(".")[0]!;
  const found = new Map<string, ListItem>();
  for (const q of site.searches ?? ["software engineer", "software developer"]) {
    let total = Infinity; // only the first page reports it
    for (let offset = 0; offset < Math.min(total, MAX_PER_SEARCH); offset += PAGE) {
      const page = await postJson<{ total?: number; jobPostings?: ListItem[] }>(`${api}/jobs`, { appliedFacets: {}, limit: PAGE, offset, searchText: `${q} India` });
      if (offset === 0) total = page.total ?? 0;
      for (const p of page.jobPostings ?? []) found.set(p.externalPath, p);
      if (!page.jobPostings?.length) break;
    }
  }
  // Open a posting only if its title could fit and it may be in India ("3 Locations" might be).
  const wanted = [...found.values()].filter((p) => titleOk(p.title) && (!p.locationsText || INDIA_HINT.test(p.locationsText)));
  let complete = true;
  const jobs = await mapLimit(wanted, 4, async (p) => {
    try {
      return parseWorkdayJob(await getJson<WorkdayJob>(`${api}${p.externalPath}`), site.company, tenant);
    } catch {
      complete = false; // a posting we couldn't read must not be closed as gone
      return null;
    }
  });
  return { jobs: jobs.filter((j): j is RawJob => j !== null), complete };
}
