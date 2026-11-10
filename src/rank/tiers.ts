import type { Companies } from "@/lib/config";
import { prisma } from "@/lib/db";
import { companySlug } from "@/sources/text";

/**
 * Pay tiers for well-known companies that reach us through job sites (LinkedIn,
 * Indeed, Naukri) rather than the seed list: without one, "Microsoft" counts as
 * an unknown company, so its office roles are dropped and unlisted pay stays
 * "unknown". The names live under pay_tiers in config/companies.yaml.
 */

type PayTier = "T1" | "T2" | "T3";

const IGNORED_WORDS = new Set(["the", "and", "india", "llp"]);

/** "Microsoft India (R&D) Pvt Ltd", "Amazon.com", "D. E. Shaw & Co." → "microsoft", "amazon", "deshaw". */
export function tierKey(name: string): string {
  const head = name.split(/[|(]/)[0]!.replace(/\.(com|in|io)\b/gi, "");
  return companySlug(head)
    .split("-")
    .filter((w) => w && !IGNORED_WORDS.has(w))
    .join("");
}

export function tierLookup(tiers: Companies["pay_tiers"]): (name: string) => PayTier | undefined {
  const byKey = new Map<string, PayTier>();
  // Later lists win, so a name listed twice ends up in the lower tier.
  for (const tier of ["T1", "T2", "T3"] as const) for (const name of tiers[tier]) byKey.set(tierKey(name), tier);
  return (name) => byKey.get(tierKey(name));
}

/**
 * Sets the listed tier on every matching company that isn't a seed (seeds take
 * their tier from the seed list). Returns company id → new tier; with `dryRun`
 * nothing is written.
 */
export async function syncPayTiers(tiers: Companies["pay_tiers"], opts: { dryRun?: boolean } = {}): Promise<Map<number, PayTier>> {
  const lookup = tierLookup(tiers);
  const companies = await prisma.company.findMany({ where: { source: { not: "seed" } }, select: { id: true, name: true, payTier: true } });
  const changes = new Map<number, PayTier>();
  for (const c of companies) {
    const tier = lookup(c.name);
    if (tier && tier !== c.payTier) changes.set(c.id, tier);
  }
  if (!opts.dryRun) {
    for (const tier of ["T1", "T2", "T3"] as const) {
      const ids = [...changes].filter(([, t]) => t === tier).map(([id]) => id);
      if (ids.length) await prisma.company.updateMany({ where: { id: { in: ids } }, data: { payTier: tier } });
    }
  }
  return changes;
}
