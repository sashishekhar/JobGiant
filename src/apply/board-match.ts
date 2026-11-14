import { prisma } from "@/lib/db";
import { logger } from "@/lib/log";
import { ATS_TYPES, fetchBoard, probeCompany } from "@/sources/ats";
import type { AtsType, RawJob } from "@/sources/types";
import type { AtsTarget } from "./types";

/**
 * Jobs found on LinkedIn, Indeed, Wellfound ... usually link to the job site,
 * not to a form we can fill. When the company has a public Greenhouse, Lever or
 * Ashby board, look for the same posting there and apply on the company's form.
 *
 * "The same posting" means all of: nearly the same title, mostly the same
 * description, and a matching location. The description check matters most: a
 * board guessed from the company's name can belong to another company with the
 * same name, and sibling roles at one company share a lot of boilerplate.
 *
 * A guessed board is saved on the company only once a posting on it matched, so
 * the nightly fetch reads that board from then on. Companies with no board are
 * looked up again after BOARD_RECHECK_DAYS.
 */

const log = logger("apply");
const BOARD_RECHECK_DAYS = 30;

export const MIN_TITLE_SIMILARITY = 0.75;
export const MIN_JD_SIMILARITY = 0.8;
const MIN_SHINGLES = 30; // shorter descriptions can't be compared reliably

// ---------- comparing two postings ----------

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);

const TITLE_NOISE = new Set(["remote", "hybrid", "onsite", "india"]);

/** Share of title words in common (Jaccard), ignoring punctuation and remote/hybrid/onsite/India. */
export function titleSimilarity(a: string, b: string): number {
  const x = new Set(words(a).filter((w) => !TITLE_NOISE.has(w)));
  const y = new Set(words(b).filter((w) => !TITLE_NOISE.has(w)));
  let common = 0;
  for (const w of x) if (y.has(w)) common++;
  const union = x.size + y.size - common;
  return union ? common / union : 0;
}

function shingles(text: string, n = 5): Set<string> {
  const w = words(text);
  const out = new Set<string>();
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(" "));
  return out;
}

/**
 * How much of the shorter description appears word for word in the other
 * (5-word runs). 1 = one is a copy of the other, even if a job site cut it short.
 */
export function jdSimilarity(a: string, b: string): number {
  const x = shingles(a);
  const y = shingles(b);
  const [small, large] = x.size <= y.size ? [x, y] : [y, x];
  if (small.size < MIN_SHINGLES) return 0;
  let common = 0;
  for (const s of small) if (large.has(s)) common++;
  return common / small.size;
}

const CITY_ALIASES: [RegExp, string][] = [
  [/\bbangalore\b/g, "bengaluru"],
  [/\bgurgaon\b/g, "gurugram"],
  [/\bbombay\b/g, "mumbai"],
  [/\bnew delhi\b/g, "delhi"],
  [/\bmadras\b/g, "chennai"],
  [/\bcalcutta\b/g, "kolkata"],
];
const INDIA = /\bindia\b|bengaluru|hyderabad|pune|mumbai|delhi|gurugram|noida|chennai|kolkata|ahmedabad|jaipur|kochi|chandigarh|indore|coimbatore/;
const REMOTE = /\b(remote|anywhere|worldwide|global)\b/;
const PLACE_NOISE = new Set(["remote", "hybrid", "onsite", "site", "office", "india", "anywhere", "worldwide", "global", "and", "the", "united", "states", "kingdom", "usa"]);

function placeOf(location: string) {
  let s = location.toLowerCase();
  for (const [re, to] of CITY_ALIASES) s = s.replace(re, to);
  return {
    names: new Set(words(s).filter((w) => w.length >= 3 && !PLACE_NOISE.has(w))),
    india: INDIA.test(s),
    remote: REMOTE.test(s),
  };
}

/** 2 = same city/place, 1 = same country (India) or both remote with no place named, 0 = different places. */
export function placeMatch(jobLocation: string, postingLocation: string): 0 | 1 | 2 {
  const a = placeOf(jobLocation);
  const b = placeOf(postingLocation);
  for (const n of a.names) if (b.names.has(n)) return 2;
  if (a.india && b.india) return 1;
  if (a.remote && b.remote && !a.names.size && !b.names.size && !a.india && !b.india) return 1;
  return 0;
}

/**
 * The board posting that is this job, or null. When the role is posted in
 * several places and none is the job's own city, nothing is picked: which
 * office to apply to is your call.
 */
export function pickPosting(job: { title: string; jdText: string; locationRaw: string | null }, postings: RawJob[]): RawJob | null {
  const matches = postings
    .map((p) => ({
      p,
      title: titleSimilarity(job.title, p.title),
      jd: jdSimilarity(job.jdText, p.jdText),
      place: placeMatch(job.locationRaw ?? "", p.locationRaw),
    }))
    .filter((m) => m.title >= MIN_TITLE_SIMILARITY && m.jd >= MIN_JD_SIMILARITY && m.place > 0);
  if (!matches.length) return null;
  const best = Math.max(...matches.map((m) => m.place));
  const top = matches.filter((m) => m.place === best).sort((x, y) => y.jd - x.jd);
  if (best === 1 && top.length > 1) return null;
  return top[0]!.p;
}

// ---------- finding the board ----------

interface JobForBoard {
  id: number;
  title: string;
  jdText: string;
  locationRaw: string | null;
  company: { id: number; name: string; atsType: string | null; atsToken: string | null; radarCheckedAt: Date | null };
}

/** The company's own application form for this job, when it has one we can fill. */
export async function findOnCompanyBoard(job: JobForBoard, opts: { dryRun?: boolean } = {}): Promise<AtsTarget | null> {
  const c = job.company;
  const known = c.atsToken && ATS_TYPES.includes(c.atsType as AtsType);
  // A company hiring through another system (Workable, its own site) has no board to find.
  if (!known && c.atsType) return null;
  if (!known && c.radarCheckedAt && c.radarCheckedAt.getTime() > Date.now() - BOARD_RECHECK_DAYS * 86_400_000) return null;

  const name = c.name.replace(/\(.*?\)/g, " ").trim(); // "Agentrail (EF S26)" → "Agentrail"
  const boards: { type: AtsType; token: string }[] = known
    ? [{ type: c.atsType as AtsType, token: c.atsToken! }]
    : (await probeCompany(name)).map((h) => ({ type: h.type, token: h.token }));

  for (const b of boards) {
    const postings = await fetchBoard(b.type, b.token, c.name).catch(() => [] as RawJob[]);
    const match = pickPosting(job, postings);
    if (!match) continue;
    if (!known && !opts.dryRun) {
      await prisma.company.update({ where: { id: c.id }, data: { atsType: b.type, atsToken: b.token, radarCheckedAt: new Date() } });
      log.info(`${c.name}: found its ${b.type} board (${b.token}) through job ${job.id}; the nightly fetch reads it from now on`);
    }
    return { type: b.type, board: b.token, postingId: match.sourceJobId };
  }
  if (!known && !opts.dryRun) await prisma.company.update({ where: { id: c.id }, data: { radarCheckedAt: new Date() } });
  return null;
}
