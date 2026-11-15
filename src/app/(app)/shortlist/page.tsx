import Link from "next/link";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { dismissJobAction, markAppliedAction, setReferredByAction, tailorJobAction } from "../actions";

export const dynamic = "force-dynamic";

type JobWithCompany = Prisma.JobGetPayload<{
  include: {
    company: { select: { name: true; payTier: true } };
    resumes: { select: { id: true }; take: 1 };
    applications: { select: { status: true }; take: 1 };
    outreach: { select: { status: true; person: { select: { name: true; role: true } } }; take: 1 };
  };
}>;
interface ReviewLite {
  why_you?: string;
  red_flags?: string[];
  missing_must_haves?: string[];
}

const DATE = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const ASK_STATUS: Record<string, string> = { drafted: "draft waiting for you to send", sent: "sent, no answer yet", replied: "answered", opted_out: "said no", bounced: "bounced", skipped: "discarded" };

/** Referral status for one job: who referred you, or the ask in flight and how long applying waits. */
function Referral({ job }: { job: JobWithCompany }) {
  const ask = job.outreach[0];
  const waiting = !job.referredBy && job.referralHoldUntil && job.referralHoldUntil.getTime() > Date.now();
  return (
    <div className="mt-2 space-y-1 text-xs">
      {job.referredBy ? (
        <div className="text-emerald-300">Referred by {job.referredBy}: application forms will say so.</div>
      ) : (
        <>
          {ask && (
            <div className="text-slate-400">
              Referral asked:{" "}
              <Link href="/outreach" className="underline">
                {ask.person.name}
                {ask.person.role ? ` (${ask.person.role})` : ""}
              </Link>{" "}
              · {ASK_STATUS[ask.status] ?? ask.status}
            </div>
          )}
          {waiting && <div className="text-amber-300/80">Not submitted before {DATE.format(job.referralHoldUntil!)}, so a referral can go in first. Apply now skips the wait.</div>}
        </>
      )}
      <details>
        <summary className="cursor-pointer text-slate-500">{job.referredBy ? "Change referrer" : "Got a referral?"}</summary>
        <form action={setReferredByAction} className="mt-1 flex gap-2">
          <input type="hidden" name="jobId" value={job.id} />
          <input
            name="referredBy"
            defaultValue={job.referredBy ?? ""}
            placeholder="Referrer's name (empty to clear)"
            className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-200"
          />
          <button className="rounded border border-slate-700 px-2 py-1 text-slate-300 hover:bg-slate-800">Save</button>
        </form>
      </details>
    </div>
  );
}

const TIER_LABEL: Record<string, string> = { A: "Remote", B: "Hybrid", C: "Onsite", D: "Abroad + visa" };

function Badge({ children, tone = "slate" }: { children: React.ReactNode; tone?: "slate" | "green" | "violet" | "amber" | "blue" }) {
  const tones = {
    slate: "bg-slate-800 text-slate-300",
    green: "bg-emerald-950 text-emerald-300",
    violet: "bg-violet-950 text-violet-300",
    amber: "bg-amber-950 text-amber-300",
    blue: "bg-blue-950 text-blue-300",
  };
  return <span className={`rounded px-1.5 py-0.5 text-[10px] ${tones[tone]}`}>{children}</span>;
}

function JobCard({ job }: { job: JobWithCompany }) {
  const review = (job.review ?? {}) as ReviewLite;
  return (
    <li className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <a href={job.url} target="_blank" className="font-medium leading-snug hover:underline">
            {job.title}
          </a>
          <div className="mt-0.5 text-sm text-slate-300">{job.company.name}</div>
        </div>
        {job.fitScore !== null && (
          <div className="shrink-0 text-center">
            <div className="text-xl font-semibold text-emerald-400">{job.fitScore}</div>
            <div className="text-[10px] text-slate-500">fit /10</div>
          </div>
        )}
      </div>

      <div className="mt-2 flex flex-wrap gap-1.5">
        {job.locationTier && <Badge tone="blue">{TIER_LABEL[job.locationTier] ?? job.locationTier}</Badge>}
        {job.engagement === "internship" && <Badge tone="violet">Internship</Badge>}
        {job.engagement === "contractor" && <Badge tone="amber">Contract</Badge>}
        {job.company.payTier && job.company.payTier !== "T3" && <Badge>{job.company.payTier}</Badge>}
        <Badge tone={job.salaryStatus === "confirmed_pass" ? "green" : "slate"}>{job.salaryEvidence ?? "salary unknown"}</Badge>
        {job.status !== "new" && job.salaryStatus !== "confirmed_pass" && job.salaryStatus !== "likely_pass" && (
          <Badge tone="amber">Pay unconfirmed: never sent automatically</Badge>
        )}
      </div>

      <div className="mt-1 text-xs text-slate-500">{job.locationRaw}</div>
      {review.why_you && <p className="mt-2 text-sm text-slate-200">{review.why_you}</p>}
      {(review.red_flags?.length ?? 0) > 0 && <p className="mt-1 text-xs text-amber-300/80">⚠ {review.red_flags!.join(" · ")}</p>}
      <Referral job={job} />

      <div className="mt-3 flex gap-2">
        <a href={job.applyUrl ?? job.url} target="_blank" className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium active:bg-blue-700">
          Open
        </a>
        {job.resumes.length ? (
          <Link href={`/jobs/${job.id}/resume`} className="rounded-lg border border-emerald-800 px-3 py-1.5 text-sm text-emerald-300 hover:bg-emerald-950">
            Resume
          </Link>
        ) : (
          <form action={tailorJobAction}>
            <input type="hidden" name="jobId" value={job.id} />
            <button className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm hover:bg-slate-800">Tailor</button>
          </form>
        )}
        {job.applications[0] && (
          <Link
            href={`/jobs/${job.id}/apply`}
            className={`rounded-lg border px-3 py-1.5 text-sm ${
              job.applications[0].status === "needs_review" ? "border-amber-700 text-amber-300" : "border-slate-700 hover:bg-slate-800"
            }`}
          >
            {job.applications[0].status === "needs_review" ? "Answer questions" : "Apply kit"}
          </Link>
        )}
        <form action={markAppliedAction}>
          <input type="hidden" name="jobId" value={job.id} />
          <button className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm hover:bg-slate-800">I applied</button>
        </form>
        <form action={dismissJobAction} className="ml-auto">
          <input type="hidden" name="jobId" value={job.id} />
          <button className="rounded-lg px-3 py-1.5 text-sm text-slate-500 hover:text-slate-200">Not interested</button>
        </form>
      </div>
    </li>
  );
}

export default async function ShortlistPage() {
  const include = {
    company: { select: { name: true, payTier: true } },
    resumes: { select: { id: true }, orderBy: { createdAt: "desc" }, take: 1 },
    applications: { select: { status: true }, orderBy: { updatedAt: "desc" }, take: 1 },
    outreach: {
      where: { purpose: "referral", kind: "initial" },
      select: { status: true, person: { select: { name: true, role: true } } },
      orderBy: { createdAt: "desc" },
      take: 1,
    },
  } as const;
  const [shortlist, unknownSalary, awaiting, lastRanked] = await Promise.all([
    prisma.job.findMany({ where: { status: { in: ["shortlisted", "tailored", "manual"] }, closedAt: null }, orderBy: { score: "desc" }, include }),
    prisma.job.findMany({
      where: { status: "new", closedAt: null, eligibility: "ok", salaryStatus: "unknown", fitScore: { gte: 7 } },
      orderBy: { score: "desc" },
      take: 20,
      include,
    }),
    prisma.job.count({ where: { status: "new", closedAt: null, eligibility: { in: ["ok", "location_unclear"] }, fitScore: null } }),
    prisma.job.aggregate({ _max: { rankedAt: true } }),
  ]);
  const when = lastRanked._max.rankedAt
    ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(lastRanked._max.rankedAt)
    : "never";

  return (
    <main className="space-y-6">
      <div className="flex items-baseline justify-between">
        <h1 className="text-lg font-semibold">Shortlist</h1>
        <span className="text-xs text-slate-500">ranked {when}</span>
      </div>

      {shortlist.length ? (
        <ul className="space-y-3">{shortlist.map((j) => <JobCard key={j.id} job={j} />)}</ul>
      ) : (
        <p className="rounded-xl border border-slate-800 p-4 text-sm text-slate-400">
          Nothing passes every rule yet. New jobs are fetched and reviewed every night.
        </p>
      )}

      {unknownSalary.length > 0 && (
        <section className="space-y-3">
          <div>
            <h2 className="font-medium">Worth a look — salary unknown</h2>
            <p className="text-xs text-slate-500">Good fit, but the posting doesn&apos;t state pay, so they&apos;re never applied to automatically.</p>
          </div>
          <ul className="space-y-3">{unknownSalary.map((j) => <JobCard key={j.id} job={j} />)}</ul>
        </section>
      )}

      <p className="text-xs text-slate-500">
        {awaiting} eligible jobs are waiting for a review (25 per night, best first). Everything else is under{" "}
        <Link href="/jobs" className="underline">
          Jobs
        </Link>
        .
      </p>
    </main>
  );
}
