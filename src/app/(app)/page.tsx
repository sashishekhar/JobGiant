import Link from "next/link";
import { LIVE_KIT, ON_YOUR_LIST } from "@/apply/kits";
import { IST_DATETIME } from "@/components/jobs/format";
import { EmailStats, Funnel } from "@/components/home/funnel";
import { WorkerRuns } from "@/components/home/worker-runs";
import { buttonClass, Card, CardTitle, Icon, Notice, StatTile, ToggleButton } from "@/components/ui";
import { prisma } from "@/lib/db";
import { listWorkerRuns, WORKER_COMMANDS, type WorkerRun } from "@/lib/github";
import { getAutomation, getProfile } from "@/lib/settings";
import { weekStats } from "@/notify/weekly";
import { setAutomationAction } from "./actions";
import { RunWorkerForm } from "./forms";

export const dynamic = "force-dynamic";

function greeting(): string {
  const hour = Number(new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", hourCycle: "h23" }).format(new Date()));
  return hour < 5 ? "Working late" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

export default async function HomePage() {
  const [shortlisted, jobs, applications, baseResume, week, automation, kitsWaiting, drafts, profile] = await Promise.all([
    prisma.job.count({ where: { status: { in: ON_YOUR_LIST }, closedAt: null } }),
    prisma.job.count({ where: { closedAt: null } }),
    prisma.application.count({ where: { status: "submitted" } }),
    prisma.resume.findFirst({ where: { jobId: null }, orderBy: { createdAt: "desc" } }),
    weekStats(),
    getAutomation(),
    prisma.application.count({ where: { status: { in: ["needs_review", "blocked", "failed"] }, ...LIVE_KIT } }),
    prisma.outreach.count({ where: { status: "drafted" } }),
    getProfile().catch(() => null),
  ]);

  let runs: WorkerRun[] = [];
  let runsError = "";
  try {
    runs = await listWorkerRuns();
  } catch (err) {
    runsError = (err as Error).message;
  }

  const gaps = profile
    ? [!profile.education.graduation && "graduation date", profile.location === "India" && "current city", !profile.links.portfolio && "portfolio link"].filter(
        (g): g is string => Boolean(g),
      )
    : null; // no profile saved at all
  const first = profile?.name.trim().split(/\s+/)[0];
  const firstName = first && !/^(your|first|name)$/i.test(first) ? first : null; // skip the template's "Your Name"

  return (
    <main className="space-y-5">
      <header>
        <p className="text-sm font-semibold text-ink-3">{greeting()}{firstName ? `, ${firstName}` : ""}</p>
        <h1 className="text-2xl leading-tight font-extrabold tracking-tight">Your job hunt at a glance</h1>
      </header>

      <div className="grid grid-cols-3 gap-3">
        <StatTile label="Shortlisted" value={shortlisted} icon="bookmark" tone="violet" href="/shortlist" />
        <StatTile label="Open jobs" value={jobs.toLocaleString("en-IN")} icon="briefcase" tone="blue" href="/jobs" />
        <StatTile label="Applied" value={applications} icon="send" tone="green" href="/jobs?status=applied" />
      </div>

      {(kitsWaiting > 0 || drafts > 0 || !gaps || gaps.length > 0) && (
        <section className="space-y-2">
          <h2 className="text-[13px] font-bold tracking-wide text-ink-2 uppercase">Needs you</h2>
          {kitsWaiting > 0 && (
            <Notice
              tone="amber"
              icon="alert"
              title={`${kitsWaiting} application${kitsWaiting > 1 ? "s" : ""} waiting on you`}
              action={
                <Link href="/shortlist" className={buttonClass("secondary", "sm")}>
                  Review
                </Link>
              }
            >
              Answer a few questions, or apply yourself with the kit.
            </Notice>
          )}
          {drafts > 0 && (
            <Notice
              tone="blue"
              icon="mail"
              title={`${drafts} email${drafts > 1 ? "s" : ""} ready to send`}
              action={
                <Link href="/outreach" className={buttonClass("secondary", "sm")}>
                  Open
                </Link>
              }
            >
              Read, edit and send them from your own mail.
            </Notice>
          )}
          {(!gaps || gaps.length > 0) && (
            <Notice
              tone="orange"
              icon="pencil"
              title="Finish your profile"
              action={
                <Link href="/settings" className={buttonClass("secondary", "sm")}>
                  Edit
                </Link>
              }
            >
              {gaps ? `Still missing: ${gaps.join(", ")}.` : "Your profile isn't saved yet. Forms and emails need it."}
            </Notice>
          )}
        </section>
      )}

      <Card>
        <CardTitle hint="Is the search turning into applications?">Last 7 days</CardTitle>
        <Funnel week={week} />
        <div className="mt-4">
          <div className="mb-2 text-xs font-semibold text-ink-3">Emails</div>
          <EmailStats week={week} />
        </div>
      </Card>

      <Card>
        <CardTitle>Automation</CardTitle>
        <form action={setAutomationAction} className="flex items-center justify-between gap-4">
          <input type="hidden" name="key" value="autoApply" />
          <input type="hidden" name="value" value={automation.autoApply ? "off" : "on"} />
          <div>
            <div className="flex items-center gap-2 font-bold">
              Auto-apply
              <span className={`text-xs font-semibold ${automation.autoApply ? "text-green-ink" : "text-ink-3"}`}>{automation.autoApply ? "On" : "Off"}</span>
            </div>
            <div className="mt-0.5 text-sm text-ink-3">Submit on supported job forms, within daily caps. Off: matches wait for you.</div>
          </div>
          <ToggleButton on={automation.autoApply} label="auto-apply" />
        </form>
        <p className="mt-3 flex items-start gap-1.5 text-xs text-ink-3">
          <Icon name="info" className="mt-px size-3.5" />
          Finding jobs and contacts and drafting emails always run nightly. Emails are never sent for you.
        </p>
      </Card>

      <Card>
        <CardTitle>Resume</CardTitle>
        {baseResume ? (
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="flex size-10 items-center justify-center rounded-xl bg-red-soft text-red-ink">
                <Icon name="file" className="size-5" />
              </span>
              <div>
                <div className="font-bold">Base resume</div>
                <div className="text-xs text-ink-3">Rendered {IST_DATETIME.format(baseResume.createdAt)}</div>
              </div>
            </div>
            <a href={`/api/files?key=${encodeURIComponent(baseResume.pdfKey)}`} target="_blank" className={buttonClass("secondary", "md")}>
              <Icon name="external" />
              Open PDF
            </a>
          </div>
        ) : (
          <p className="text-sm text-ink-3">No resume yet. Run “resume:base” below.</p>
        )}
      </Card>

      <Card>
        <CardTitle hint="Runs nightly at 22:37 IST; start any step by hand here.">Worker</CardTitle>
        <RunWorkerForm commands={WORKER_COMMANDS} />
        <WorkerRuns runs={runs} error={runsError} />
      </Card>
    </main>
  );
}
