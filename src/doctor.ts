import { execFile } from "node:child_process";
import fs from "node:fs";
import { promisify } from "node:util";
import { z } from "zod";
import { ConfigError, loadCompanies, loadFilters, loadProfile } from "@/lib/config";
import { prisma } from "@/lib/db";
import { askClaude, resolveClaudeBin } from "@/llm/claude";
import { loadMasterResume, unverifiedSkillRefs } from "@/resume/master";
import { rendercvBin } from "@/resume/render";

const execFileAsync = promisify(execFile);

type Status = "ok" | "warn" | "fail";
interface Check {
  name: string;
  status: Status;
  detail: string;
}

async function check(name: string, fn: () => Promise<[Status, string]> | [Status, string]): Promise<Check> {
  try {
    const [status, detail] = await fn();
    return { name, status, detail };
  } catch (err) {
    const msg = err instanceof ConfigError ? err.message : (err as Error).message;
    return { name, status: "fail", detail: msg };
  }
}

/** Verifies the whole setup. `liveLlm` also makes one tiny real Claude call (uses a little Pro quota). */
export async function runDoctor({ liveLlm }: { liveLlm: boolean }): Promise<boolean> {
  const checks: Check[] = [];

  checks.push(
    await check("Node.js ≥ 22", () => {
      const major = Number(process.versions.node.split(".")[0]);
      return major >= 22 ? ["ok", process.version] : ["fail", `${process.version} — install Node 22+`];
    }),
  );

  checks.push(
    await check("Claude billing", () =>
      process.env.ANTHROPIC_API_KEY
        ? ["warn", "ANTHROPIC_API_KEY is set in your environment. JobGiant strips it for its own calls, but other tools will bill the API."]
        : ["ok", "no API key set → calls use your Pro login"],
    ),
  );

  checks.push(
    await check("Claude CLI", async () => {
      const bin = resolveClaudeBin();
      const { stdout } = await execFileAsync(bin, ["--version"], { windowsHide: true });
      return ["ok", `${stdout.trim()} (${bin})`];
    }),
  );

  checks.push(
    await check("RenderCV (.venv)", async () => {
      if (!fs.existsSync(rendercvBin())) return ["fail", "not installed — see README → Setup"];
      const { stdout } = await execFileAsync(rendercvBin(), ["--version"], {
        env: { ...process.env, PYTHONIOENCODING: "utf-8" },
        windowsHide: true,
      });
      return ["ok", stdout.trim()];
    }),
  );

  checks.push(
    await check("config/profile.yaml", () => {
      const p = loadProfile();
      const missing = [!p.links.portfolio && "portfolio link", !p.education.graduation && "graduation date"].filter(Boolean);
      return missing.length ? ["warn", `valid; still missing: ${missing.join(", ")}`] : ["ok", "valid"];
    }),
  );
  checks.push(await check("config/filters.yaml", () => (loadFilters(), ["ok", "valid"])));
  checks.push(
    await check("config/companies.yaml", () => {
      const c = loadCompanies();
      return ["ok", `${c.companies.length} seed companies, ${c.blocklist.service_companies.length} blocked`];
    }),
  );
  checks.push(
    await check("config/resume/master.yaml", () => {
      const m = loadMasterResume();
      const bad = unverifiedSkillRefs(m);
      const drafts = m.projects.filter((p) => p.draft).map((p) => p.name);
      if (bad.length) return ["warn", `skills used but not listed under skills: ${bad.join(", ")}`];
      if (drafts.length) return ["warn", `valid; draft projects (not rendered yet): ${drafts.join(", ")}`];
      return ["ok", "valid"];
    }),
  );

  checks.push(
    await check("Database", async () => {
      const [jobs, companies] = await Promise.all([prisma.job.count(), prisma.company.count()]);
      return ["ok", `${companies} companies, ${jobs} jobs`];
    }),
  );

  if (liveLlm) {
    checks.push(
      await check("Claude live call", async () => {
        const res = await askClaude({
          task: "doctor.ping",
          promptVersion: "1",
          system: "You are a health check. Answer with the structured output only.",
          input: "Reply with ok=true and the word 'pong'.",
          schema: z.object({ ok: z.boolean(), word: z.string() }),
          cache: false,
        });
        return res.ok ? ["ok", `structured reply: ${JSON.stringify(res)}`] : ["fail", JSON.stringify(res)];
      }),
    );
  }

  const icon: Record<Status, string> = { ok: "✔", warn: "!", fail: "✘" };
  for (const c of checks) console.log(`${icon[c.status]} ${c.name.padEnd(26)} ${c.detail}`);
  if (!liveLlm) console.log("  (run with --llm to also test a real Claude call)");

  return checks.every((c) => c.status !== "fail");
}
