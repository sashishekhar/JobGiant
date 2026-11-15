import { CAREER_SITE_TYPES, type Companies, type Filters } from "@/lib/config";
import type { RawJob } from "@/sources/types";

/**
 * Cheap, rule-based gate applied before anything is stored. It only removes
 * jobs that clearly can't fit (wrong role, blocked company, clearly located
 * elsewhere, stale). Anything ambiguous is kept for Phase 2's precise scoring.
 */

export type DropReason = "title" | "experience" | "blocked_company" | "agency" | "location" | "stale";

// ---------- recruitment agencies ----------

export interface AgencyRules {
  names: RegExp | null; // company names (config: blocklist.agency_names)
  phrases: RegExp | null; // whole phrases in the description (config: blocklist.agency_phrases)
}

export function agencyRules(companies: Companies): AgencyRules {
  const names = companies.blocklist.agency_names;
  // Whole words only: "for our client" is an agency, "for our clients" is any company.
  const phrases = companies.blocklist.agency_phrases.map((p) => escapeRegex(p.trim()).replace(/\s+/g, "\\s+"));
  return {
    names: names.length ? new RegExp(names.map((p) => `(?:${p})`).join("|"), "i") : null,
    phrases: phrases.length ? new RegExp(`(?<![a-z])(?:${phrases.join("|")})(?![a-z])`, "i") : null,
  };
}

/** A recruitment agency, staffing firm or consultancy, by its name or by "our client ..." wording. */
export function looksLikeAgency(companyName: string, jdText: string, rules: AgencyRules): boolean {
  return Boolean(rules.names?.test(companyName.trim()) || rules.phrases?.test(jdText));
}

export interface PrefilterRules {
  include: RegExp[];
  exclude: RegExp[];
  blockedCompany: RegExp | null;
  agency: AgencyRules;
  maxAgeDays: number;
  maxRequiredYoe: number;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function buildRules(filters: Filters, companies: Companies): PrefilterRules {
  const blocked = companies.blocklist.service_companies.map(escapeRegex);
  const exclude = filters.roles.include_internships
    ? filters.roles.exclude_titles.filter((p) => !p.includes("intern"))
    : filters.roles.exclude_titles;
  return {
    include: filters.roles.include_titles.map((p) => new RegExp(p, "i")),
    exclude: exclude.map((p) => new RegExp(p, "i")),
    blockedCompany: blocked.length ? new RegExp(`(^|[^a-z])(${blocked.join("|")})([^a-z]|$)`, "i") : null,
    agency: agencyRules(companies),
    // Ranking prefers fresh jobs; storage keeps a wider window so nothing open is lost.
    maxAgeDays: Math.max(30, filters.freshness_days * 2),
    maxRequiredYoe: filters.roles.stretch_required_yoe,
  };
}

// ---------- location ----------

const INDIA =
  /\b(india|indian|bengaluru|bangalore|hyderabad|pune|mumbai|delhi|new delhi|ncr|gurugram|gurgaon|noida|chennai|kolkata|ahmedabad|jaipur|kochi|trivandrum|thiruvananthapuram|indore|chandigarh|coimbatore|mysuru|mysore|bhubaneswar|nagpur|vadodara|surat|lucknow)\b/i;
const OPEN_TO_ALL = /\b(anywhere|worldwide|global(ly)?|apac|asia|asia[- ]pacific|international|all countries)\b/i;
const OTHER_PLACES =
  /\b(us|usa|u\.s\.?|united states|americas?|north america|latam|latin america|canada|mexico|brazil|argentina|colombia|chile|peru|uk|u\.k\.|united kingdom|england|scotland|ireland|europe|european|eu|emea|cet|germany|france|spain|portugal|italy|netherlands|poland|romania|sweden|norway|denmark|finland|switzerland|austria|belgium|czech|czechia|hungary|greece|ukraine|serbia|croatia|bulgaria|israel|turkey|africa|nigeria|kenya|egypt|uae|dubai|saudi|qatar|singapore|japan|korea|china|hong kong|taiwan|philippines|vietnam|indonesia|malaysia|thailand|pakistan|bangladesh|sri lanka|nepal|australia|new zealand|est|pst|cst|[a-z .]+,\s*(ca|ny|wa|tx|ma|il|co|ga|nc|va|or|fl|nj|pa|az|ut|mn|md|oh|mi|tn|dc))\b/i;
const SPONSORS_VISA =
  /\b(visa sponsorship (is )?(available|provided|offered)|(we|will|can) sponsor (your |a |the )?(work )?visa|relocation (assistance|support|package))\b/i;

export function locationLooksOk(job: RawJob): boolean {
  const restrictions = job.locationRestrictions ?? [];
  if (restrictions.length) return restrictions.some((r) => INDIA.test(r) || OPEN_TO_ALL.test(r));

  const loc = job.locationRaw.trim();
  if (!loc) return true; // unknown: let Phase 2 decide
  if (INDIA.test(loc) || OPEN_TO_ALL.test(loc)) return true;

  const remote = job.workplaceType === "remote" || /\bremote\b/i.test(loc);
  if (remote && !OTHER_PLACES.test(loc.replace(/\bremote\b/gi, ""))) return true; // plain "Remote"

  return SPONSORS_VISA.test(job.jdText); // onsite abroad only with sponsorship (tier D)
}

// ---------- experience ----------

// Seniority labels from LinkedIn ("Mid-Senior level"), Himalayas ("Senior", "Manager"), ...
const SENIOR_LEVEL = /\b(senior|director|executive|manager|lead|principal|staff)\b/i;

export function experienceTooHigh(job: RawJob, maxRequiredYoe: number): boolean {
  if (job.yoe?.min !== undefined && job.yoe.min > maxRequiredYoe) return true;
  return Boolean(job.level && SENIOR_LEVEL.test(job.level));
}

// ---------- the gate ----------

export function prefilter(job: RawJob, rules: PrefilterRules, now = new Date()): DropReason | null {
  if (!rules.include.some((r) => r.test(job.title)) || rules.exclude.some((r) => r.test(job.title))) return "title";
  if (experienceTooHigh(job, rules.maxRequiredYoe)) return "experience";
  if (rules.blockedCompany?.test(job.company.name)) return "blocked_company";
  if (looksLikeAgency(job.company.name, job.jdText, rules.agency)) return "agency";
  // A company's own board or careers site only lists open roles, however old; age matters for aggregators.
  const fromCompany = Boolean(job.company.atsType) || (CAREER_SITE_TYPES as readonly string[]).includes(job.source);
  if (!fromCompany && job.postedAt && now.getTime() - job.postedAt.getTime() > rules.maxAgeDays * 86_400_000) return "stale";
  if (!locationLooksOk(job)) return "location";
  return null;
}
