import type { CareerSite } from "@/lib/config";
import { inferWorkplace } from "../ats/shared";
import { getText } from "../http";
import { htmlToText, unique } from "../text";
import type { RawJob } from "../types";
import type { SiteResult, TitleFilter } from "./shared";

/**
 * Google careers. The results page carries its jobs as data in the page itself
 * (an AF_initDataCallback "ds:1" block): searched in India at the early-career
 * and intern levels. Positions in each job's array are Google's, read off a
 * real page (see tests/fixtures/google-results.html).
 */

const BASE = "https://www.google.com/about/careers/applications/jobs/results";

type GJob = unknown[];

const html = (v: unknown) => (Array.isArray(v) && typeof v[1] === "string" ? htmlToText(v[1]) : "");

/** The ds:1 block: [jobs, ?, total, pageSize]. Throws if the page layout changed, so it's reported, not silently empty. */
export function googleData(page: string): { jobs: GJob[]; total: number; pageSize: number } {
  const start = page.indexOf("AF_initDataCallback({key: 'ds:1'");
  if (start < 0) throw new Error("Google careers page has no job data (layout changed?)");
  const block = page.slice(start, page.indexOf("</script>", start));
  const from = block.indexOf("data:") + "data:".length;
  const to = block.lastIndexOf(", sideChannel");
  const data = JSON.parse(block.slice(from, to)) as [GJob[] | null, unknown, number, number];
  return { jobs: data[0] ?? [], total: Number(data[2]) || 0, pageSize: Number(data[3]) || 20 };
}

export function parseGoogle(jobs: GJob[], company?: string): RawJob[] {
  return jobs.map((j) => {
    const id = String(j[0]);
    const locations = Array.isArray(j[9]) ? (j[9] as unknown[][]).map((l) => String(l[0] ?? "")) : [];
    const locationRaw = unique(locations).join("; ");
    const created = Array.isArray(j[12]) ? Number(j[12][0]) : NaN;
    const url = `${BASE}/${id}`;
    return {
      source: "google",
      sourceJobId: id,
      company: { name: company ?? String(j[7] ?? "Google") },
      title: String(j[1]).trim(),
      url,
      applyUrl: url,
      locationRaw,
      workplaceType: inferWorkplace(locationRaw),
      jdText: [html(j[10]), html(j[3]) && `Responsibilities\n${html(j[3])}`, html(j[4]) && `Qualifications\n${html(j[4])}`].filter(Boolean).join("\n\n"),
      postedAt: Number.isFinite(created) ? new Date(created * 1000) : undefined,
      tags: [],
    };
  });
}

const LEVELS = ["EARLY", "INTERN_AND_APPRENTICE"]; // new grad / ~1-2 years, and internships
const MAX_PAGES = 5;

export async function fetchGoogle(site: CareerSite, titleOk: TitleFilter): Promise<SiteResult> {
  const jobs = new Map<string, RawJob>();
  for (const q of site.searches ?? ["software engineer", "software developer"]) {
    for (const level of LEVELS) {
      for (let page = 1; page <= MAX_PAGES; page++) {
        const data = googleData(await getText(`${BASE}?location=India&q=${encodeURIComponent(q)}&target_level=${level}&page=${page}`));
        for (const j of parseGoogle(data.jobs, site.company)) {
          if (level === "INTERN_AND_APPRENTICE") j.tags = ["Internship"];
          if (titleOk(j.title)) jobs.set(j.sourceJobId, j);
        }
        if (data.jobs.length < data.pageSize || page * data.pageSize >= data.total) break;
      }
    }
  }
  return { jobs: [...jobs.values()], complete: true };
}
