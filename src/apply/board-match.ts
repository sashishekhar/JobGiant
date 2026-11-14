import { prisma } from "@/lib/db";
import { logger } from "@/lib/log";
import { ATS_TYPES, fetchBoard, probeCompany } from "@/sources/ats";
import { comparePostings, type PostingText } from "@/sources/match";
import type { AtsType, RawJob } from "@/sources/types";
import type { AtsTarget } from "./types";

/**
 * Jobs found on LinkedIn, Indeed, Wellfound ... usually link to the job site,
 * not to a form we can fill. When the company has a public Greenhouse, Lever or
 * Ashby board, look for the same posting there and apply on the company's form.
 *
 * "The same posting" is decided in sources/match.ts (title, description and
 * place must all agree): a board guessed from the company's name can belong to
 * another company with the same name.
 *
 * A guessed board is saved on the company only once a posting on it matched, so
 * the nightly fetch reads that board from then on. Companies with no board are
 * looked up again after BOARD_RECHECK_DAYS.
 */

const log = logger("apply");
const BOARD_RECHECK_DAYS = 30;

/**
 * The board posting that is this job, or null. When the role is posted in
 * several places and none is the job's own city, nothing is picked: which
 * office to apply to is your call.
 */
export function pickPosting(job: PostingText, postings: RawJob[]): RawJob | null {
  const matches = postings.map((p) => ({ p, ...comparePostings(job, p) })).filter((m) => m.same);
  if (!matches.length) return null;
  const best = Math.max(...matches.map((m) => m.place));
  const top = matches.filter((m) => m.place === best).sort((x, y) => y.jd - x.jd);
  if (best === 1 && top.length > 1) return null;
  return top[0]!.p;
}

// ---------- finding the board ----------

interface JobForBoard {
  id: number;
  title: string;
  jdText: string;
  locationRaw: string | null;
  company: { id: number; name: string; atsType: string | null; atsToken: string | null; radarCheckedAt: Date | null };
}

/** The company's own application form for this job, when it has one we can fill. */
export async function findOnCompanyBoard(job: JobForBoard, opts: { dryRun?: boolean } = {}): Promise<AtsTarget | null> {
  const c = job.company;
  const known = c.atsToken && ATS_TYPES.includes(c.atsType as AtsType);
  // A company hiring through another system (Workable, its own site) has no board to find.
  if (!known && c.atsType) return null;
  if (!known && c.radarCheckedAt && c.radarCheckedAt.getTime() > Date.now() - BOARD_RECHECK_DAYS * 86_400_000) return null;

  const name = c.name.replace(/\(.*?\)/g, " ").trim(); // "Agentrail (EF S26)" → "Agentrail"
  const boards: { type: AtsType; token: string }[] = known
    ? [{ type: c.atsType as AtsType, token: c.atsToken! }]
    : (await probeCompany(name)).map((h) => ({ type: h.type, token: h.token }));

  for (const b of boards) {
    const postings = await fetchBoard(b.type, b.token, c.name).catch(() => [] as RawJob[]);
    const match = pickPosting(job, postings);
    if (!match) continue;
    if (!known && !opts.dryRun) {
      await prisma.company.update({ where: { id: c.id }, data: { atsType: b.type, atsToken: b.token, radarCheckedAt: new Date() } });
      log.info(`${c.name}: found its ${b.type} board (${b.token}) through job ${job.id}; the nightly fetch reads it from now on`);
    }
    return { type: b.type, board: b.token, postingId: match.sourceJobId };
  }
  if (!known && !opts.dryRun) await prisma.company.update({ where: { id: c.id }, data: { radarCheckedAt: new Date() } });
  return null;
}
