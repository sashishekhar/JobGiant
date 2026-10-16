import { HttpError, mapLimit } from "../http";
import { companySlug } from "../text";
import type { AtsType, RawJob } from "../types";
import { fetchAshby } from "./ashby";
import { fetchGreenhouse } from "./greenhouse";
import { fetchLever } from "./lever";

export const ATS_TYPES: AtsType[] = ["greenhouse", "lever", "ashby"];

const FETCHERS: Record<AtsType, (token: string, companyName: string) => Promise<RawJob[]>> = {
  greenhouse: fetchGreenhouse,
  lever: fetchLever,
  ashby: fetchAshby,
};

export function fetchBoard(type: AtsType, token: string, companyName: string): Promise<RawJob[]> {
  return FETCHERS[type](token, companyName);
}

// ---------- probing: find a company's public board from its name ----------

const NOISE_WORDS = /\b(ai|labs?|technologies|technology|tech|hq|app|io|india|software|solutions|systems)\b/g;

/** Board tokens worth trying for a company name, most likely first. */
export function candidateTokens(name: string): string[] {
  const slug = companySlug(name);
  const compact = slug.replace(/-/g, "");
  const core = slug.replace(NOISE_WORDS, "").replace(/-+/g, "-").replace(/^-|-$/g, "");
  return [...new Set([compact, slug, core.replace(/-/g, ""), core].filter((t) => t.length >= 2))];
}

export interface ProbeHit {
  type: AtsType;
  token: string;
  total: number;
  indiaOrRemote: number; // postings whose location mentions India or remote
}

const INDIA_OR_REMOTE = /india|bengaluru|bangalore|hyderabad|pune|mumbai|delhi|gurugram|gurgaon|noida|chennai|remote|anywhere|worldwide|global/i;

/** Tries every candidate token on every ATS. Unknown boards 404, so only real ones come back. */
export async function probeCompany(name: string): Promise<ProbeHit[]> {
  const attempts = candidateTokens(name).flatMap((token) => ATS_TYPES.map((type) => ({ type, token })));
  const results = await mapLimit(attempts, 4, async ({ type, token }) => {
    try {
      const jobs = await FETCHERS[type](token, name);
      return { type, token, total: jobs.length, indiaOrRemote: jobs.filter((j) => INDIA_OR_REMOTE.test(j.locationRaw)).length };
    } catch (err) {
      if (err instanceof HttpError || err instanceof TypeError || err instanceof SyntaxError) return null;
      throw err;
    }
  });
  // An empty board under a guessed token is usually a false positive; keep only boards with postings.
  return results.filter((r): r is ProbeHit => r !== null && r.total > 0);
}
