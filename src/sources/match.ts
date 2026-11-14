/**
 * Telling whether two postings are the same job, e.g. a LinkedIn listing and the
 * posting on the company's own Greenhouse board. Used to apply through the
 * company's form and to close job-site copies of postings the company took down.
 *
 * "The same posting" means all of: nearly the same title, mostly the same
 * description, and a matching location. The description check matters most:
 * another company can have the same name, and sibling roles at one company share
 * a lot of boilerplate.
 */

export const MIN_TITLE_SIMILARITY = 0.75;
export const MIN_JD_SIMILARITY = 0.8;
const MIN_SHINGLES = 30; // shorter descriptions can't be compared reliably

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
export function placeMatch(aLocation: string, bLocation: string): 0 | 1 | 2 {
  const a = placeOf(aLocation);
  const b = placeOf(bLocation);
  for (const n of a.names) if (b.names.has(n)) return 2;
  if (a.india && b.india) return 1;
  if (a.remote && b.remote && !a.names.size && !b.names.size && !a.india && !b.india) return 1;
  return 0;
}

export interface PostingText {
  title: string;
  jdText: string;
  locationRaw: string | null;
}

/** Compares two postings: how alike, by title, description and place. */
export function comparePostings(a: PostingText, b: PostingText) {
  const title = titleSimilarity(a.title, b.title);
  const jd = jdSimilarity(a.jdText, b.jdText);
  const place = placeMatch(a.locationRaw ?? "", b.locationRaw ?? "");
  return { title, jd, place, same: title >= MIN_TITLE_SIMILARITY && jd >= MIN_JD_SIMILARITY && place > 0 };
}
