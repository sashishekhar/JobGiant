import path from "node:path";
import { fileURLToPath } from "node:url";

// Every path in the app is resolved from the repo root, so commands work
// no matter which folder you run them from (Task Scheduler starts elsewhere).
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export const CONFIG_DIR = path.join(ROOT, "config");
export const DATA_DIR = path.join(ROOT, "data");
export const DB_FILE = path.join(DATA_DIR, "jobgiant.db");
export const RESUMES_DIR = path.join(DATA_DIR, "resumes");

// `claude -p` runs inside this empty folder so no CLAUDE.md, hooks or project
// settings from this repo leak into the prompts we send.
export const LLM_SANDBOX_DIR = path.join(DATA_DIR, "llm-sandbox");

export const VENV_DIR = path.join(ROOT, ".venv");
