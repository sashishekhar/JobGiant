import { getJson } from "../http";
import { htmlToText, parseDate, unique } from "../text";
import type { RawJob } from "../types";
import { inferWorkplace } from "./shared";

// Public job board API: https://developers.greenhouse.io/job-board.html

interface GreenhouseJob {
  id: number;
  title: string;
  absolute_url: string;
  location?: { name?: string };
  offices?: { name?: string; location?: string | null }[];
  content?: string; // entity-escaped HTML
  first_published?: string;
  updated_at?: string;
}

export function boardUrl(token: string): string {
  return `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(token)}/jobs?content=true`;
}

export function parseGreenhouse(data: { jobs: GreenhouseJob[] }, token: string, companyName: string): RawJob[] {
  return data.jobs.map((j) => {
    const locationRaw = unique([j.location?.name, ...(j.offices ?? []).map((o) => o.location || o.name)]).join("; ");
    return {
      source: "greenhouse",
      sourceJobId: String(j.id),
      company: { name: companyName, atsType: "greenhouse", atsToken: token },
      title: j.title.trim(),
      url: j.absolute_url,
      applyUrl: j.absolute_url,
      locationRaw,
      workplaceType: inferWorkplace(locationRaw),
      jdText: htmlToText(j.content ?? ""),
      postedAt: parseDate(j.first_published ?? j.updated_at),
    };
  });
}

export async function fetchGreenhouse(token: string, companyName: string): Promise<RawJob[]> {
  return parseGreenhouse(await getJson(boardUrl(token)), token, companyName);
}
