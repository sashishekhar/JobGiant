import type { CareerSite } from "@/lib/config";
import { inferWorkplace } from "../ats/shared";
import { getJson } from "../http";
import { htmlToText, parseDate, unique } from "../text";
import type { RawJob } from "../types";
import type { SiteResult, TitleFilter } from "./shared";

/** Atlassian careers: one JSON file with every open listing worldwide. */

export interface AtlassianJob {
  id: number;
  title: string;
  type?: string; // "Full-Time"
  locations?: string[]; // ["Bengaluru - India -   Bengaluru,  560071 India", "Remote - Remote"]
  category?: string; // "Engineering"
  overview?: string;
  responsibilities?: string;
  qualifications?: string;
  applyUrl?: string;
  portalJobPost?: { portalUrl?: string; updatedDate?: string }; // "2026-10-29 12:41 PM"
}

export function parseAtlassian(list: AtlassianJob[], company = "Atlassian"): RawJob[] {
  return list.map((j) => {
    const locationRaw = unique((j.locations ?? []).map((l) => l.replace(/\s+/g, " ").trim())).join("; ");
    const url = j.portalJobPost?.portalUrl ?? `https://www.atlassian.com/company/careers/details/${j.id}`;
    return {
      source: "atlassian",
      sourceJobId: String(j.id),
      company: { name: company },
      title: j.title.trim(),
      url,
      applyUrl: j.applyUrl ?? url,
      locationRaw,
      workplaceType: inferWorkplace(locationRaw),
      jdText: [j.overview, j.responsibilities, j.qualifications].map((h) => htmlToText(h ?? "")).filter(Boolean).join("\n\n"),
      postedAt: parseDate(j.portalJobPost?.updatedDate?.slice(0, 10)),
      tags: unique([j.type, j.category]),
    };
  });
}

export async function fetchAtlassian(site: CareerSite, titleOk: TitleFilter): Promise<SiteResult> {
  const list = await getJson<AtlassianJob[]>("https://www.atlassian.com/endpoint/careers/listings");
  return { jobs: parseAtlassian(list, site.company).filter((j) => titleOk(j.title)), complete: true };
}
