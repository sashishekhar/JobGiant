import crypto from "node:crypto";
import { CAREER_SITE_TYPES, type CompanySeed } from "@/lib/config";
import { prisma } from "@/lib/db";
import { mapLimit } from "@/sources/http";
import { comparePostings } from "@/sources/match";
import { companySlug } from "@/sources/text";
import type { RawJob } from "@/sources/types";
import { detectEngagement } from "./engagement";

/** Same description text → same hash, so reposts across sources can be spotted later. */
export function jdHash(text: string): string {
  return crypto.createHash("sha256").update(text.toLowerCase().replace(/\s+/g, " ").trim()).digest("hex").slice(0, 32);
}

/** Make sure every seed company exists with its ATS board and pay tier. */
export async function syncSeedCompanies(seeds: CompanySeed[]): Promise<void> {
  await mapLimit(seeds, 8, async (seed) => {
    const slug = companySlug(seed.name);
    const data = {
      name: seed.name,
      domain: seed.domain ?? undefined,
      atsType: seed.ats?.type,
      atsToken: seed.ats?.token,
      careersUrl: seed.ats?.url,
      payTier: seed.pay_tier,
    };
    await prisma.company.upsert({ where: { slug }, create: { slug, source: "seed", ...data }, update: data });
  });
}

// Cache the in-flight promise (not just the id) so parallel jobs from the same
// new company share one upsert instead of racing on the unique slug.
const companyIds = new Map<string, Promise<number>>();

function companyIdFor(job: RawJob): Promise<number> {
  const slug = companySlug(job.company.name) || "unknown";
  let id = companyIds.get(slug);
  if (!id) {
    id = prisma.company
      .upsert({
        where: { slug },
        create: {
          slug,
          name: job.company.name,
          source: "job_source",
          atsType: job.company.atsType,
          atsToken: job.company.atsToken,
        },
        update: {},
        select: { id: true },
      })
      .then((c) => c.id);
    id.catch(() => companyIds.delete(slug)); // let a later job retry after a failure
    companyIds.set(slug, id);
  }
  return id;
}

export interface IngestResult {
  created: number;
  updated: number;
}

/** Upserts jobs by (source, sourceJobId). Re-seen jobs get fresh data and are re-opened if they had closed. */
export async function ingestJobs(jobs: RawJob[], seenAt: Date): Promise<IngestResult> {
  let created = 0;
  let updated = 0;
  await mapLimit(jobs, 8, async (job) => {
    const companyId = await companyIdFor(job);
    const fields = {
      title: job.title,
      url: job.url,
      applyUrl: job.applyUrl,
      locationRaw: job.locationRaw || null,
      workplaceType: job.workplaceType,
      locationRestrictions: job.locationRestrictions ?? [],
      tags: job.tags ?? [],
      salaryMin: job.salary?.min,
      salaryMax: job.salary?.max,
      currency: job.salary?.currency,
      salaryPeriod: job.salary?.period,
      salaryRaw: job.salary?.raw,
      jdText: job.jdText,
      jdHash: jdHash(job.jdText),
      postedAt: job.postedAt,
      engagement: detectEngagement(job),
      yoeMin: job.yoe?.min,
      yoeMax: job.yoe?.max,
    };
    const where = { source_sourceJobId: { source: job.source, sourceJobId: job.sourceJobId } };
    const existing = await prisma.job.findUnique({ where, select: { id: true, status: true } });
    if (existing) {
      await prisma.job.update({
        where,
        data: {
          ...fields,
          lastSeen: seenAt,
          closedAt: null,
          ...(existing.status === "closed" ? { status: "new" } : {}),
        },
      });
      updated++;
    } else {
      await prisma.job.create({ data: { ...fields, companyId, source: job.source, sourceJobId: job.sourceJobId, firstSeen: seenAt, lastSeen: seenAt } });
      created++;
    }
  });
  return { created, updated };
}

/**
 * A company's ATS board lists all its open jobs, so anything from that board we
 * didn't see in this run has been taken down. Jobs you applied to keep their status.
 */
export async function closeMissing(source: string, companyName: string, runStart: Date): Promise<number> {
  const company = await prisma.company.findUnique({ where: { slug: companySlug(companyName) }, select: { id: true } });
  if (!company) return 0;
  const { count } = await prisma.job.updateMany({
    where: { companyId: company.id, source, lastSeen: { lt: runStart }, closedAt: null, status: { notIn: ["applied"] } },
    data: { closedAt: runStart, status: "closed" },
  });
  return count;
}

// The company's own listings (ATS boards and careers sites): postings close when they leave the listing.
export const COMPANY_BOARDS = ["greenhouse", "lever", "ashby", ...CAREER_SITE_TYPES];
export const STALE_AFTER_DAYS = 21;

/**
 * Job sites (LinkedIn, Indeed, Naukri, remote boards ...) are only searched for
 * recent postings, so we stop seeing a job a few days after it's posted and never
 * learn when it closes. One unseen for 3 weeks is treated as closed; seeing it
 * again re-opens it. Company listings close sooner (closeMissing) while they can
 * be read; this also catches ones that stopped answering (a board gone 404, a
 * careers site refusing us), whose postings would otherwise stay open forever.
 */
export async function closeStaleListings(now: Date): Promise<number> {
  const { count } = await prisma.job.updateMany({
    where: {
      lastSeen: { lt: new Date(now.getTime() - STALE_AFTER_DAYS * 86_400_000) },
      closedAt: null,
      status: { notIn: ["applied"] },
    },
    data: { closedAt: now, status: "closed" },
  });
  return count;
}

/**
 * A job-site copy of a posting the company has taken off its own board closes
 * right away. Only when the board's version was seen (same title, description
 * and place) and every such version is now closed.
 */
export async function closeCopiesOfClosedPostings(now: Date): Promise<number> {
  const copies = await prisma.job.findMany({
    where: {
      source: { notIn: COMPANY_BOARDS },
      closedAt: null,
      status: { notIn: ["applied"] },
      company: { jobs: { some: { source: { in: COMPANY_BOARDS } } } }, // we read this company's own listing
    },
    select: { id: true, companyId: true, title: true, jdText: true, locationRaw: true },
  });
  if (!copies.length) return 0;
  const originals = await prisma.job.findMany({
    where: { companyId: { in: [...new Set(copies.map((c) => c.companyId))] }, source: { in: COMPANY_BOARDS } },
    select: { companyId: true, title: true, jdText: true, locationRaw: true, closedAt: true },
  });
  const gone = copies.filter((copy) => {
    const same = originals.filter((o) => o.companyId === copy.companyId && comparePostings(copy, o).same);
    return same.length > 0 && same.every((o) => o.closedAt);
  });
  if (!gone.length) return 0;
  const { count } = await prisma.job.updateMany({
    where: { id: { in: gone.map((j) => j.id) } },
    data: { closedAt: now, status: "closed" },
  });
  return count;
}
