import type { CareerSite } from "@/lib/config";
import { inferWorkplace } from "../ats/shared";
import { getJson } from "../http";
import { htmlToText, parseDate, unique, withCountry } from "../text";
import type { RawJob } from "../types";
import type { SiteResult, TitleFilter } from "./shared";

/** amazon.jobs: the JSON behind its search page, India only. Descriptions come with the results. */

export interface AmazonJob {
  id_icims: string;
  title: string;
  normalized_location?: string; // "Hyderabad, Telangana, IND"
  country_code?: string; // "IND"
  posted_date?: string; // "November 13, 2026"
  job_path: string; // "/en/jobs/10604005/software-development-engineer-cs-aria"
  description?: string;
  basic_qualifications?: string;
  preferred_qualifications?: string;
  is_intern?: boolean;
  job_schedule_type?: string; // "full-time"
}

export function parseAmazon(data: { jobs: AmazonJob[] }, company = "Amazon"): RawJob[] {
  return data.jobs.map((j) => {
    const loc = (j.normalized_location ?? "").replace(/\bIND\b/, "India");
    const locationRaw = j.country_code === "IND" ? withCountry(loc, "India") : loc;
    const section = (heading: string, html?: string) => (html ? `${heading}\n${htmlToText(html)}` : "");
    const url = `https://www.amazon.jobs${j.job_path}`;
    return {
      source: "amazon",
      sourceJobId: j.id_icims,
      company: { name: company },
      title: j.title.trim(),
      url,
      applyUrl: url,
      locationRaw,
      workplaceType: inferWorkplace(locationRaw),
      jdText: [htmlToText(j.description ?? ""), section("Basic qualifications", j.basic_qualifications), section("Preferred qualifications", j.preferred_qualifications)]
        .filter(Boolean)
        .join("\n\n"),
      postedAt: parseDate(j.posted_date),
      tags: unique([j.is_intern ? "Internship" : undefined, j.job_schedule_type]),
    };
  });
}

const PAGE = 100;
const MAX_PER_SEARCH = 300;

export async function fetchAmazon(site: CareerSite, titleOk: TitleFilter): Promise<SiteResult> {
  const jobs = new Map<string, RawJob>();
  for (const q of site.searches ?? ["software development engineer", "software engineer"]) {
    for (let offset = 0; offset < MAX_PER_SEARCH; offset += PAGE) {
      const url = `https://www.amazon.jobs/en/search.json?base_query=${encodeURIComponent(q)}&loc_query=India&country=IND&result_limit=${PAGE}&offset=${offset}&sort=recent`;
      const page = await getJson<{ hits?: number; jobs?: AmazonJob[] }>(url);
      for (const j of parseAmazon({ jobs: page.jobs ?? [] }, site.company)) if (titleOk(j.title)) jobs.set(j.sourceJobId, j);
      if (!page.jobs?.length || offset + PAGE >= (page.hits ?? 0)) break;
    }
  }
  return { jobs: [...jobs.values()], complete: true };
}
