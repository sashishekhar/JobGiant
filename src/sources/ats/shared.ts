import type { RawSalary, WorkplaceType } from "../types";

/** Best guess from free-text location when the source has no explicit field. */
export function inferWorkplace(location: string): WorkplaceType | undefined {
  if (/\bhybrid\b/i.test(location)) return "hybrid";
  if (/\bremote\b/i.test(location)) return "remote";
  return undefined;
}

/** "remote" | "Remote" | "hybrid" | "on-site" | "OnSite" | "onsite" | "unspecified" → WorkplaceType */
export function normalizeWorkplace(value: string | null | undefined): WorkplaceType | undefined {
  const v = (value ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (v === "remote") return "remote";
  if (v === "hybrid") return "hybrid";
  if (v === "onsite" || v === "inoffice" || v === "office") return "onsite";
  return undefined;
}

/** Interval strings like "per-year-salary", "1 YEAR", "annual", "monthly", "hourly" → period. */
export function normalizePeriod(value: string | null | undefined): RawSalary["period"] {
  const v = (value ?? "").toLowerCase();
  if (/year|annual/.test(v)) return "year";
  if (/month/.test(v)) return "month";
  if (/hour/.test(v)) return "hour";
  return undefined;
}
