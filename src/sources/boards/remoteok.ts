import { getJson } from "../http";
import { htmlToText, parseDate } from "../text";
import type { RawJob } from "../types";

// Latest ~100 remote jobs, all categories. Terms: link back to the RemoteOK
// posting (we always link to `url`). The first array item is a legal notice.

interface RemoteOkJob {
  id?: string | number;
  date?: string;
  company?: string;
  position?: string;
  tags?: string[];
  description?: string;
  location?: string;
  apply_url?: string;
  salary_min?: number;
  salary_max?: number;
  url?: string;
}

export function parseRemoteOk(data: RemoteOkJob[]): RawJob[] {
  return data
    .filter((j) => j.id && j.position && j.company && j.url)
    .map((j) => ({
      source: "remoteok",
      sourceJobId: String(j.id),
      company: { name: j.company! },
      title: j.position!.trim(),
      url: j.url!,
      applyUrl: j.apply_url,
      locationRaw: j.location?.trim() ? `Remote (${j.location.trim()})` : "Remote",
      workplaceType: "remote" as const,
      salary: j.salary_max ? { min: j.salary_min || undefined, max: j.salary_max, currency: "USD", period: "year" as const } : undefined,
      jdText: htmlToText(j.description ?? ""),
      postedAt: parseDate(j.date),
      tags: j.tags ?? [],
    }));
}

export async function fetchRemoteOk(): Promise<RawJob[]> {
  return parseRemoteOk(await getJson("https://remoteok.com/api"));
}
