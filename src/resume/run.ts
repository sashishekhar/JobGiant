import type { Prisma } from "@/generated/prisma/client";
import { loadFilters } from "@/lib/config";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/log";
import { getMasterResume, getProfile } from "@/lib/settings";
import { ClaudeQuotaError } from "@/llm/claude";
import { companySlug } from "@/sources/text";
import { renderAndUpload, renderOnePage } from "./render";
import { MAX_COMPACT_LEVEL, toRenderCv } from "./rendercv";
import { proposeTailoring } from "./tailor";
import { keywordCoverage, validateProposal } from "./validate";

/**
 * Tailors resumes: for one job on request, or nightly for shortlisted jobs that
 * don't have one yet. Each job: Claude proposal → line-by-line validation →
 * one-page render → upload → Resume row with the full before/after diff.
 */

const log = logger("tailor");

export interface TailorStats {
  tailored: number;
  failed: number;
  reverted: number; // lines where the proposal was replaced by the original
  stoppedByQuota: boolean;
}

/** Plain text of a rendered resume document, for keyword coverage. */
const docText = (doc: object) => JSON.stringify(doc);

export async function runTailor(opts: { jobId?: number; limit?: number } = {}): Promise<TailorStats> {
  const f = loadFilters();
  const [profile, master] = await Promise.all([getProfile(), getMasterResume()]);

  const jobs = opts.jobId
    ? await prisma.job.findMany({ where: { id: opts.jobId }, include: { company: { select: { name: true } } } })
    : await prisma.job.findMany({
        where: { status: "shortlisted", closedAt: null, resumes: { none: {} } },
        orderBy: { score: "desc" },
        take: opts.limit ?? f.tailoring.per_night,
        include: { company: { select: { name: true } } },
      });

  const stats: TailorStats = { tailored: 0, failed: 0, reverted: 0, stoppedByQuota: false };
  if (!jobs.length) return stats;

  // Coverage compares what each resume actually shows, so fit the base resume to a page once.
  const baseBuild = (level: number) => toRenderCv(profile, master, { compact: level });
  const baseText = docText(baseBuild((await renderOnePage(baseBuild, MAX_COMPACT_LEVEL)).level));

  for (const job of jobs) {
    try {
      const proposal = await proposeTailoring(
        master,
        { title: job.title, company: job.company.name, description: job.jdText },
        { model: f.tailoring.model, effort: f.tailoring.effort },
      );
      const { resume, diff } = validateProposal(master, proposal);
      const reverted = [...diff.experience, ...diff.projects].flatMap((x) => x.bullets).filter((b) => b.reverted).length + (diff.summary.reverted ? 1 : 0);

      const build = (level: number) => toRenderCv(profile, resume, { compact: level });
      const key = `resumes/jobs/${job.id}-${companySlug(job.company.name).slice(0, 40)}.pdf`;
      const out = await renderAndUpload(build, MAX_COMPACT_LEVEL, key);

      await prisma.$transaction([
        prisma.resume.create({
          data: {
            jobId: job.id,
            pdfKey: out.key,
            renderYaml: out.yaml,
            coverageBefore: keywordCoverage(baseText, job.jdText),
            coverageAfter: keywordCoverage(docText(build(out.level)), job.jdText),
            diff: { ...diff, pages: out.pages, compaction: out.level } as unknown as Prisma.InputJsonValue,
          },
        }),
        ...(job.status === "shortlisted" ? [prisma.job.update({ where: { id: job.id }, data: { status: "tailored" } })] : []),
      ]);
      stats.tailored++;
      stats.reverted += reverted;
      log.info(`${job.company.name} — ${job.title}: ${out.pages} page, ${reverted} line(s) reverted`);
    } catch (err) {
      if (err instanceof ClaudeQuotaError) {
        stats.stoppedByQuota = true;
        log.warn("Claude usage limit reached; remaining jobs are tailored on a later run");
        break;
      }
      stats.failed++;
      log.error(`job ${job.id}: ${(err as Error).message.slice(0, 300)}`);
    }
  }
  log.info(`tailored ${stats.tailored}, failed ${stats.failed}, lines reverted ${stats.reverted}`);
  return stats;
}
