import { loadCompanies, loadFilters, loadSources } from "@/lib/config";
import { currentMonth, prisma } from "@/lib/db";
import { logger } from "@/lib/log";
import { fetchBoard } from "@/sources/ats";
import { BOARDS } from "@/sources/boards";
import { fetchCareerSite } from "@/sources/careers";
import { monthlyUsageUsd } from "@/sources/boards/apify";
import { mapLimit } from "@/sources/http";
import type { AtsType, RawJob } from "@/sources/types";
import { closeCopiesOfClosedPostings, closeMissing, closeStaleListings, ingestJobs, syncSeedCompanies } from "./ingest";
import { buildRules, prefilter, type DropReason, type PrefilterRules } from "./prefilter";

const log = logger("fetch");

export interface SourceStats {
  source: string;
  fetched: number;
  kept: number;
  created: number;
  updated: number;
  closed: number;
  dropped: Partial<Record<DropReason, number>>;
  error?: string;
}

function applyPrefilter(jobs: RawJob[], rules: PrefilterRules, stats: SourceStats): RawJob[] {
  const kept: RawJob[] = [];
  for (const job of jobs) {
    const reason = prefilter(job, rules);
    if (reason) stats.dropped[reason] = (stats.dropped[reason] ?? 0) + 1;
    else kept.push(job);
  }
  stats.fetched += jobs.length;
  stats.kept += kept.length;
  return kept;
}

function emptyStats(source: string): SourceStats {
  return { source, fetched: 0, kept: 0, created: 0, updated: 0, closed: 0, dropped: {} };
}

/**
 * Pulls every source, filters cheaply, stores what's left. One failing source
 * never stops the others; failures are reported in the returned stats.
 */
export async function runFetch(): Promise<SourceStats[]> {
  const runStart = new Date();
  const filters = loadFilters();
  const companies = loadCompanies();
  const rules = buildRules(filters, companies);
  await syncSeedCompanies(companies.companies);

  // Per-company ATS boards: seeds plus anything discovered later (radar), minus blocked companies.
  const boards = await prisma.company.findMany({
    where: { atsType: { in: ["greenhouse", "lever", "ashby"] }, atsToken: { not: null }, blocked: false },
    select: { name: true, atsType: true, atsToken: true },
  });

  const atsStats = new Map<string, SourceStats>();
  await mapLimit(boards, 6, async (board) => {
    const type = board.atsType as AtsType;
    const stats = atsStats.get(type) ?? emptyStats(type);
    atsStats.set(type, stats);
    try {
      const kept = applyPrefilter(await fetchBoard(type, board.atsToken!, board.name), rules, stats);
      const res = await ingestJobs(kept, runStart);
      stats.created += res.created;
      stats.updated += res.updated;
      stats.closed += await closeMissing(type, board.name, runStart);
    } catch (err) {
      stats.error = [stats.error, `${board.name}: ${(err as Error).message}`].filter(Boolean).join("; ");
    }
  });

  // Big companies' own careers sites. Only a complete read closes postings that disappeared.
  const titleOk = (title: string) => rules.include.some((r) => r.test(title)) && !rules.exclude.some((r) => r.test(title));
  const careerStats = new Map<string, SourceStats>();
  for (const site of loadSources().careers) {
    const stats = careerStats.get(site.type) ?? emptyStats(site.type);
    careerStats.set(site.type, stats);
    try {
      const result = await fetchCareerSite(site, titleOk);
      const kept = applyPrefilter(result.jobs, rules, stats);
      const res = await ingestJobs(kept, runStart);
      stats.created += res.created;
      stats.updated += res.updated;
      if (result.complete) stats.closed += await closeMissing(site.type, site.company, runStart);
      else stats.error = [stats.error, `${site.company}: some postings couldn't be read; nothing closed`].filter(Boolean).join("; ");
    } catch (err) {
      stats.error = [stats.error, `${site.company}: ${(err as Error).message}`].filter(Boolean).join("; ");
    }
  }

  const boardStats: SourceStats[] = [];
  for (const board of BOARDS) {
    const stats = emptyStats(board.name);
    try {
      const kept = applyPrefilter(await board.fetch(), rules, stats);
      const res = await ingestJobs(kept, runStart);
      stats.created = res.created;
      stats.updated = res.updated;
    } catch (err) {
      stats.error = (err as Error).message;
    }
    boardStats.push(stats);
  }
  const staleClosed = await closeStaleListings(runStart);
  const copiesClosed = await closeCopiesOfClosedPostings(runStart);
  await recordApifyUsage();

  const all = [...atsStats.values(), ...careerStats.values(), ...boardStats];
  for (const s of all) {
    const dropped = Object.entries(s.dropped).map(([k, v]) => `${k} ${v}`).join(", ") || "none";
    log.info(
      `${s.source.padEnd(10)} fetched ${s.fetched}, kept ${s.kept} (new ${s.created}, updated ${s.updated}, closed ${s.closed}); dropped: ${dropped}`,
    );
    if (s.error) log.warn(`${s.source}: ${s.error}`);
  }
  if (staleClosed) log.info(`closed ${staleClosed} job-site listings unseen for 3 weeks`);
  if (copiesClosed) log.info(`closed ${copiesClosed} job-site copies of postings the company took off its board`);
  log.info(`done in ${((Date.now() - runStart.getTime()) / 1000).toFixed(0)}s`);
  return all;
}

/** Keeps this month's Apify spend in the Budget table (shown in the app and digest). */
async function recordApifyUsage(): Promise<void> {
  if (!process.env.APIFY_TOKEN) return;
  try {
    const month = currentMonth();
    const apifyUsd = await monthlyUsageUsd();
    await prisma.budget.upsert({ where: { month }, create: { month, apifyUsd }, update: { apifyUsd } });
  } catch (err) {
    log.warn(`could not record Apify usage: ${(err as Error).message}`);
  }
}
