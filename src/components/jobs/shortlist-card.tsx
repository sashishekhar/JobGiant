import Link from "next/link";
import { dismissJobAction, markAppliedAction, tailorJobAction } from "@/app/(app)/actions";
import { JobWorkerButton } from "@/app/(app)/forms";
import { Badge, Chip, Pill } from "@/components/ui/badge";
import { buttonClass } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icons";
import { StatStrip, type StripItem } from "@/components/ui/stat";
import type { Prisma } from "@/generated/prisma/client";
import { ago, payHeadline, salaryText, techChips } from "./format";
import { JobBadges } from "./job-badges";
import { ReferralPanel, ReferrerForm } from "./referral-panel";

/** What the shortlist query must include for a card. */
export const SHORTLIST_INCLUDE = {
  company: { select: { name: true, payTier: true } },
  resumes: { select: { id: true }, orderBy: { createdAt: "desc" }, take: 1 },
  applications: { select: { status: true }, orderBy: { updatedAt: "desc" }, take: 1 },
  outreach: {
    where: { purpose: "referral", kind: "initial" },
    select: { status: true, person: { select: { name: true, role: true } } },
    orderBy: { createdAt: "desc" },
    take: 1,
  },
} satisfies Prisma.JobInclude;

export type ShortlistJob = Prisma.JobGetPayload<{ include: typeof SHORTLIST_INCLUDE }>;

interface ReviewLite {
  why_you?: string;
  red_flags?: string[];
}

const PAID_OK = new Set(["confirmed_pass", "likely_pass"]);

/** A shortlisted job: why it fits, key figures, and everything you can do with it. */
export function ShortlistCard({ job }: { job: ShortlistJob }) {
  const review = (job.review ?? {}) as ReviewLite;
  // The pill is for a figure ("₹20 LPA", "$120k–150k"); a sentence of benefits text would crowd out the title.
  const raw = salaryText(job);
  const pay = payHeadline(job) ?? (raw && raw.length <= 24 ? raw : null);
  const kit = job.applications[0];
  const chips = techChips(job.title, job.jdText);
  const flags = review.red_flags ?? [];

  const strip: StripItem[] = [];
  if (job.fitScore !== null) strip.push({ icon: "star", value: `${job.fitScore}/10`, label: "fit", tone: job.fitScore >= 7 ? "amber" : undefined });
  strip.push({ icon: "clock", value: ago(job.postedAt ?? job.firstSeen) ?? "–", label: "posted" });
  if (job.score !== null) strip.push({ icon: "shield", value: `${Math.round(job.score)}/100`, label: "score", tone: job.score >= 70 ? "green" : undefined });

  return (
    <Card as="li" className="space-y-4">
      <ReferralPanel job={{ id: job.id, referredBy: job.referredBy, referralHoldUntil: job.referralHoldUntil, ask: job.outreach[0] ?? null }} />

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <a href={job.url} target="_blank" className="line-clamp-2 text-lg leading-snug font-bold tracking-tight hover:underline">
            {job.title}
          </a>
          <div className="mt-1 flex items-center gap-1.5 text-sm text-ink-2">
            <Icon name="building" className="size-4 text-ink-3" />
            <span className="truncate">{job.company.name}</span>
          </div>
        </div>
        {pay && <Pill tone={PAID_OK.has(job.salaryStatus ?? "") ? "blue" : "slate"}>{pay}</Pill>}
      </div>

      <div className="space-y-2">
        <JobBadges job={job} />
        <div className="flex flex-wrap gap-1.5">
          {PAID_OK.has(job.salaryStatus ?? "") ? (
            <Badge tone="green" icon="wallet">
              {job.salaryEvidence ?? "Pay above your floor"}
            </Badge>
          ) : (
            <Badge tone="amber" icon="wallet">
              {job.salaryEvidence ?? "Pay not listed"} · never sent automatically
            </Badge>
          )}
        </div>
      </div>

      {(review.why_you || job.locationRaw) && (
        <p className="text-[15px] leading-relaxed text-ink-2">
          {job.locationRaw && <span className="font-medium text-ink">{job.locationRaw}. </span>}
          {review.why_you}
        </p>
      )}

      <StatStrip items={strip} />

      {chips.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {chips.map((c) => (
            <Chip key={c}>{c}</Chip>
          ))}
        </div>
      )}

      {flags.length > 0 && (
        <div className="flex items-start gap-2 text-[13px] text-amber-ink">
          <Icon name="alert" className="mt-0.5 size-4" />
          <span>{flags.join(" · ")}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
        {job.resumes.length ? (
          <Link href={`/jobs/${job.id}/resume`} className={buttonClass("secondary", "md")}>
            <Icon name="file" />
            Resume
          </Link>
        ) : (
          <JobWorkerButton action={tailorJobAction} jobId={job.id} label="Tailor resume" pendingLabel="Starting…" icon="sparkles" />
        )}
        {kit && (
          <Link
            href={`/jobs/${job.id}/apply`}
            className={buttonClass("secondary", "md", kit.status === "needs_review" ? "border-amber-line bg-amber-soft text-amber-ink hover:bg-amber-soft" : undefined)}
          >
            <Icon name={kit.status === "needs_review" ? "alert" : "checkCircle"} />
            {kit.status === "needs_review" ? "Answer questions" : "Apply kit"}
          </Link>
        )}
        <form action={markAppliedAction}>
          <input type="hidden" name="jobId" value={job.id} />
          <button className={buttonClass("ghost", "md")}>
            <Icon name="check" />I applied
          </button>
        </form>
        <a href={job.applyUrl ?? job.url} target="_blank" className={buttonClass("accent", "lg", "w-full")}>
          <Icon name="external" />
          Apply (external)
        </a>
      </div>

      <div className="flex items-center justify-between gap-3">
        <ReferrerForm job={job} />
        <form action={dismissJobAction}>
          <input type="hidden" name="jobId" value={job.id} />
          <button className="inline-flex items-center gap-1 text-xs font-semibold text-ink-3 hover:text-red-ink">
            <Icon name="eyeOff" className="size-3.5" />
            Not interested
          </button>
        </form>
      </div>
    </Card>
  );
}
