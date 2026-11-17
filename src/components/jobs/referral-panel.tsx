import Link from "next/link";
import { setReferredByAction } from "@/app/(app)/actions";
import { buttonClass } from "@/components/ui/button";
import { Countdown } from "@/components/ui/countdown";
import { inputClass } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { IST_DAY } from "./format";

export interface ReferralInfo {
  id: number;
  referredBy: string | null;
  referralHoldUntil: Date | null;
  ask: { status: string; person: { name: string; role: string | null } } | null;
}

const ASK_STATUS: Record<string, string> = {
  drafted: "draft waiting for you to send",
  sent: "sent, no answer yet",
  replied: "answered",
  opted_out: "said no",
  bounced: "bounced",
  skipped: "discarded",
};

/** "Referred by …" or "Got a referral?" — a small inline form to record the referrer. */
export function ReferrerForm({ job }: { job: Pick<ReferralInfo, "id" | "referredBy"> }) {
  return (
    // Keyed on the saved value: after a save the form remounts closed, showing the result.
    <details key={job.referredBy ?? ""} className="group">
      <summary className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-ink-3 hover:text-ink">
        <Icon name="users" className="size-3.5" />
        {job.referredBy ? "Change referrer" : "Got a referral?"}
        <Icon name="chevronDown" className="size-3.5 transition group-open:rotate-180" />
      </summary>
      <form action={setReferredByAction} className="mt-2 flex gap-2">
        <input type="hidden" name="jobId" value={job.id} />
        <input name="referredBy" defaultValue={job.referredBy ?? ""} placeholder="Referrer's name (empty to clear)" className={inputClass} />
        <button className={buttonClass("secondary", "md")}>Save</button>
      </form>
    </details>
  );
}

/**
 * The tinted strip at the top of a job card when a referral is in play:
 * who referred you, or the ask in flight and a live countdown to when applying resumes.
 */
export function ReferralPanel({ job }: { job: ReferralInfo }) {
  const waiting = !job.referredBy && job.referralHoldUntil && job.referralHoldUntil.getTime() > Date.now();
  if (!job.referredBy && !job.ask && !waiting) return null;

  if (job.referredBy) {
    return (
      <div className="flex items-center gap-2 rounded-2xl border border-green-line bg-green-soft px-3 py-2.5 text-sm text-green-ink">
        <Icon name="checkCircle" className="size-4" />
        <span>
          Referred by <b>{job.referredBy}</b>. Application forms will say so.
        </span>
      </div>
    );
  }

  return (
    <div className="space-y-2.5 rounded-2xl border border-violet-line bg-violet-soft p-3 text-violet-ink">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-sm font-bold">
          <Icon name="users" className="size-4" />
          Referral first
        </span>
        <span className="rounded-lg bg-surface/70 px-2 py-0.5 text-[10px] font-bold tracking-widest uppercase">Big company</span>
      </div>
      {waiting && (
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-xl border border-violet-line bg-surface/80 px-3 py-2 text-sm">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <Icon name="clock" className="size-4" />
            Applying in
          </span>
          <span className="rounded-lg bg-violet-soft px-2 py-0.5 whitespace-nowrap">
            <Countdown to={job.referralHoldUntil!.toISOString()} />
          </span>
        </div>
      )}
      <p className="text-[13px] leading-relaxed opacity-90">
        {job.ask ? (
          <>
            Asked{" "}
            <Link href="/outreach" className="font-semibold underline underline-offset-2">
              {job.ask.person.name}
              {job.ask.person.role ? ` (${job.ask.person.role})` : ""}
            </Link>
            : {ASK_STATUS[job.ask.status] ?? job.ask.status}.{" "}
          </>
        ) : (
          "Looking for an engineer to ask. "
        )}
        {waiting && <>Not submitted before {IST_DAY.format(job.referralHoldUntil!)} so the referral can go in first; “Submit now” on the apply kit skips the wait.</>}
      </p>
    </div>
  );
}
