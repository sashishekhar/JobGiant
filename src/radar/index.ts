import type { Prisma } from "@/generated/prisma/client";
import { loadCompanies, loadFilters, loadSources } from "@/lib/config";
import { buildRules } from "@/pipeline/prefilter";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/log";
import { ClaudeQuotaError } from "@/llm/claude";
import { mapLimit } from "@/sources/http";
import { companySlug } from "@/sources/text";
import { detectBoard, domainOf, FETCHABLE } from "./detect";
import { radarScore } from "./score";
import { extractDeals, extractHnCompanies, findWebsites, fundingNews, hnHiringPosts, ycHiring, type Deal } from "./sources";

/**
 * The Startup Radar, run before the nightly fetch: find companies (funding news,
 * YC, Hacker News), find their job boards, score them. Companies whose board is
 * on Greenhouse / Lever / Ashby are fetched by the same night's job fetch.
 */

const log = logger("radar");

export interface RadarStats {
  newsRead: number;
  deals: number;
  yc: number;
  hn: number;
  checked: number;
  boardsFound: number;
  stoppedByQuota: boolean;
}

interface CompanyInput {
  name: string;
  website?: string | null;
  via: "funding" | "yc" | "hn";
  description?: string | null;
  hqCountry?: string | null;
  teamSize?: number | null;
  indiaPresence?: boolean;
  remotePolicy?: string;
  hiringEmail?: string | null;
  funding?: { stage: Deal["round"]; amountM: number | null; date: Date | null; investors: string[] };
  notes?: Record<string, unknown>;
}

const STAGE: Record<string, string> = { pre_seed: "pre_seed", seed: "seed", series_a: "series_a", series_b: "series_b", series_c_plus: "series_c_plus" };

// Same service-company blocklist the job fetch uses.
let blockedName: RegExp | null | undefined;
const isBlocked = (name: string) => {
  if (blockedName === undefined) blockedName = buildRules(loadFilters(), loadCompanies()).blockedCompany;
  return Boolean(blockedName?.test(name));
};

/** Insert or enrich a company without overwriting what you (or the seed list) already set. */
async function upsertCompany(c: CompanyInput): Promise<void> {
  const slug = companySlug(c.name);
  if (!slug) return;
  const website = c.website?.startsWith("http") ? c.website : c.website ? `https://${c.website}` : null;
  const domain = website ? domainOf(website) : null;
  const existing = (domain && (await prisma.company.findUnique({ where: { domain } }))) || (await prisma.company.findUnique({ where: { slug } }));
  const domainFree = domain && !(await prisma.company.findFirst({ where: { domain, NOT: existing ? { id: existing.id } : undefined } }));

  const newer = c.funding?.date && (!existing?.lastRoundDate || c.funding.date > existing.lastRoundDate);
  const funding = c.funding && (newer || !existing?.fundingStage)
    ? {
        fundingStage: STAGE[c.funding.stage] ?? existing?.fundingStage ?? null,
        lastRoundUsdM: c.funding.amountM ?? existing?.lastRoundUsdM ?? null,
        lastRoundDate: c.funding.date ?? existing?.lastRoundDate ?? null,
        investors: c.funding.investors.join(", ") || existing?.investors || null,
      }
    : {};
  // Well-funded companies usually pay well; never downgrade a tier you set.
  const wellFunded = c.funding && (["series_b", "series_c_plus"].includes(c.funding.stage) || (c.funding.amountM ?? 0) >= 20);
  const payTier = existing?.payTier === "T1" || existing?.payTier === "T2" ? existing.payTier : wellFunded ? "T2" : existing?.payTier ?? null;

  const data = {
    ...funding,
    payTier,
    website: existing?.website ?? website,
    ...(domainFree && !existing?.domain ? { domain } : {}),
    description: existing?.description ?? c.description ?? null,
    hqCountry: existing?.hqCountry ?? c.hqCountry ?? null,
    teamSize: c.teamSize ?? existing?.teamSize ?? null,
    indiaPresence: existing?.indiaPresence || c.indiaPresence || null,
    remotePolicy: existing?.remotePolicy ?? c.remotePolicy ?? null,
    hiringEmail: existing?.hiringEmail ?? c.hiringEmail ?? null,
    discoveredVia: existing?.discoveredVia ?? c.via,
    blocked: existing?.blocked || isBlocked(c.name),
    radarNotes: { ...((existing?.radarNotes as object) ?? {}), ...(c.notes ?? {}) } as Prisma.InputJsonValue,
  };
  if (existing) await prisma.company.update({ where: { id: existing.id }, data });
  else await prisma.company.create({ data: { slug, name: c.name, source: "radar", ...data } });
}

async function processed(ids: string[]): Promise<Set<string>> {
  const rows = await prisma.radarItem.findMany({ where: { id: { in: ids } }, select: { id: true } });
  return new Set(rows.map((r) => r.id));
}

async function markProcessed(items: { id: string; source: string; title: string }[]): Promise<void> {
  if (items.length) await prisma.radarItem.createMany({ data: items.map((i) => ({ ...i, title: i.title.slice(0, 300) })), skipDuplicates: true });
}

export async function runRadar(): Promise<RadarStats> {
  const started = Date.now();
  const cfg = loadSources().radar;
  const stats: RadarStats = { newsRead: 0, deals: 0, yc: 0, hn: 0, checked: 0, boardsFound: 0, stoppedByQuota: false };

  try {
    // 1. Funding news
    const news = await fundingNews();
    const seen = await processed(news.map((n) => n.id));
    const fresh = news.filter((n) => !seen.has(n.id));
    stats.newsRead = fresh.length;
    if (fresh.length) {
      const deals = await extractDeals(fresh);
      for (const d of deals) {
        const date = d.date ? new Date(d.date) : new Date();
        await upsertCompany({
          name: d.company,
          website: d.website,
          via: "funding",
          description: d.description,
          hqCountry: d.hq_country,
          indiaPresence: /india/i.test(d.hq_country ?? ""),
          funding: { stage: d.round, amountM: d.amount_usd_m, date: Number.isNaN(date.getTime()) ? null : date, investors: d.investors },
          notes: { sector: d.sector },
        });
      }
      stats.deals = deals.length;
      await markProcessed(fresh.map((n) => ({ id: n.id, source: n.source, title: n.title })));
    }

    // 2. YC companies hiring in India or fully remote
    if (cfg.yc) {
      const yc = await ycHiring();
      const ycSeen = await processed(yc.map((c) => `yc:${c.slug}`));
      const ycNew = yc.filter((c) => !ycSeen.has(`yc:${c.slug}`));
      for (const c of ycNew) {
        const regions = c.regions ?? [];
        await upsertCompany({
          name: c.name,
          website: c.website,
          via: "yc",
          description: c.one_liner,
          teamSize: c.team_size,
          indiaPresence: regions.some((r) => /india|south asia/i.test(r)),
          remotePolicy: regions.some((r) => /fully remote/i.test(r)) ? "remote" : undefined,
          notes: { yc_batch: c.batch, locations: c.all_locations },
        });
      }
      stats.yc = ycNew.length;
      await markProcessed(ycNew.map((c) => ({ id: `yc:${c.slug}`, source: "yc", title: c.name })));
    }

    // 3. Hacker News "Who is hiring?" posts open to India
    if (cfg.hn) {
      const posts = await hnHiringPosts();
      const hnSeen = await processed(posts.map((p) => p.id));
      const hnNew = posts.filter((p) => !hnSeen.has(p.id));
      if (hnNew.length) {
        const companies = await extractHnCompanies(hnNew);
        for (const c of companies.filter((x) => x.hiring_engineers && x.open_to_india === "yes")) {
          await upsertCompany({
            name: c.company,
            website: c.website,
            via: "hn",
            remotePolicy: "remote_open",
            hiringEmail: c.email,
            notes: { hn_post: c.post_id, roles: c.roles, apply_url: c.apply_url },
          });
          stats.hn++;
        }
        await markProcessed(hnNew.map((p) => ({ id: p.id, source: "hn", title: p.text.slice(0, 120) })));
      }
    }
  } catch (err) {
    if (!(err instanceof ClaudeQuotaError)) throw err;
    stats.stoppedByQuota = true;
    log.warn("Claude usage limit reached; the rest is picked up on a later night");
  }

  // 4. Enrich: websites, then job boards (recheck every 30 days)
  const toCheck = await prisma.company.findMany({
    where: {
      discoveredVia: { not: null },
      blocked: false,
      OR: [{ radarCheckedAt: null }, { radarCheckedAt: { lt: new Date(Date.now() - 30 * 86_400_000) } }],
    },
    orderBy: [{ lastRoundDate: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
    take: cfg.enrich_per_night,
  });
  const noSite = toCheck.filter((c) => !c.website);
  if (noSite.length && !stats.stoppedByQuota) {
    try {
      const sites = await findWebsites(noSite.map((c) => ({ name: c.name, context: [c.description, c.fundingStage, c.hqCountry].filter(Boolean).join(", ") })));
      for (const c of noSite) {
        const site = sites.get(c.name);
        if (!site) continue;
        const domain = domainOf(site);
        const taken = domain && (await prisma.company.findFirst({ where: { domain, NOT: { id: c.id } } }));
        await prisma.company.update({ where: { id: c.id }, data: { website: site, ...(domain && !taken ? { domain } : {}) } });
        c.website = site;
      }
    } catch (err) {
      if (!(err instanceof ClaudeQuotaError)) throw err;
      stats.stoppedByQuota = true;
    }
  }
  await mapLimit(toCheck, 4, async (c) => {
    if (!c.website) {
      // Not checked yet; leave radarCheckedAt empty so it's tried again once a website turns up.
      return;
    }
    const found = await detectBoard(c.name, c.website).catch(() => null);
    const keepSeed = c.source === "seed" && c.atsType; // the seed list's board wins
    await prisma.company.update({
      where: { id: c.id },
      data: {
        radarCheckedAt: new Date(),
        ...(found && !keepSeed ? { atsType: found.type, atsToken: found.token, careersUrl: found.careersUrl ?? c.careersUrl } : {}),
      },
    });
    stats.checked++;
    if (found && FETCHABLE.includes(found.type)) stats.boardsFound++;
  });

  // 5. Score everything the radar knows
  const radarCompanies = await prisma.company.findMany({ where: { discoveredVia: { not: null } } });
  await mapLimit(radarCompanies, 8, (c) => prisma.company.update({ where: { id: c.id }, data: { radarScore: radarScore(c) } }));

  log.info(
    `news ${stats.newsRead} → deals ${stats.deals}; YC ${stats.yc}; HN ${stats.hn}; checked ${stats.checked} websites → ${stats.boardsFound} fetchable boards (${((Date.now() - started) / 1000).toFixed(0)}s)`,
  );
  return stats;
}
