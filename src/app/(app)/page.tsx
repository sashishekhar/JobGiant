import { prisma } from "@/lib/db";
import { listWorkerRuns, WORKER_COMMANDS, type WorkerRun } from "@/lib/github";
import { getProfile } from "@/lib/settings";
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
  const [companies, jobs, applications, baseResume] = await Promise.all([
    prisma.company.count(),
    prisma.job.count(),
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
        {[
          ["Companies", companies],
          ["Jobs", jobs],
          ["Applied", applications],
        ].map(([label, n]) => (
          <div key={label} className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-center">
            <div className="text-2xl font-semibold">{n}</div>
            <div className="text-xs text-slate-400">{label}</div>
          </div>
        ))}
      </div>

      {gaps.length > 0 && (
        <p className="rounded-xl border border-amber-900 bg-amber-950/50 px-4 py-3 text-sm text-amber-200">
          Profile still missing: {gaps.join(", ")}. Fill them in under Settings.
        </p>
      )}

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
