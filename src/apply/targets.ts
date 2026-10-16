import type { AtsTarget } from "./types";

/**
 * Works out which ATS form a job can be applied through: directly for jobs
 * fetched from a company board, or from the apply link of jobs found on
 * LinkedIn / Naukri / job boards that point at Greenhouse, Lever or Ashby.
 */

const PATTERNS: [AtsTarget["type"], RegExp][] = [
  ["greenhouse", /(?:job-boards|boards)(?:\.eu)?\.greenhouse\.io\/(?:embed\/job_app\?for=)?([\w-]+)\/jobs\/(\d+)/i],
  ["greenhouse", /greenhouse\.io\/embed\/job_app\?(?:.*&)?for=([\w-]+)&(?:.*&)?token=(\d+)/i],
  ["lever", /jobs\.lever\.co\/([\w.-]+)\/([0-9a-f-]{36})/i],
  ["ashby", /jobs\.ashbyhq\.com\/([^/?#]+)\/([0-9a-f-]{36})/i],
];

export function targetFromUrl(url: string | null | undefined): AtsTarget | null {
  if (!url) return null;
  for (const [type, re] of PATTERNS) {
    const m = re.exec(url);
    if (m) return { type, board: decodeURIComponent(m[1]!), postingId: m[2]! };
  }
  return null;
}

export function targetForJob(job: {
  source: string;
  sourceJobId: string;
  url: string;
  applyUrl: string | null;
  company: { atsType: string | null; atsToken: string | null };
}): AtsTarget | null {
  if (["greenhouse", "lever", "ashby"].includes(job.source) && job.company.atsToken) {
    return { type: job.source as AtsTarget["type"], board: job.company.atsToken, postingId: job.sourceJobId };
  }
  return targetFromUrl(job.applyUrl) ?? targetFromUrl(job.url);
}

/** The page a person (or the browser) applies on. */
export function formUrl(t: AtsTarget): string {
  switch (t.type) {
    case "greenhouse":
      return `https://job-boards.greenhouse.io/${t.board}/jobs/${t.postingId}`;
    case "lever":
      return `https://jobs.lever.co/${t.board}/${t.postingId}/apply`;
    case "ashby":
      return `https://jobs.ashbyhq.com/${t.board}/${t.postingId}/application`;
  }
}
