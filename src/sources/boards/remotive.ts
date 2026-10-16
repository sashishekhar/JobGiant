import { getJson } from "../http";
import { htmlToText, parseDate, unique } from "../text";
import type { RawJob } from "../types";

// Remote software-dev jobs. Remotive asks for only a few calls a day; we make one per night.

interface RemotiveJob {
  id: number;
  url: string;
  title: string;
  company_name: string;
  tags?: string[];
  job_type?: string;
  publication_date?: string;
  candidate_required_location?: string;
  salary?: string;
  description?: string;
}

export function parseRemotive(data: { jobs?: RemotiveJob[] }): RawJob[] {
  return (data.jobs ?? []).map((j) => ({
    source: "remotive",
    sourceJobId: String(j.id),
    company: { name: j.company_name },
    title: j.title.trim(),
    url: j.url,
    locationRaw: j.candidate_required_location ? `Remote (${j.candidate_required_location})` : "Remote",
    workplaceType: "remote" as const,
    salary: j.salary?.trim() ? { raw: j.salary.trim() } : undefined,
    jdText: htmlToText(j.description ?? ""),
    postedAt: parseDate(j.publication_date ? `${j.publication_date}Z` : undefined),
    tags: unique([...(j.tags ?? []), j.job_type]),
  }));
}

export async function fetchRemotive(): Promise<RawJob[]> {
  return parseRemotive(await getJson("https://remotive.com/api/remote-jobs?category=software-dev"));
}
