import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { currentMonth, prisma } from "@/lib/db";
import { setClaudeHealth } from "@/lib/health";
import { logger } from "@/lib/log";
import { LLM_SANDBOX_DIR } from "@/lib/paths";

/**
 * The single gateway to Claude. Every AI step in JobGiant calls `askClaude`.
 *
 * It shells out to the `claude` CLI in print mode (`claude -p`) so calls run on
 * a Claude subscription instead of a paid API key: your local login when run on
 * your machine, or CLAUDE_CODE_OAUTH_TOKEN (from `claude setup-token`) in
 * GitHub Actions. Each call:
 *  - replaces Claude Code's system prompt with ours and disables all tools
 *    (unless a task opts into WebSearch/WebFetch), keeping overhead ~1k tokens
 *  - forces a JSON answer that matches a zod schema (`--json-schema`)
 *  - is cached in the LlmCache table, so identical inputs never cost quota twice
 */

const log = logger("claude");

export type ClaudeModel = "sonnet" | "opus" | "haiku";
export type ClaudeEffort = "low" | "medium" | "high";
export type ClaudeTool = "WebSearch" | "WebFetch";

export interface ClaudeRequest<T extends z.ZodType> {
  /** Short id like "location.classify" — used for the cache key and logs. */
  task: string;
  /** Bump this whenever you change the prompt, so old cached answers are ignored. */
  promptVersion: string;
  system: string;
  /** The user message; sent on stdin. */
  input: string;
  schema: T;
  model?: ClaudeModel;
  effort?: ClaudeEffort;
  tools?: ClaudeTool[];
  cache?: boolean;
  timeoutMs?: number;
}

/** You hit the Pro plan's 5-hour or weekly limit. Callers should queue work for the next run. */
export class ClaudeQuotaError extends Error {}
/** Any other failure: CLI missing, bad output, schema mismatch, timeout. */
export class ClaudeCallError extends Error {}
/** The login token was revoked or expired: nothing that needs Claude works until it's renewed. */
export class ClaudeAuthError extends ClaudeCallError {}

const QUOTA_PATTERN = /usage limit|limit reached|rate.?limit|resets? (at|in)|weekly limit|out of extra usage/i;
const AUTH_PATTERN = /failed to authenticate|oauth token|token (has been |was )?(revoked|expired)|invalid api key|not logged in|please (log|sign) in|\b401\b|unauthori[sz]ed/i;

export function callError(msg: string): ClaudeQuotaError | ClaudeAuthError | ClaudeCallError {
  if (QUOTA_PATTERN.test(msg)) return new ClaudeQuotaError(msg);
  if (AUTH_PATTERN.test(msg)) return new ClaudeAuthError(msg);
  return new ClaudeCallError(msg);
}

// ---------- login health (lib/health.ts): failures turn the run red and show a banner in the app ----------

let authFailure: string | null = null;
let healthRecorded = false;

/** The login failure seen in this process, if any (the CLI exits non-zero on it). */
export const claudeAuthFailure = () => authFailure;

async function noteHealth(err: unknown): Promise<void> {
  const failing = err instanceof ClaudeAuthError;
  if (failing) authFailure = (err as Error).message;
  if (healthRecorded || (err && !failing)) return; // once per process; other errors say nothing about the login
  healthRecorded = true;
  await setClaudeHealth(failing, failing ? (err as Error).message : undefined).catch(() => undefined);
}

/** Locate the real claude.exe on Windows (spawning the npm .cmd shim would need a shell). */
export function resolveClaudeBin(): string {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  if (process.platform === "win32") {
    const candidates = [
      path.join(process.env.APPDATA ?? "", "npm", "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe"),
      path.join(os.homedir(), ".local", "bin", "claude.exe"),
    ];
    const found = candidates.find((p) => fs.existsSync(p));
    if (found) return found;
  }
  return "claude";
}

/** zod → JSON Schema, minus the `$schema` URL, which the CLI's validator can't resolve. */
function toCliJsonSchema(schema: z.ZodType): string {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  return JSON.stringify(rest);
}

/** Environment for the child process, without the variables that would switch billing to the API. */
function subscriptionEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  return env;
}

interface CliResult {
  is_error?: boolean;
  result?: string;
  structured_output?: unknown;
  total_cost_usd?: number;
}

function runCli(args: string[], input: string, timeoutMs: number): Promise<CliResult> {
  fs.mkdirSync(LLM_SANDBOX_DIR, { recursive: true });
  return new Promise((resolve, reject) => {
    const child = spawn(resolveClaudeBin(), args, {
      cwd: LLM_SANDBOX_DIR,
      env: subscriptionEnv(),
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new ClaudeCallError(`claude -p timed out after ${timeoutMs / 1000}s`));
    }, timeoutMs);

    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(new ClaudeCallError(`could not start claude CLI (${err.message}). Is Claude Code installed? Set CLAUDE_BIN in .env if needed.`));
    });
    child.on("close", () => {
      clearTimeout(timer);
      try {
        resolve(JSON.parse(stdout) as CliResult);
      } catch {
        const text = `${stdout}\n${stderr}`.trim();
        reject(callError(`claude -p returned non-JSON output: ${text.slice(0, 500)}`));
      }
    });

    child.stdin.end(input);
  });
}

export async function askClaude<T extends z.ZodType>(req: ClaudeRequest<T>): Promise<z.infer<T>> {
  const model = req.model ?? "sonnet";
  const effort = req.effort ?? "low";
  const tools = req.tools ?? [];
  const useCache = req.cache ?? true;

  const key = crypto
    .createHash("sha256")
    .update(JSON.stringify([req.task, req.promptVersion, model, effort, tools, req.system, req.input]))
    .digest("hex");

  if (useCache) {
    const hit = await prisma.llmCache.findUnique({ where: { key } });
    if (hit) {
      const cached = req.schema.safeParse(hit.response);
      if (cached.success) return cached.data;
    }
  }

  const args = [
    "-p",
    "--system-prompt", req.system,
    "--tools", tools.join(","), // "" = no tools at all
    "--setting-sources", "", // ignore user/project settings, hooks, MCP servers
    "--no-session-persistence",
    "--model", model,
    "--effort", effort,
    "--output-format", "json",
    "--json-schema", toCliJsonSchema(req.schema),
  ];
  if (tools.length) args.push("--allowedTools", tools.join(","));

  const started = Date.now();
  let out: CliResult;
  try {
    out = await runCli(args, req.input, req.timeoutMs ?? 5 * 60_000);
    if (out.is_error) throw callError(out.result ?? "unknown error");
  } catch (err) {
    await noteHealth(err);
    throw err;
  }
  await noteHealth(null); // the login works

  const parsed = req.schema.safeParse(out.structured_output);
  if (!parsed.success) {
    throw new ClaudeCallError(`${req.task}: output didn't match schema:\n${z.prettifyError(parsed.error)}`);
  }

  log.info(`${req.task} (${model}/${effort}) ${((Date.now() - started) / 1000).toFixed(1)}s`);

  // Bookkeeping must never cost us an answer we already have.
  const month = currentMonth();
  const response = parsed.data as Prisma.InputJsonValue;
  try {
    await prisma.budget.upsert({
      where: { month },
      create: { month, claudeCalls: 1 },
      update: { claudeCalls: { increment: 1 } },
    });
    if (useCache) {
      await prisma.llmCache.upsert({
        where: { key },
        create: { key, task: req.task, model, promptVersion: req.promptVersion, response },
        update: { response, createdAt: new Date() },
      });
    }
  } catch (err) {
    log.warn(`${req.task}: could not record the call: ${(err as Error).message.split("\n").slice(-2).join(" ").slice(0, 300)}`);
  }

  return parsed.data;
}
