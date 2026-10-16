import { getJson } from "@/sources/http";

/** INR per one unit of each currency, e.g. { USD: 95.0, EUR: 106.8, INR: 1 }. */
export type InrRates = Record<string, number>;

// Used if the rates API is down; roughly right is good enough for a salary floor.
const FALLBACK: InrRates = { INR: 1, USD: 95, EUR: 107, GBP: 126, CAD: 67, AUD: 66, SGD: 74, AED: 26 };

/** Live ECB reference rates (free, no key) via frankfurter.dev. */
export async function loadInrRates(): Promise<InrRates> {
  try {
    const data = await getJson<{ rates: Record<string, number> }>("https://api.frankfurter.dev/v1/latest?base=INR", { retries: 1 });
    const rates: InrRates = { ...FALLBACK, INR: 1 };
    for (const [code, perInr] of Object.entries(data.rates)) if (perInr > 0) rates[code] = 1 / perInr;
    return rates;
  } catch {
    return FALLBACK;
  }
}
