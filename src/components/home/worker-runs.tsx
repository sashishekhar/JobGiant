import { IST_DATETIME } from "@/components/jobs/format";
import { Badge } from "@/components/ui/badge";
import type { Tone } from "@/components/ui/tone";
import type { WorkerRun } from "@/lib/github";

function runState(run: WorkerRun): { label: string; tone: Tone } {
  if (run.status !== "completed") return { label: run.status.replace("_", " "), tone: "amber" };
  if (run.conclusion === "success") return { label: "success", tone: "green" };
  return { label: run.conclusion ?? "unknown", tone: "red" };
}

/** Recent worker runs, newest first. */
export function WorkerRuns({ runs, error }: { runs: WorkerRun[]; error?: string }) {
  if (error) return <p className="mt-3 rounded-xl bg-red-soft px-3 py-2 text-xs text-red-ink">{error}</p>;
  if (!runs.length) return <p className="mt-3 text-sm text-ink-3">No runs yet.</p>;
  return (
    <ul className="mt-3 divide-y divide-line">
      {runs.map((run) => {
        const state = runState(run);
        return (
          <li key={run.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
            <a href={run.url} target="_blank" className="min-w-0 truncate font-medium hover:underline">
              {IST_DATETIME.format(new Date(run.createdAt))}
              <span className="ml-2 text-xs font-normal text-ink-3">{run.event === "schedule" ? "nightly" : "manual"}</span>
            </a>
            <Badge tone={state.tone}>{state.label}</Badge>
          </li>
        );
      })}
    </ul>
  );
}
