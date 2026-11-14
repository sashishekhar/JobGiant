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

async function hunter<T>(path: string, params: Record<string, string>): Promise<T> {
  const url = `${HUNTER}${path}?${new URLSearchParams({ ...params, api_key: process.env.HUNTER_API_KEY! })}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  const body = (await res.json().catch(() => ({}))) as { data?: T; errors?: { id?: string; details?: string }[] };
  if (res.ok && body.data) return body.data;
  const detail = body.errors?.map((e) => e.details ?? e.id).join("; ") ?? "";
  if (res.status === 400 && body.errors?.some((e) => /invalid_(department|seniority)/.test(e.id ?? ""))) throw new HunterFilterError(detail);
  if (res.status === 429 || /usage_exceeded|exceeded|quota|upgrade/i.test(`${body.errors?.map((e) => e.id).join(" ")} ${detail}`)) {
    throw new HunterQuotaError(`Hunter: ${detail || "out of credits"}`);
  }
  throw new Error(`Hunter ${path} → ${res.status}: ${detail}`);
}

/** Searches left this month, or null if Hunter doesn't say. */
export async function hunterSearchesLeft(): Promise<number | null> {
  const acct = await hunter<{ requests?: { searches?: { used?: number; available?: number } }; credits?: { used?: number; available?: number } }>("/account", {});
  const s = acct.requests?.searches ?? acct.credits;
  return s?.available !== undefined ? Math.max(0, s.available - (s.used ?? 0)) : null;
}

async function save(companyId: number, c: Contact): Promise<void> {
  const existing = await prisma.emailAddr.findUnique({ where: { address: c.email } });
  if (existing) return;
  const person = (await prisma.person.findFirst({ where: { companyId, name: c.name } })) ??
    (await prisma.person.create({ data: { companyId, name: c.name, role: c.role, linkedinUrl: c.linkedinUrl, sourceUrl: c.method === "hunter" ? "hunter.io" : null } }));
  await prisma.emailAddr.create({ data: { personId: person.id, address: c.email, method: c.method, verification: c.verification, confidence: c.confidence } });
}

type DomainSearch = { pattern?: string | null; emails?: HunterEmail[] };

/** Engineers at a domain: Hunter filtered to engineering, falling back to everyone if it rejects the filter. */
async function searchEngineers(domain: string): Promise<DomainSearch> {
  const base = { domain, type: "personal", limit: "10" };
  try {
    return await hunter<DomainSearch>("/domain-search", { ...base, department: "it,engineering", seniority: "junior,senior" });
  } catch (err) {
    if (!(err instanceof HunterFilterError)) throw err;
    log.warn(`Hunter rejected the engineering filter (${err.message}); searching without it`);
    return hunter<DomainSearch>("/domain-search", base);
  }
}

/**
 * Finds and stores contacts for a company: at most one Hunter lookup per company
 * for hiring emails, and one more (engineers only) if it's a referral company.
 * Returns how many usable contacts it now has.
 */
export async function findPeople(
  company: { id: number; name: string; domain: string | null; hiringEmail: string | null; peopleCheckedAt: Date | null; referralCheckedAt: Date | null },
  opts: { hunter: boolean; purpose?: Purpose },
): Promise<number> {
  if (opts.purpose === "referral") {
    if (opts.hunter && !company.referralCheckedAt && company.domain && hunterConfigured()) {
      const data = await searchEngineers(company.domain);
      const contacts = pickContacts(data.emails ?? [], 3, "referral");
      for (const c of contacts) await save(company.id, c);
      await prisma.company.update({ where: { id: company.id }, data: { referralCheckedAt: new Date(), emailPattern: data.pattern ?? undefined } });
      log.info(`${company.name}: ${data.emails?.length ?? 0} engineers on Hunter, ${contacts.length} to ask for a referral`);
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
    const data = await hunter<{ pattern?: string | null; emails?: HunterEmail[] }>("/domain-search", { domain: company.domain, type: "personal", limit: "10" });
    const contacts = pickContacts(data.emails ?? []);
    for (const c of contacts) await save(company.id, c);
    await prisma.company.update({ where: { id: company.id }, data: { peopleCheckedAt: new Date(), emailPattern: data.pattern ?? null } });
    log.info(`${company.name}: ${data.emails?.length ?? 0} people on Hunter, ${contacts.length} worth emailing`);
  }
  return prisma.emailAddr.count({ where: { person: { companyId: company.id }, verification: { not: "bounced" } } });
}
