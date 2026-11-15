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
  // How often payroll runs ("paid semi-monthly", "bi-weekly") isn't the period the amount is for.
  const t = text
    .replace(/\s+/g, " ")
    .replace(/\b(paid\s+)?(semi-?monthly|bi-?weekly|fortnightly|twice a month)\b/gi, " ")
    .replace(/\bpaid\s+(monthly|weekly)\b/gi, " ");
  if (/\bunpaid\b/i.test(t)) return { min: 0, max: 0, currency: "INR", period: "month" };

  const NUM = String.raw`(\d[\d,]*(?:\.\d+)?)\s*(k|l|lakhs?|lacs?|lpa|cr|crores?|m|mn)?\b`;
  const range = new RegExp(`${NUM}\\s*(?:-|–|—|to|and)\\s*(?:[^\\d\\s]{0,4}\\s*)?${NUM}`, "i").exec(t);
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
  // Amounts no one earns per month / per hour are annual figures with a misleading word nearby.
  if (currency && currency !== "INR") {
    if (period === "month" && max >= 50_000) period = "year";
    if (period === "hour" && max >= 2_000) period = "year";
  }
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
  annualInr?: number; // middle of the range, annual, INR (before CTC → base)
  monthlyInr?: number; // middle of the range, monthly, INR
}

const isRange = (m: Money) => m.min !== undefined && m.max !== undefined && m.min !== m.max;

/** A range counts at its middle: "₹15-25 LPA" usually means 15-18 unless you're exceptional. */
export function toInr(money: Money, rates: InrRates): Normalized {
  const rate = rates[money.currency ?? "INR"];
  const mid = isRange(money) ? (money.min! + money.max!) / 2 : (money.max ?? money.min);
  if (!rate || mid === undefined) return {};
  const inr = mid * rate;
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
  officeBaseLpa: number; // hybrid / onsite in India, onsite abroad
  remoteBaseLpa: number; // remote from India
  contractorMarkup: number; // contract roles need this much more (no PF/benefits, you handle tax)
  ctcToBaseRatio: number;
  internMinStipendInrMonth: number;
  maxRangeSpread: number; // a range whose top is more than this × its bottom says nothing
}

/** The base-pay floor in ₹ LPA: lower for remote roles, higher for contract work. */
export function baseFloorLpa(floors: SalaryFloors, opts: { remote: boolean; engagement: string | null }): number {
  return (opts.remote ? floors.remoteBaseLpa : floors.officeBaseLpa) * (opts.engagement === "contractor" ? floors.contractorMarkup : 1);
}

/** "₹11,000 – 1,05,000/month" or "₹0 – 25 LPA": too wide to tell what the job pays. */
export function tooWide(money: Money, maxSpread: number): boolean {
  return money.min !== undefined && money.max !== undefined && money.max > 0 && money.max > money.min * maxSpread;
}

export interface SalaryVerdict {
  status: SalaryStatus;
  baseInrAnnual?: number;
  stipendInrMonth?: number;
  passesIfRemote?: boolean; // failed the office floor but would pass the remote one
  evidence: string;
}

const lpa = (n: number) => `₹${+n.toFixed(1)} LPA`;

function rangeText(m: Money): string {
  const fmt = (n: number) => n.toLocaleString(m.currency === "INR" ? "en-IN" : "en-US");
  return `${m.currency ?? ""} ${fmt(m.min!)}–${fmt(m.max!)}${m.period ? `/${m.period}` : ""}`.trim();
}

/**
 * Pass / fail against the floor when pay is known; otherwise fall back to the
 * company's pay tier. "Hard floor" means unknown never becomes a pass by itself.
 * `remote` picks the floor: remote roles may pay a bit less than office ones.
 */
export function judgeSalary(
  money: Money | undefined,
  opts: { engagement: string | null; payTier: string | null; floors: SalaryFloors; rates: InrRates; remote: boolean },
): SalaryVerdict {
  const { engagement, payTier, floors } = opts;
  const internship = engagement === "internship";
  const listed = money && (money.max || money.min || money.max === 0) ? money : undefined;
  const wide = listed !== undefined && tooWide(listed, floors.maxRangeSpread);

  if (listed && !wide) return judgeListed(listed, opts);
  if (listed && wide) {
    // Too wide to say what it pays, but if even the top is below the floor it's still a no.
    const top = judgeListed({ ...listed, min: listed.max }, opts);
    if (top.status === "fail") return { ...top, evidence: `${top.evidence} at the top of ${rangeText(listed)}` };
  }

  const why = wide ? `pay range too wide to judge (${rangeText(listed!)})` : "no salary listed";
  if (payTier === "T1") return { status: "likely_pass", evidence: `${why}; T1 company` };
  if (payTier === "T2" && !internship) return { status: "likely_pass", evidence: `${why}; T2 company` };
  return { status: "unknown", evidence: why };
}

function judgeListed(
  money: Money,
  opts: { engagement: string | null; floors: SalaryFloors; rates: InrRates; remote: boolean },
): SalaryVerdict {
  const { engagement, floors, rates, remote } = opts;
  const n = toInr(money, rates);
  const notes = isRange(money) ? ["middle of the range"] : [];
  if (engagement === "internship") {
    const stipend = n.monthlyInr ?? 0;
    const ok = stipend >= floors.internMinStipendInrMonth;
    return {
      status: ok ? "confirmed_pass" : "fail",
      stipendInrMonth: stipend,
      evidence: `stipend ≈ ₹${Math.round(stipend).toLocaleString("en-IN")}/month${notes.length ? ` (${notes.join(", ")})` : ""}`,
    };
  }
  // Indian CTC includes variable pay; postings in INR without "base" are usually CTC.
  const isCtc = money.ctc ?? money.currency === "INR";
  if (isCtc) notes.push("from CTC");
  const base = (n.annualInr ?? 0) * (isCtc ? floors.ctcToBaseRatio : 1);
  const floor = baseFloorLpa(floors, { remote, engagement });
  const ok = base >= floor * 100_000;
  const passesIfRemote = !ok && !remote && base >= baseFloorLpa(floors, { remote: true, engagement }) * 100_000;
  return {
    status: ok ? "confirmed_pass" : "fail",
    baseInrAnnual: base,
    ...(passesIfRemote ? { passesIfRemote } : {}),
    evidence:
      `base ≈ ${lpa(base / 100_000)}${notes.length ? ` (${notes.join(", ")})` : ""}` +
      (ok ? "" : `; ${remote ? "remote" : "office"}${engagement === "contractor" ? " contract" : ""} roles need ${lpa(floor)}`),
  };
}
