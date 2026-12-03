import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import { ConfigError, loadCompanies, loadFilters } from "@/lib/config";
import { prisma } from "@/lib/db";
import { getMasterResume, getProfile } from "@/lib/settings";
import { deleteFile, fileExists, putFile } from "@/lib/storage";
import { askClaude, resolveClaudeBin } from "@/llm/claude";
import { emailConfigured } from "@/notify/email";
import { telegramConfigured } from "@/notify/telegram";
import { hunterConfigured, hunterSearchesLeft } from "@/outreach/people";
import { unverifiedSkillRefs } from "@/resume/master";
import { rendercvBin } from "@/resume/render";

const execFileAsync = promisify(execFile);

type Status = "ok" | "warn" | "fail";
interface Check {
  name: string;
  status: Status;
  detail: string;
}

const REQUIRED_ENV = [
  "DATABASE_URL",
  "DATABASE_URL_POOLED",
  "AWS_ENDPOINT_URL_S3",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_REGION",
  "S3_BUCKET",
];

async function check(name: string, fn: () => Promise<[Status, string]> | [Status, string]): Promise<Check> {
  try {
    const [status, detail] = await fn();
    return { name, status, detail };
  } catch (err) {
    const msg = err instanceof ConfigError ? err.message : (err as Error).message;
    return { name, status: "fail", detail: msg };
  }
}

/** Verifies the whole setup. `liveLlm` also makes one tiny real Claude call (uses a little quota). */
export async function runDoctor({ liveLlm }: { liveLlm: boolean }): Promise<boolean> {
  const checks: Check[] = [];
  const add = async (name: string, fn: Parameters<typeof check>[1]) => checks.push(await check(name, fn));

  await add("Node.js ≥ 22", () => {
    const major = Number(process.versions.node.split(".")[0]);
    return major >= 22 ? ["ok", process.version] : ["fail", `${process.version} — install Node 22+`];
  });

  await add("Environment variables", () => {
    const missing = REQUIRED_ENV.filter((k) => !process.env[k]);
    return missing.length ? ["fail", `missing: ${missing.join(", ")}`] : ["ok", "all set"];
  });

  await add("Claude auth", () => {
    if (process.env.ANTHROPIC_API_KEY) {
      return ["warn", "ANTHROPIC_API_KEY is set. JobGiant strips it for its own calls, but other tools will bill the API."];
    }
    return process.env.CLAUDE_CODE_OAUTH_TOKEN
      ? ["ok", "subscription OAuth token (cloud)"]
      : ["ok", "local subscription login"];
  });

  await add("Claude CLI", async () => {
    const bin = resolveClaudeBin();
    const { stdout } = await execFileAsync(bin, ["--version"], { windowsHide: true });
    return ["ok", stdout.trim()];
  });

  await add("RenderCV", async () => {
    const { stdout } = await execFileAsync(rendercvBin(), ["--version"], {
      env: { ...process.env, PYTHONIOENCODING: "utf-8" },
      windowsHide: true,
    });
    return ["ok", stdout.trim()];
  });

  await add("config/filters.yaml", () => (loadFilters(), ["ok", "valid"]));
  await add("config/companies.yaml", () => {
    const c = loadCompanies();
    return ["ok", `${c.companies.length} seed companies, ${c.blocklist.service_companies.length} blocked`];
  });

  await add("Database", async () => {
    const [jobs, companies] = await Promise.all([prisma.job.count(), prisma.company.count()]);
    return ["ok", `${companies} companies, ${jobs} jobs`];
  });

  await add("Object storage", async () => {
    const key = `doctor/ping-${Date.now()}.txt`;
    await putFile(key, "ok", "text/plain");
    const found = await fileExists(key);
    await deleteFile(key);
    return found ? ["ok", `write/read/delete in bucket "${process.env.S3_BUCKET}"`] : ["fail", "uploaded file not found"];
  });

  await add("Settings: profile", async () => {
    const p = await getProfile();
    const missing = [!p.links.portfolio && "portfolio link", !p.education.graduation && "graduation date"].filter(Boolean);
    return missing.length ? ["warn", `valid; still missing: ${missing.join(", ")}`] : ["ok", "valid"];
  });

  await add("Settings: resume", async () => {
    const m = await getMasterResume();
    const bad = unverifiedSkillRefs(m);
    const drafts = m.projects.filter((p) => p.draft).map((p) => p.name);
    if (bad.length) return ["warn", `skills used but not listed under skills: ${bad.join(", ")}`];
    if (drafts.length) return ["warn", `valid; draft projects (not rendered yet): ${drafts.join(", ")}`];
    return ["ok", "valid"];
  });

  await add("Nightly digest", async () => {
    const ways = [
      emailConfigured() && `email to ${(process.env.DIGEST_EMAIL ?? "").replace(/^(.).*@/, "$1•••@")} (Resend)`,
      telegramConfigured() && "Telegram",
    ].filter(Boolean);
    return ways.length ? ["ok", ways.join(" + ")] : ["warn", "not set up: add RESEND_API_KEY and DIGEST_EMAIL to get it by email"];
  });

  await add("Hunter (contacts)", async () => {
    if (!hunterConfigured()) return ["warn", "HUNTER_API_KEY not set: only public hiring emails are used"];
    const left = await hunterSearchesLeft();
    return left === 0 ? ["warn", "no searches left this month"] : ["ok", left === null ? "key works" : `${left} searches left this month`];
  });

  if (liveLlm) {
    await add("Claude live call", async () => {
      const res = await askClaude({
        task: "doctor.ping",
        promptVersion: "1",
        system: "You are a health check. Answer with the structured output only.",
        input: "Reply with ok=true and the word 'pong'.",
        schema: z.object({ ok: z.boolean(), word: z.string() }),
        cache: false,
      });
      return res.ok ? ["ok", `structured reply: ${JSON.stringify(res)}`] : ["fail", JSON.stringify(res)];
    });
  }

  const icon: Record<Status, string> = { ok: "✔", warn: "!", fail: "✘" };
  for (const c of checks) console.log(`${icon[c.status]} ${c.name.padEnd(24)} ${c.detail}`);
  if (!liveLlm) console.log("  (run with --llm to also test a real Claude call)");

  return checks.every((c) => c.status !== "fail");
}
