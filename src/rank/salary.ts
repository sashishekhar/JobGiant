import type { InrRates } from "./fx";

/**
 * Salary normalization. Everything ends up as either an annual BASE in INR
 * (full-time) or a monthly stipend in INR (internships), plus a status against
 * the floors in filters.yaml.
 */

// unlikely = pay not listed and Claude estimates it well below the floor (shown, never shortlisted)
export type SalaryStatus = "confirmed_pass" | "likely_pass" | "unknown" | "unlikely" | "fail";
export type Period = "year" | "month" | "hour";

export interface Money {
  min?: number;
  max?: number;
  currency?: string; // ISO code; undefined = not stated
  period?: Period;
  ctc?: boolean; // Indian "CTC" (includes variable pay / ESOPs), not base
}

// ---------- reading salary text ----------

const CURRENCY_SIGNS: [RegExp, string][] = [
  [/₹|\brs\.?|\binr\b|\blpa\b|\blakhs?\b|\blacs?\b|\bcrores?\b/i, "INR"],
  [/€|\beur\b/i, "EUR"],
  [/£|\bgbp\b/i, "GBP"],
  [/\bcad\b|ca\$/i, "CAD"],
  [/\baud\b|a\$/i, "AUD"],
  [/\bsgd\b|s\$/i, "SGD"],
  [/\$|\busd\b/i, "USD"],
];

function numberAt(raw: string, suffix: string | undefined): number {
  let n = parseFloat(raw.replace(/,/g, ""));
  const s = (suffix ?? "").toLowerCase();
  if (/^k$/.test(s)) n *= 1_000;
  else if (/^(l|lakh|lakhs|lac|lacs|lpa)$/.test(s)) n *= 100_000;
  else if (/^(cr|crore|crores)$/.test(s)) n *= 10_000_000;
  else if (/^(m|mn)$/.test(s)) n *= 1_000_000;
  return n;
}

/**
 * Pulls a salary range out of free text: "₹10-15 LPA", "INR 12,00,000 - 18,00,000",
 * "₹ 25,000 /month", "$120k – $150k", "€60,000 per year", "$50/hr", "12 LPA CTC".
 * Returns undefined when nothing salary-like is found.
 */
export function parseSalaryText(text: string | null | undefined): Money | undefined {
  if (!text) return undefined;
  const t = text.replace(/\s+/g, " ");
  if (/\bunpaid\b/i.test(t)) return { min: 0, max: 0, currency: "INR", period: "month" };

  const NUM = String.raw`(\d[\d,]*(?:\.\d+)?)\s*(k|l|lakhs?|lacs?|lpa|cr|crores?|m|mn)?\b`;
  const range = new RegExp(`${NUM}\\s*(?:-|–|—|to)\\s*(?:[^\\d\\s]{0,4}\\s*)?${NUM}`, "i").exec(t);
  const single = range ? null : new RegExp(NUM, "i").exec(t);
  if (!range && !single) return undefined;

  let min: number;
  let max: number;
  if (range) {
    // "10-15 LPA": the unit after the second number applies to both
    const unit = range[2] ?? range[4];
    min = numberAt(range[1]!, unit);
    max = numberAt(range[3]!, range[4] ?? unit);
  } else {
    min = max = numberAt(single![1]!, single![2]);
  }
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= 0) return undefined;
  if (min > max) [min, max] = [max, min];

  const currency = CURRENCY_SIGNS.find(([re]) => re.test(t))?.[1];
  let period: Period | undefined;
  if (/\/\s*(month|mo)\b|per month|monthly|\bp\.?m\.?\b|a month/i.test(t)) period = "month";
  else if (/\/\s*(hour|hr)\b|per hour|hourly|an hour/i.test(t)) period = "hour";
  else if (/\/\s*(year|yr|annum)\b|per (year|annum)|annual|yearly|\blpa\b|p\.?a\.?\b|\bctc\b/i.test(t)) period = "year";

  // Need at least a currency or a period to trust a bare number as pay
  if (!currency && !period) return undefined;
  return { min, max, currency, period, ctc: /\bctc\b/i.test(t) };
}

// Sources that only carry Indian jobs: a salary without a stated currency is INR.
const INDIA_SOURCES = new Set(["naukri", "internshala", "hirist", "instahyre", "cutshort", "linkedin", "indeed"]);
// LinkedIn (via Apify) prints "$" in front of rupee amounts, so its "$" can't be trusted.
const UNRELIABLE_SYMBOL_SOURCES = new Set(["linkedin"]);

/**
 * Fill in what a source left out: currency for India-only sources, period from
 * magnitude (Indian monthly pay is < ₹1L, annual is ≥ ₹1L).
 */
export function inferMissing(money: Money, source: string): Money {
  const m = { ...money };
  const indian = INDIA_SOURCES.has(source);
  if (indian && (!m.currency || UNRELIABLE_SYMBOL_SOURCES.has(source))) m.currency = "INR";
  if (!m.period && m.currency === "INR" && m.max) m.period = m.max < 100_000 ? "month" : "year";
  if (!m.period && m.max) m.period = m.max < 1_000 ? "hour" : "year";
  return m;
}

export interface Normalized {
  annualInr?: number; // upper end of the range, annual, INR (before CTC → base)
  monthlyInr?: number; // upper end, monthly, INR
}

export function toInr(money: Money, rates: InrRates): Normalized {
  const rate = rates[money.currency ?? "INR"];
  const top = money.max ?? money.min;
  if (!rate || top === undefined) return {};
  const inr = top * rate;
  switch (money.period) {
    case "month":
      return { monthlyInr: inr, annualInr: inr * 12 };
    case "hour":
      return { monthlyInr: inr * 160, annualInr: inr * 2000 };
    default:
      return { annualInr: inr, monthlyInr: inr / 12 };
  }
}

// ---------- the floor check ----------

export interface SalaryFloors {
  minBaseInrLpa: number;
  contractorMinInrLpa: number;
  ctcToBaseRatio: number;
  internMinStipendInrMonth: number;
}

export interface SalaryVerdict {
  status: SalaryStatus;
  baseInrAnnual?: number;
  stipendInrMonth?: number;
  evidence: string;
}

/**
 * Pass / fail against the floor when pay is known; otherwise fall back to the
 * company's pay tier. "Hard floor" means unknown never becomes a pass by itself.
 */
export function judgeSalary(
  money: Money | undefined,
  opts: { engagement: string | null; payTier: string | null; floors: SalaryFloors; rates: InrRates },
): SalaryVerdict {
  const { engagement, payTier, floors, rates } = opts;
  const internship = engagement === "internship";

  if (money && (money.max || money.min || money.max === 0)) {
    const n = toInr(money, rates);
    if (internship) {
      const stipend = n.monthlyInr ?? 0;
      const ok = stipend >= floors.internMinStipendInrMonth;
      return { status: ok ? "confirmed_pass" : "fail", stipendInrMonth: stipend, evidence: `stipend ≈ ₹${Math.round(stipend).toLocaleString("en-IN")}/month` };
    }
    // Indian CTC includes variable pay; postings in INR without "base" are usually CTC.
    const isCtc = money.ctc ?? money.currency === "INR";
    const base = (n.annualInr ?? 0) * (isCtc ? floors.ctcToBaseRatio : 1);
    const floor = (engagement === "contractor" ? floors.contractorMinInrLpa : floors.minBaseInrLpa) * 100_000;
    return {
      status: base >= floor ? "confirmed_pass" : "fail",
      baseInrAnnual: base,
      evidence: `base ≈ ₹${(base / 100_000).toFixed(1)} LPA${isCtc ? " (from CTC)" : ""}`,
    };
  }

  if (payTier === "T1") return { status: "likely_pass", evidence: "no salary listed; T1 company" };
  if (payTier === "T2" && !internship) return { status: "likely_pass", evidence: "no salary listed; T2 company" };
  return { status: "unknown", evidence: "no salary listed" };
}
