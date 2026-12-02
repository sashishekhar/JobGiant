import { prisma } from "@/lib/db";
import { logger } from "@/lib/log";
import { referralRank } from "./referral";

/**
 * Who to write to at a company, cheapest source first:
 *  1. a public hiring address (e.g. written in a Hacker News "Who is hiring?" post)
 *  2. Hunter's domain search (free plan: ~50 credits a month, so one lookup per company, ever)
 * For a hiring email: engineering leaders first, then founders, then recruiters.
 * For a referral ask (big companies, see referral.ts): engineers, then engineering managers.
 * Everyone else is skipped.
 *
 * Location: referral asks only go to people in India, nearest first (the job's
 * city, then anywhere in India); no one in India means no ask. Hiring emails look
 * in India first when the role or company is here, then anywhere (a founder abroad
 * still decides). Person.sourceUrl records where a contact was found.
 *
 * Env: HUNTER_API_KEY (hunter.io → API).
 */

const log = logger("people");
const HUNTER = "https://api.hunter.io/v2";

/** Hunter's free plan is out of searches (or rate-limited); try again next month. */
export class HunterQuotaError extends Error {}
/** Hunter didn't recognize a filter value (its department / seniority lists aren't fixed). */
class HunterFilterError extends Error {}

export type Purpose = "hiring" | "referral";

export const hunterConfigured = () => Boolean(process.env.HUNTER_API_KEY);

const RANKS: [RegExp, number][] = [
  [/\b(cto|chief technology|vp,? (of )?engineering|head of (engineering|technology|tech)|director,? (of )?engineering|engineering (manager|lead|director|head)|tech(nical)? lead)\b/i, 1],
  [/\b(co-?founder|founder|ceo|chief executive)\b/i, 2],
  [/\b(talent|recruit\w*|hiring|people|hr\b|human resources)\b/i, 3],
];

/** 1 = best contact for a hiring email; null = don't email this person. */
export function contactRank(position: string | null | undefined): number | null {
  if (!position) return null;
  for (const [re, rank] of RANKS) if (re.test(position)) return rank;
  return null;
}

export interface Contact {
  name: string;
  firstName: string | null;
  role: string | null;
  email: string;
  method: "hunter" | "public";
  verification: string | null; // verified | catch_all | unknown
  confidence: number | null;
  linkedinUrl: string | null;
  rank: number;
}

interface HunterEmail {
  value: string;
  type?: string;
  confidence?: number;
  first_name?: string | null;
  last_name?: string | null;
  position?: string | null;
  linkedin?: string | null;
  verification?: { status?: string | null } | null;
}

const VERIFICATION: Record<string, string> = { valid: "verified", accept_all: "catch_all" };

export const rankFor = (purpose: Purpose) => (purpose === "referral" ? referralRank : contactRank);

/** Ranked contacts from a Hunter domain-search response (pure, so it's testable). */
export function pickContacts(emails: HunterEmail[], max = 3, purpose: Purpose = "hiring"): Contact[] {
  const rankOf = rankFor(purpose);
  return emails
    .filter((e) => e.type !== "generic" && e.verification?.status !== "invalid")
    .map((e) => ({ e, rank: rankOf(e.position) }))
    .filter((x): x is { e: HunterEmail; rank: number } => x.rank !== null)
    .sort((a, b) => a.rank - b.rank || (b.e.confidence ?? 0) - (a.e.confidence ?? 0))
    .slice(0, max)
    .map(({ e, rank }) => ({
      name: [e.first_name, e.last_name].filter(Boolean).join(" ") || e.value.split("@")[0]!,
      firstName: e.first_name ?? null,
      role: e.position ?? null,
      email: e.value.toLowerCase(),
      method: "hunter" as const,
      verification: VERIFICATION[e.verification?.status ?? ""] ?? "unknown",
      confidence: e.confidence ?? null,
      linkedinUrl: e.linkedin ?? null,
      rank,
    }));
}

/** Safe to send without you checking it first: Hunter verified it, or is very confident. */
export const trustedAddress = (c: Pick<Contact, "method" | "verification" | "confidence">) =>
  c.method === "public" || c.verification === "verified" || (c.confidence ?? 0) >= 90;

/** GET with query parameters; POST (JSON body) when a body is given, which Hunter needs for its location filter. */
async function hunter<T>(path: string, params: Record<string, string>, post?: Record<string, unknown>): Promise<T> {
  const url = `${HUNTER}${path}?${new URLSearchParams({ ...params, api_key: process.env.HUNTER_API_KEY! })}`;
  const res = await fetch(url, {
    signal: AbortSignal.timeout(30_000),
    ...(post ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...params, ...post }) } : {}),
  });
  const body = (await res.json().catch(() => ({}))) as { data?: T; errors?: { id?: string; details?: string }[] };
  if (res.ok && body.data) return body.data;
  const detail = body.errors?.map((e) => e.details ?? e.id).join("; ") ?? "";
  if (res.status === 400 && body.errors?.some((e) => /invalid_(department|seniority)/.test(e.id ?? ""))) throw new HunterFilterError(detail);
  if (res.status === 429 || /usage_exceeded|exceeded|quota|upgrade/i.test(`${body.errors?.map((e) => e.id).join(" ")} ${detail}`)) {
    throw new HunterQuotaError(`Hunter: ${detail || "out of credits"}`);
  }
  // Hunter's own outage (502 from Cloudflare, ...): no lookups tonight, drafting carries on.
  if (res.status >= 500) throw new HunterQuotaError(`Hunter is unavailable (HTTP ${res.status}); lookups wait for the next night`);
  throw new HunterRequestError(res.status, `Hunter ${path} → ${res.status}: ${detail}`);
}

/** Hunter refused a request (e.g. a filter it doesn't accept). */
class HunterRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Searches left this month, or null if Hunter doesn't say. */
export async function hunterSearchesLeft(): Promise<number | null> {
  const acct = await hunter<{ requests?: { searches?: { used?: number; available?: number } }; credits?: { used?: number; available?: number } }>("/account", {});
  const s = acct.requests?.searches ?? acct.credits;
  return s?.available !== undefined ? Math.max(0, s.available - (s.used ?? 0)) : null;
}

// ---------- where people are ----------

/** A place to look for contacts: country as an ISO code ("IN"), city as Hunter spells it. */
export interface Place {
  country: string;
  city?: string;
}

// Job locations name a city, an alias, or just a state code ("KA, India", "TS, India").
const CITIES: [RegExp, string[]][] = [
  [/\b(bengaluru|bangalore)\b|\bKA\b|karnataka/i, ["Bengaluru", "Bangalore"]],
  [/\bhyderabad\b|\b(TS|TG)\b|telangana/i, ["Hyderabad"]],
  [/\bpune\b/i, ["Pune"]],
  [/\b(mumbai|bombay)\b/i, ["Mumbai"]],
  [/\b(gurugram|gurgaon)\b|\bHR\b|haryana/i, ["Gurugram", "Gurgaon"]],
  [/\bnoida\b/i, ["Noida"]],
  [/\bdelhi\b|\bDL\b/i, ["New Delhi", "Delhi"]],
  [/\b(chennai|madras)\b|\bTN\b|tamil nadu/i, ["Chennai"]],
  [/\b(kolkata|calcutta)\b|\bWB\b|west bengal/i, ["Kolkata"]],
  [/\bahmedabad\b/i, ["Ahmedabad"]],
];

/**
 * Where to look for someone at a company, nearest first: the job's city, then
 * anywhere in India. People abroad rarely answer a cold ask about a role in India.
 */
export function placesFor(location: string | null | undefined): Place[] {
  const cities = CITIES.find(([re]) => re.test(location ?? ""))?.[1] ?? [];
  return [...cities.map((city) => ({ country: "IN", city })), { country: "IN" }];
}

const placeText = (p: Place) => [p.city, p.country].filter(Boolean).join(", ");
/** Person.sourceUrl records where Hunter found them: "hunter.io · Bengaluru, IN". */
const sourceFor = (c: Contact, place: Place | null) => (c.method !== "hunter" ? null : place ? `hunter.io · ${placeText(place)}` : "hunter.io");
/** Found by a search limited to India (people found before location search existed are unknown). */
export const foundInIndia = (sourceUrl: string | null | undefined) => /· (.+, )?IN$/.test(sourceUrl ?? "");

async function save(companyId: number, c: Contact, place: Place | null = null): Promise<void> {
  const existing = await prisma.emailAddr.findUnique({ where: { address: c.email }, include: { person: true } });
  if (existing) {
    // Seen again by a search limited to India: now we know where they are.
    if (place && !foundInIndia(existing.person.sourceUrl)) await prisma.person.update({ where: { id: existing.personId }, data: { sourceUrl: sourceFor(c, place) } });
    return;
  }
  const person = (await prisma.person.findFirst({ where: { companyId, name: c.name } })) ??
    (await prisma.person.create({ data: { companyId, name: c.name, role: c.role, linkedinUrl: c.linkedinUrl, sourceUrl: sourceFor(c, place) } }));
  await prisma.emailAddr.create({ data: { personId: person.id, address: c.email, method: c.method, verification: c.verification, confidence: c.confidence } });
}

type DomainSearch = { pattern?: string | null; emails?: HunterEmail[] };

/** One domain search, limited to a place when given (Hunter's location filter needs a POST). */
async function domainSearch(params: Record<string, string>, place: Place | null): Promise<DomainSearch> {
  return place ? hunter<DomainSearch>("/domain-search", params, { location: { include: [place] } }) : hunter<DomainSearch>("/domain-search", params);
}

/** Engineers at a domain: Hunter filtered to engineering, falling back to everyone if it rejects the filter. */
async function searchEngineers(domain: string, place: Place | null): Promise<DomainSearch> {
  const base = { domain, type: "personal", limit: "10" };
  try {
    return await domainSearch({ ...base, department: "it,engineering", seniority: "junior,senior" }, place);
  } catch (err) {
    if (!(err instanceof HunterFilterError)) throw err;
    log.warn(`Hunter rejected the engineering filter (${err.message}); searching without it`);
    return domainSearch(base, place);
  }
}

/**
 * Tries each place in order and stops at the first that has anyone. A search that
 * finds nobody doesn't use a Hunter credit, so this costs one search at most.
 * null in the list = anywhere.
 */
async function searchNearest(
  places: (Place | null)[],
  search: (place: Place | null) => Promise<DomainSearch>,
): Promise<{ data: DomainSearch; place: Place | null; complete: boolean }> {
  let last: DomainSearch = {};
  let complete = true;
  for (const place of places) {
    try {
      last = await search(place);
    } catch (err) {
      // A place Hunter won't search by: skip it (never widen to "anywhere" for it), and search again another night.
      if (!(err instanceof HunterRequestError) || !place) throw err;
      log.warn(`Hunter rejected the location filter ${placeText(place)}: ${err.message}`);
      complete = false;
      continue;
    }
    if (last.emails?.length) return { data: last, place, complete };
  }
  return { data: last, place: null, complete };
}

/**
 * Finds and stores contacts for a company: at most one Hunter lookup per company
 * for hiring emails, and one more (engineers only) if it's a referral company.
 * Returns how many usable contacts it now has.
 */
export async function findPeople(
  company: { id: number; name: string; domain: string | null; hiringEmail: string | null; peopleCheckedAt: Date | null; referralCheckedAt: Date | null },
  opts: {
    hunter: boolean;
    purpose?: Purpose;
    /** Nearest first (see placesFor). Referral asks only ever look here; hiring emails fall back to anywhere. */
    places?: Place[];
    /** Referral asks: people to keep from a search (a job is asked about in waves, up to 5 people). */
    maxContacts?: number;
  },
): Promise<number> {
  if (opts.purpose === "referral") {
    // The caller decides when a search is due: never searched, or everyone found has been asked.
    if (opts.hunter && company.domain && hunterConfigured()) {
      const places = opts.places?.length ? opts.places : [{ country: "IN" }];
      const { data, place, complete } = await searchNearest(places, (p) => searchEngineers(company.domain!, p));
      const contacts = pickContacts(data.emails ?? [], opts.maxContacts ?? 5, "referral");
      for (const c of contacts) await save(company.id, c, place);
      if (complete || contacts.length) {
        await prisma.company.update({ where: { id: company.id }, data: { referralCheckedAt: new Date(), emailPattern: data.pattern ?? undefined } });
      }
      log.info(`${company.name}: ${contacts.length} engineer(s) to ask for a referral${place ? ` in ${placeText(place)}` : " (nobody in India on Hunter)"}`);
    }
    return prisma.emailAddr.count({ where: { person: { companyId: company.id }, verification: { not: "bounced" } } });
  }
  if (company.hiringEmail) {
    await save(company.id, {
      name: `${company.name} hiring team`,
      firstName: null,
      role: "Hiring contact (public)",
      email: company.hiringEmail.toLowerCase(),
      method: "public",
      verification: null,
      confidence: null,
      linkedinUrl: null,
      rank: 0,
    });
  }
  if (opts.hunter && !company.peopleCheckedAt && company.domain && hunterConfigured()) {
    // India first when the role or company is here; a founder or engineering leader anywhere still decides.
    const places = [...(opts.places ?? []), null];
    const params = { domain: company.domain, type: "personal", limit: "10" };
    const { data, place } = await searchNearest(places, (p) => domainSearch(params, p)); // ends with "anywhere", so always complete
    const contacts = pickContacts(data.emails ?? []);
    for (const c of contacts) await save(company.id, c, place);
    await prisma.company.update({ where: { id: company.id }, data: { peopleCheckedAt: new Date(), emailPattern: data.pattern ?? null } });
    log.info(`${company.name}: ${data.emails?.length ?? 0} people on Hunter${place ? ` in ${placeText(place)}` : ""}, ${contacts.length} worth emailing`);
  }
  return prisma.emailAddr.count({ where: { person: { companyId: company.id }, verification: { not: "bounced" } } });
}
