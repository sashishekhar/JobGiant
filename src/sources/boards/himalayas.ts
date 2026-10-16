import { getJson } from "../http";
import { htmlToText, parseDate, unique } from "../text";
import type { RawJob } from "../types";
import { normalizePeriod } from "../ats/shared";

// Remote jobs with structured location/timezone restrictions. The search endpoint
// filters by country (country=India also returns worldwide roles). 20 per page.

interface HimalayasJob {
  title: string;
  companyName: string;
  employmentType?: string;
  minSalary?: number | null;
  maxSalary?: number | null;
  salaryPeriod?: string | null;
  currency?: string | null;
  seniority?: string[];
  locationRestrictions?: string[];
  timezoneRestrictions?: number[];
  description?: string;
  pubDate?: number; // unix seconds
  applicationLink?: string;
  guid: string; // the posting URL on himalayas.app
}

const QUERIES = ["software engineer", "full stack", "frontend", "backend", "developer"];
const PAGES_PER_QUERY = 3;

export function parseHimalayas(data: { jobs?: HimalayasJob[] }): RawJob[] {
  return (data.jobs ?? []).map((j) => {
    const restrictions = j.locationRestrictions ?? [];
    return {
      source: "himalayas",
      sourceJobId: j.guid,
      company: { name: j.companyName },
      title: j.title.trim(),
      url: j.guid,
      applyUrl: j.applicationLink,
      locationRaw: restrictions.length ? `Remote (${restrictions.join(", ")})` : "Remote (worldwide)",
      workplaceType: "remote",
      locationRestrictions: restrictions,
      salary:
        j.minSalary || j.maxSalary
          ? { min: j.minSalary ?? undefined, max: j.maxSalary ?? undefined, currency: j.currency ?? undefined, period: normalizePeriod(j.salaryPeriod) }
          : undefined,
      jdText: htmlToText(j.description ?? ""),
      postedAt: parseDate(j.pubDate ? j.pubDate * 1000 : undefined),
      tags: unique([...(j.seniority ?? []), j.employmentType]),
      // only when every listed level is senior ("Mid-level, Senior" is still worth a look)
      level: j.seniority?.length && j.seniority.every((l) => /senior|manager|executive|director/i.test(l)) ? j.seniority.join(", ") : undefined,
    };
  });
}

export async function fetchHimalayas(): Promise<RawJob[]> {
  const byId = new Map<string, RawJob>();
  for (const q of QUERIES) {
    for (let page = 1; page <= PAGES_PER_QUERY; page++) {
      const url = `https://himalayas.app/jobs/api/search?q=${encodeURIComponent(q)}&country=India&page=${page}`;
      const jobs = parseHimalayas(await getJson(url));
      for (const job of jobs) byId.set(job.sourceJobId, job);
      if (jobs.length < 20) break;
    }
  }
  return [...byId.values()];
}
