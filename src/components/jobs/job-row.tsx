import { Icon } from "@/components/ui/icons";
import type { Prisma } from "@/generated/prisma/client";
import { ago, payHeadline, salaryText, SKIP_REASON } from "./format";
import { JobBadges } from "./job-badges";

export type JobRowData = Prisma.JobGetPayload<{ include: { company: { select: { name: true; payTier: true } } } }>;

/** One job in the Jobs list: compact, the whole card opens the posting. */
export function JobRow({ job }: { job: JobRowData }) {
  const pay = payHeadline(job) ?? salaryText(job);
  const why = job.eligibility && job.eligibility !== "ok" ? (SKIP_REASON[job.eligibility] ?? job.eligibility) : null;
  // Passed every rule but pay: say why it isn't on the shortlist.
  const payNote = job.status === "new" && job.eligibility === "ok" && (job.salaryStatus === "unknown" || job.salaryStatus === "unlikely") ? job.salaryEvidence : null;
  const when = ago(job.postedAt ?? job.firstSeen);

  return (
    <li>
      <a
        href={job.url}
        target="_blank"
        className="block rounded-3xl border border-line bg-surface p-4 shadow-card transition hover:-translate-y-0.5 hover:border-line-strong"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="line-clamp-2 leading-snug font-bold">{job.title}</div>
            <div className="mt-0.5 flex items-center gap-1.5 text-sm text-ink-2">
              <Icon name="building" className="size-3.5 text-ink-3" />
              <span className="truncate">{job.company.name}</span>
            </div>
          </div>
          {job.fitScore !== null && (
            <div className="flex shrink-0 flex-col items-center rounded-2xl bg-surface-2 px-2.5 py-1 ring-1 ring-line">
              <span className={`text-lg leading-tight font-extrabold tabular-nums ${job.fitScore >= 7 ? "text-green-ink" : "text-ink-2"}`}>{job.fitScore}</span>
              <span className="text-[10px] font-semibold text-ink-3">fit</span>
            </div>
          )}
        </div>

        <div className="mt-3">
          <JobBadges job={job} showStatus />
        </div>

        {(why || payNote) && (
          <div className="mt-2 flex items-center gap-1.5 text-xs font-medium text-amber-ink">
            <Icon name="filter" className="size-3.5" />
            {why ?? payNote}
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-3">
          <span className="inline-flex min-w-0 items-center gap-1">
            <Icon name="pin" className="size-3.5" />
            <span className="max-w-[16rem] truncate">{job.locationRaw ?? "location not listed"}</span>
          </span>
          {pay && (
            <span className="inline-flex items-center gap-1 font-semibold text-green-ink">
              <Icon name="wallet" className="size-3.5" />
              {pay}
            </span>
          )}
          {when && (
            <span className="inline-flex items-center gap-1">
              <Icon name="clock" className="size-3.5" />
              {when}
            </span>
          )}
          <span className="font-medium">via {job.source}</span>
        </div>
      </a>
    </li>
  );
}
