import { prisma } from "@/lib/db";
import { listWorkerRuns, WORKER_COMMANDS, type WorkerRun } from "@/lib/github";
import { getAutomation, getProfile } from "@/lib/settings";
import { setAutomationAction } from "./actions";
import { RunWorkerForm } from "./forms";

export const dynamic = "force-dynamic";

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
      <h2 className="mb-3 text-sm font-medium uppercase tracking-wide text-slate-400">{title}</h2>
      {children}
    </section>
  );
}

function runBadge(run: WorkerRun) {
  if (run.status !== "completed") return { label: run.status.replace("_", " "), cls: "bg-amber-900 text-amber-200" };
  if (run.conclusion === "success") return { label: "success", cls: "bg-emerald-900 text-emerald-200" };
  return { label: run.conclusion ?? "unknown", cls: "bg-red-900 text-red-200" };
}

const IST = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

export default async function HomePage() {
  const [shortlisted, jobs, applications, baseResume] = await Promise.all([
    prisma.job.count({ where: { status: { in: ["shortlisted", "tailored"] }, closedAt: null } }),
    prisma.job.count({ where: { closedAt: null } }),
    prisma.application.count(),
    prisma.resume.findFirst({ where: { jobId: null }, orderBy: { createdAt: "desc" } }),
  ]);

  let runs: WorkerRun[] = [];
  let runsError = "";
  try {
    runs = await listWorkerRuns();
  } catch (err) {
    runsError = (err as Error).message;
  }

  const [automation, kitsWaiting] = await Promise.all([
    getAutomation(),
    prisma.application.count({ where: { status: { in: ["needs_review", "blocked", "failed"] } } }),
  ]);
  const profile = await getProfile().catch(() => null);
  const gaps = profile
    ? [
        !profile.education.graduation && "graduation date",
        profile.location === "India" && "current city",
        !profile.links.portfolio && "portfolio link",
      ].filter(Boolean)
    : ["profile not saved yet"];

  return (
    <main className="space-y-4">
      <div className="grid grid-cols-3 gap-3">
        {(
          [
            ["Shortlisted", shortlisted, "/shortlist"],
            ["Open jobs", jobs, "/jobs"],
            ["Applied", applications, "/jobs"],
          ] as const
        ).map(([label, n, href]) => (
          <a key={label} href={href} className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-center hover:border-slate-600">
            <div className="text-2xl font-semibold">{n}</div>
            <div className="text-xs text-slate-400">{label}</div>
          </a>
        ))}
      </div>

      {kitsWaiting > 0 && (
        <a href="/shortlist" className="block rounded-xl border border-amber-800 bg-amber-950/50 px-4 py-3 text-sm text-amber-200">
          {kitsWaiting} application{kitsWaiting > 1 ? "s" : ""} need{kitsWaiting > 1 ? "" : "s"} you — answer questions or apply yourself →
        </a>
      )}

      {gaps.length > 0 && (
        <p className="rounded-xl border border-amber-900 bg-amber-950/50 px-4 py-3 text-sm text-amber-200">
          Profile still missing: {gaps.join(", ")}. Fill them in under Settings.
        </p>
      )}

      <Card title="Automation">
        <div className="space-y-3">
          {(
            [
              ["autoApply", "Auto-apply", "Submit applications on supported job forms, within daily caps. Off: matches wait in a review queue."],
              ["autoEmail", "Auto-email", "Send hiring-manager emails on weekday mornings. Off: emails stay as Gmail drafts."],
            ] as const
          ).map(([key, label, help]) => {
            const on = automation[key];
            return (
              <form key={key} action={setAutomationAction} className="flex items-center justify-between gap-4">
                <input type="hidden" name="key" value={key} />
                <input type="hidden" name="value" value={on ? "off" : "on"} />
                <div>
                  <div className="text-sm font-medium">
                    {label}
                    {key === "autoEmail" && <span className="ml-2 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-normal text-slate-400">coming soon</span>}
                  </div>
                  <div className="text-xs text-slate-500">{help}</div>
                </div>
                <button
                  aria-label={`Turn ${label} ${on ? "off" : "on"}`}
                  className={`relative h-6 w-11 shrink-0 rounded-full transition ${on ? "bg-emerald-600" : "bg-slate-700"}`}
                >
                  <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${on ? "left-5" : "left-0.5"}`} />
                </button>
              </form>
            );
          })}
          <p className="text-xs text-slate-500">Finding jobs and contacts always runs nightly, whatever these are set to.</p>
        </div>
      </Card>

      <Card title="Resume">
        {baseResume ? (
          <div className="flex items-center justify-between gap-3">
            <div className="text-sm text-slate-300">
              Base resume
              <div className="text-xs text-slate-500">rendered {IST.format(baseResume.createdAt)}</div>
            </div>
            <a
              href={`/api/files?key=${encodeURIComponent(baseResume.pdfKey)}`}
              target="_blank"
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm hover:bg-slate-800"
            >
              Open PDF
            </a>
          </div>
        ) : (
          <p className="text-sm text-slate-400">No resume yet. Run “resume:base” below.</p>
        )}
      </Card>

      <Card title="Worker">
        <RunWorkerForm commands={WORKER_COMMANDS} />
        <ul className="mt-4 divide-y divide-slate-800">
          {runsError && <li className="py-2 text-sm text-red-300">{runsError}</li>}
          {runs.map((run) => {
            const badge = runBadge(run);
            return (
              <li key={run.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <a href={run.url} target="_blank" className="text-slate-300 hover:underline">
                  {IST.format(new Date(run.createdAt))}
                  <span className="ml-2 text-xs text-slate-500">{run.event === "schedule" ? "nightly" : "manual"}</span>
                </a>
                <span className={`rounded-full px-2 py-0.5 text-xs ${badge.cls}`}>{badge.label}</span>
              </li>
            );
          })}
        </ul>
      </Card>
    </main>
  );
}
