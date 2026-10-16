import { getJson } from "../http";
import { htmlToText, parseDate, unique } from "../text";
import type { RawJob } from "../types";
import { inferWorkplace, normalizePeriod, normalizeWorkplace } from "./shared";

// Public postings API: https://github.com/lever/postings-api

interface LeverPosting {
  id: string;
  text: string; // title
  hostedUrl: string;
  applyUrl?: string;
  createdAt?: number; // ms
  categories?: { location?: string; allLocations?: string[]; commitment?: string; team?: string };
  workplaceType?: string; // remote | hybrid | onsite | unspecified
  country?: string; // ISO code, e.g. "IN"
  descriptionPlain?: string;
  lists?: { text: string; content: string }[];
  additionalPlain?: string;
  salaryRange?: { min?: number; max?: number; currency?: string; interval?: string };
}

export function boardUrl(token: string): string {
  return `https://api.lever.co/v0/postings/${encodeURIComponent(token)}?mode=json`;
}

export function parseLever(data: LeverPosting[], token: string, companyName: string): RawJob[] {
  return data.map((p) => {
    const locations = unique([...(p.categories?.allLocations ?? []), p.categories?.location]);
    let locationRaw = locations.join("; ");
    if (p.country === "IN" && !/india/i.test(locationRaw)) locationRaw = unique([locationRaw, "India"]).join(", ");
    const jdText = [
      p.descriptionPlain,
      ...(p.lists ?? []).map((l) => `${l.text}\n${htmlToText(l.content)}`),
      p.additionalPlain,
    ]
      .filter(Boolean)
      .join("\n\n")
      .trim();
    const s = p.salaryRange;
    return {
      source: "lever",
      sourceJobId: p.id,
      company: { name: companyName, atsType: "lever", atsToken: token },
      title: p.text.trim(),
      url: p.hostedUrl,
      applyUrl: p.applyUrl,
      locationRaw,
      workplaceType: normalizeWorkplace(p.workplaceType) ?? inferWorkplace(locationRaw),
      salary: s && (s.min || s.max) ? { min: s.min, max: s.max, currency: s.currency, period: normalizePeriod(s.interval) } : undefined,
      jdText,
      postedAt: parseDate(p.createdAt),
      tags: unique([p.categories?.commitment, p.categories?.team]),
    };
  });
}

export async function fetchLever(token: string, companyName: string): Promise<RawJob[]> {
  return parseLever(await getJson(boardUrl(token)), token, companyName);
}
