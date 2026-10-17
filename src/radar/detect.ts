import * as cheerio from "cheerio";
import { getJson, getText } from "@/sources/http";
import { companySlug } from "@/sources/text";

/**
 * Finds a company's job board from its website: links/embeds on the homepage,
 * then its careers page, then a guess from the domain name (verified, because
 * name-only guesses hit the wrong company — "slice", "neon", "porter").
 */

export type AtsKind =
  | "greenhouse" | "lever" | "ashby" // fetched nightly
  | "workable" | "smartrecruiters" | "recruitee" | "keka" | "darwinbox" | "zoho" | "freshteam" | "wellfound" | "yc";

export const FETCHABLE: AtsKind[] = ["greenhouse", "lever", "ashby"];

export interface Detected {
  type: AtsKind;
  token: string;
  via: "homepage" | "careers page" | "domain guess";
  careersUrl?: string;
}

const LINKS: [AtsKind, RegExp][] = [
  ["greenhouse", /(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io\/(?:embed\/job_board(?:\/js)?\?for=)?([\w-]+)/i],
  ["lever", /jobs\.(?:eu\.)?lever\.co\/([\w.-]+)/i],
  ["ashby", /jobs\.ashbyhq\.com\/([\w.%-]+)/i],
  ["workable", /apply\.workable\.com\/([\w-]+)/i],
  ["smartrecruiters", /(?:careers|jobs)\.smartrecruiters\.com\/([\w-]+)/i],
  ["recruitee", /\/\/([\w-]+)\.recruitee\.com/i],
  ["keka", /\/\/([\w-]+)\.keka\.com\/careers/i],
  ["darwinbox", /\/\/([\w-]+)\.darwinbox\.in/i],
  ["zoho", /\/\/([\w-]+)\.zohorecruit\.(?:com|in)/i],
  ["freshteam", /\/\/([\w-]+)\.freshteam\.com/i],
  ["wellfound", /(?:wellfound|angel)\.co(?:m)?\/company\/([\w-]+)/i],
  ["yc", /ycombinator\.com\/companies\/([\w-]+)\/jobs/i],
];

const NOT_TOKENS = new Set(["embed", "job_board", "js", "v1", "jobs", "api", "www", "careers", "app"]);

/** First job-board link in a page (supported boards win over others). */
export function findBoard(html: string): { type: AtsKind; token: string } | null {
  const hits: { type: AtsKind; token: string }[] = [];
  for (const [type, re] of LINKS) {
    for (const m of html.matchAll(new RegExp(re.source, "gi"))) {
      const token = decodeURIComponent(m[1]!).replace(/[/?#].*$/, "");
      if (token && !NOT_TOKENS.has(token.toLowerCase())) hits.push({ type, token });
    }
  }
  return hits.find((h) => FETCHABLE.includes(h.type)) ?? hits[0] ?? null;
}

/** Links on a page that look like a careers page. */
export function careersLinks(html: string, base: string): string[] {
  const $ = cheerio.load(html);
  const out = new Set<string>();
  $("a[href]").each((_, a) => {
    const href = $(a).attr("href")!;
    const text = $(a).text().trim();
    if (!/career|jobs?\b|join (us|our team)|work (with|at) us|we['’]?re hiring|open (roles|positions)/i.test(`${href} ${text}`)) return;
    try {
      out.add(new URL(href, base).toString());
    } catch {
      /* not a URL */
    }
  });
  return [...out].slice(0, 3);
}

export function domainOf(url: string): string | null {
  try {
    return new URL(url.startsWith("http") ? url : `https://${url}`).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

async function page(url: string): Promise<string | null> {
  try {
    return await getText(url, { timeoutMs: 15_000, retries: 0 });
  } catch {
    return null;
  }
}

/** A board guessed from the domain ("rapidcanvas.ai" → "rapidcanvas"), only kept if it verifiably belongs to this company. */
async function guessFromDomain(name: string, domain: string): Promise<Detected | null> {
  const stem = domain.split(".")[0]!;
  const nameSlug = companySlug(name).replace(/-/g, "");
  // Greenhouse reports the company name, so it can be checked.
  try {
    const gh = await getJson<{ jobs: { company_name?: string }[] }>(`https://boards-api.greenhouse.io/v1/boards/${stem}/jobs`, { timeoutMs: 15_000, retries: 0 });
    const reported = companySlug(gh.jobs[0]?.company_name ?? "").replace(/-/g, "");
    if (gh.jobs.length && reported && (reported.includes(nameSlug) || nameSlug.includes(reported))) {
      return { type: "greenhouse", token: stem, via: "domain guess" };
    }
  } catch {
    /* no board */
  }
  // Lever / Ashby don't; accept them only when the domain stem is distinctive and equals the company name.
  if (stem.length < 5 || stem !== nameSlug) return null;
  for (const [type, url] of [
    ["lever", `https://api.lever.co/v0/postings/${stem}?mode=json`],
    ["ashby", `https://api.ashbyhq.com/posting-api/job-board/${stem}`],
  ] as const) {
    try {
      const data = await getJson<unknown>(url, { timeoutMs: 15_000, retries: 0 });
      const jobs = Array.isArray(data) ? data : (data as { jobs?: unknown[] }).jobs;
      if (jobs?.length) return { type, token: stem, via: "domain guess" };
    } catch {
      /* no board */
    }
  }
  return null;
}

export async function detectBoard(name: string, website: string): Promise<Detected | null> {
  const base = website.startsWith("http") ? website : `https://${website}`;
  const home = await page(base);
  if (home) {
    const hit = findBoard(home);
    if (hit) return { ...hit, via: "homepage" };
    for (const link of careersLinks(home, base)) {
      const html = await page(link);
      const found = html && findBoard(html);
      if (found) return { ...found, via: "careers page", careersUrl: link };
    }
  }
  for (const path of ["/careers", "/jobs"]) {
    const html = await page(new URL(path, base).toString());
    const found = html && findBoard(html);
    if (found) return { ...found, via: "careers page", careersUrl: new URL(path, base).toString() };
  }
  const domain = domainOf(base);
  return domain ? guessFromDomain(name, domain) : null;
}
