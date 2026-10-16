import { getJson } from "../http";
import { htmlToText, parseDate, unique } from "../text";
import type { RawJob } from "../types";

// Remote engineering jobs. Terms: credit Jobicy with a link and send applicants
// to the original job URL (we always link to `url`).

interface JobicyJob {
  id: number;
  url: string;
  jobTitle: string;
  companyName: string;
  jobIndustry?: string[];
  jobType?: string[];
  jobGeo?: string;
  jobLevel?: string;
  jobDescription?: string;
  pubDate?: string;
  annualSalaryMin?: number | string;
  annualSalaryMax?: number | string;
  salaryCurrency?: string;
}

export function parseJobicy(data: { jobs?: JobicyJob[] }): RawJob[] {
  return (data.jobs ?? []).map((j) => {
    const min = Number(j.annualSalaryMin) || undefined;
    const max = Number(j.annualSalaryMax) || undefined;
    return {
      source: "jobicy",
      sourceJobId: String(j.id),
      company: { name: j.companyName },
      title: j.jobTitle.trim(),
      url: j.url,
      locationRaw: j.jobGeo ? `Remote (${j.jobGeo})` : "Remote",
      workplaceType: "remote" as const,
      salary: min || max ? { min, max, currency: j.salaryCurrency, period: "year" as const } : undefined,
      jdText: htmlToText(j.jobDescription ?? ""),
      postedAt: parseDate(j.pubDate),
      tags: unique([...(j.jobType ?? []), j.jobLevel]),
    };
  });
}

export async function fetchJobicy(): Promise<RawJob[]> {
  return parseJobicy(await getJson("https://jobicy.com/api/v2/remote-jobs?count=50&industry=engineering"));
}
