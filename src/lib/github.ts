/**
 * Talks to the GitHub API so the app can start the worker and show its recent runs.
 *
 * Env: GITHUB_REPO ("owner/name"), GITHUB_DISPATCH_TOKEN — a fine-grained token
 * limited to this repo with "Actions: Read and write" permission.
 */

const WORKFLOW_FILE = "worker.yml";

/** Must match the `command` options in .github/workflows/worker.yml. */
export const WORKER_COMMANDS = ["nightly", "doctor", "doctor --llm", "radar", "fetch", "rank", "tailor", "apply", "outreach", "digest", "resume:base"] as const;
export type WorkerCommand = (typeof WORKER_COMMANDS)[number];

export interface WorkerRun {
  id: number;
  status: string; // queued | in_progress | completed
  conclusion: string | null; // success | failure | cancelled | ...
  event: string; // schedule | workflow_dispatch
  createdAt: string;
  url: string;
}

async function gh(path: string, init?: RequestInit): Promise<Response> {
  const repo = process.env.GITHUB_REPO;
  const token = process.env.GITHUB_DISPATCH_TOKEN;
  if (!repo || !token) throw new Error("The worker isn't connected yet: set GITHUB_REPO and GITHUB_DISPATCH_TOKEN in the app's environment (Vercel).");
  const res = await fetch(`https://api.github.com/repos/${repo}${path}`, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...init?.headers,
    },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res;
}

export async function listWorkerRuns(limit = 5): Promise<WorkerRun[]> {
  const res = await gh(`/actions/workflows/${WORKFLOW_FILE}/runs?per_page=${limit}`);
  const body = (await res.json()) as {
    workflow_runs: { id: number; status: string; conclusion: string | null; event: string; created_at: string; html_url: string }[];
  };
  return body.workflow_runs.map((r) => ({
    id: r.id,
    status: r.status,
    conclusion: r.conclusion,
    event: r.event,
    createdAt: r.created_at,
    url: r.html_url,
  }));
}

export async function startWorker(command: WorkerCommand, jobId?: number): Promise<void> {
  await gh(`/actions/workflows/${WORKFLOW_FILE}/dispatches`, {
    method: "POST",
    body: JSON.stringify({ ref: "main", inputs: { command, job_id: jobId ? String(jobId) : "" } }),
  });
}
