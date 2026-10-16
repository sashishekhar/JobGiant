import { getJson } from "../http";
import { htmlToText, parseDate, unique } from "../text";
import type { RawJob, RawSalary } from "../types";
import { inferWorkplace, normalizePeriod, normalizeWorkplace } from "./shared";

// Public job posting API: https://developers.ashbyhq.com/docs/public-job-posting-api

interface AshbyJob {
  id: string;
  title: string;
  location?: string;
  secondaryLocations?: { location?: string }[];
  isRemote?: boolean | null;
  workplaceType?: string | null; // Remote | Hybrid | OnSite
  employmentType?: string; // FullTime | Intern | ...
  publishedAt?: string;
  isListed?: boolean;
  jobUrl: string;
  applyUrl?: string;
  descriptionPlain?: string;
  descriptionHtml?: string;
  compensation?: {
    compensationTierSummary?: string | null;
    summaryComponents?: {
      compensationType?: string; // Salary | EquityPercentage | Bonus ...
      interval?: string; // "1 YEAR"
      currencyCode?: string;
      minValue?: number | null;
      maxValue?: number | null;
    }[];
  };
}

export function boardUrl(token: string): string {
  return `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(token)}?includeCompensation=true`;
}

function salaryOf(job: AshbyJob): RawSalary | undefined {
  const base = job.compensation?.summaryComponents?.find((c) => c.compensationType === "Salary");
  const raw = job.compensation?.compensationTierSummary ?? undefined;
  if (!base && !raw) return undefined;
  return {
    min: base?.minValue ?? undefined,
    max: base?.maxValue ?? undefined,
    currency: base?.currencyCode,
    period: normalizePeriod(base?.interval),
    raw,
  };
}

export function parseAshby(data: { jobs: AshbyJob[] }, token: string, companyName: string): RawJob[] {
  return data.jobs
    .filter((j) => j.isListed !== false)
    .map((j) => {
      const locationRaw = unique([j.location, ...(j.secondaryLocations ?? []).map((l) => l.location)]).join("; ");
      return {
        source: "ashby",
        sourceJobId: j.id,
        company: { name: companyName, atsType: "ashby", atsToken: token },
        title: j.title.trim(),
        url: j.jobUrl,
        applyUrl: j.applyUrl,
        locationRaw,
        workplaceType: normalizeWorkplace(j.workplaceType) ?? (j.isRemote ? "remote" : inferWorkplace(locationRaw)),
        salary: salaryOf(j),
        jdText: j.descriptionPlain?.trim() || htmlToText(j.descriptionHtml ?? ""),
        postedAt: parseDate(j.publishedAt),
        tags: unique([j.employmentType]),
      };
    });
}

export async function fetchAshby(token: string, companyName: string): Promise<RawJob[]> {
  return parseAshby(await getJson(boardUrl(token)), token, companyName);
}
