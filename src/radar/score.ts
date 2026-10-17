import { FETCHABLE, type AtsKind } from "./detect";

/** How promising a company is to approach: recent money, a sweet-spot stage, a board we can fetch, reachable from India. 0-100. */
export function radarScore(c: { lastRoundDate: Date | null; fundingStage: string | null; lastRoundUsdM: number | null; atsType: string | null; indiaPresence: boolean | null; remotePolicy: string | null; discoveredVia: string | null }): number {
  const days = c.lastRoundDate ? (Date.now() - c.lastRoundDate.getTime()) / 86_400_000 : Infinity;
  let s = days <= 90 ? 30 : days <= 180 ? 15 : 0;
  s += { pre_seed: 8, seed: 15, series_a: 15, series_b: 20, series_c_plus: 15 }[c.fundingStage ?? ""] ?? 0;
  s += Math.min(15, Math.log10((c.lastRoundUsdM ?? 0) + 1) * 10);
  s += c.atsType && FETCHABLE.includes(c.atsType as AtsKind) ? 20 : c.atsType ? 8 : 0;
  s += c.indiaPresence ? 10 : 0;
  s += c.remotePolicy === "remote_open" ? 10 : 0;
  s += c.discoveredVia === "yc" ? 5 : 0;
  return Math.round(s);
}
