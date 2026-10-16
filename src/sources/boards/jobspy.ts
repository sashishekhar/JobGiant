import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { loadSources } from "@/lib/config";
import { ROOT, VENV_DIR } from "@/lib/paths";
import { normalizePeriod } from "../ats/shared";
import { parseDate, unique, withCountry } from "../text";
import type { RawJob } from "../types";

// LinkedIn (guest), Indeed, Naukri and Glassdoor via the open-source python-jobspy
// library. scripts/jobspy_fetch.py does the scraping; this file runs it and maps
// its rows to RawJob. Source names are the site names ("linkedin", "naukri", ...).

export interface JobSpyRow {
  id: string;
  site: string;
  job_url: string;
  job_url_direct?: string | null;
  title: string;
  company?: string | null;
  location?: string | null;
  date_posted?: string | null;
  job_type?: string | null;
  interval?: string | null;
  min_amount?: number | null;
  max_amount?: number | null;
  currency?: string | null;
  is_remote?: boolean | null;
  job_level?: string | null;
  emails?: string[] | string | null;
  description?: string | null;
  skills?: string | null;
  experience_range?: string | null; // Naukri: "0-2 Yrs", "3+ Yrs"
}

/** "0-2 Yrs" → {min:0,max:2}; "3+ Yrs" → {min:3}; "Fresher" → {min:0,max:0} */
export function parseExperienceRange(value: string | null | undefined): RawJob["yoe"] {
  if (!value) return undefined;
  if (/fresher/i.test(value)) return { min: 0, max: 0 };
  const range = value.match(/(\d+)\s*-\s*(\d+)/);
  if (range) return { min: Number(range[1]), max: Number(range[2]) };
  const plus = value.match(/(\d+)\s*\+/);
  return plus ? { min: Number(plus[1]) } : undefined;
}

export function parseJobSpy(rows: JobSpyRow[]): RawJob[] {
  return rows
    .filter((r) => r.id && r.title && r.job_url)
    .map((r) => {
      // Naukri gives no description, only skills and experience; keep those as the text.
      const jdText =
        r.description?.trim() ||
        [r.skills && `Skills: ${r.skills}`, r.experience_range && `Experience: ${r.experience_range}`].filter(Boolean).join("\n");
      return {
        source: r.site,
        sourceJobId: r.id,
        company: { name: r.company?.trim() || "Unknown" },
        title: r.title.trim(),
        url: r.job_url,
        applyUrl: r.job_url_direct ?? undefined,
        locationRaw: withCountry(r.location, "India"), // every search is scoped to India
        workplaceType: r.is_remote ? ("remote" as const) : undefined,
        salary:
          r.min_amount || r.max_amount
            ? {
                min: r.min_amount ?? undefined,
                max: r.max_amount ?? undefined,
                currency: r.currency ?? undefined,
                period: normalizePeriod(r.interval),
              }
            : undefined,
        jdText,
        postedAt: parseDate(r.date_posted),
        tags: unique([r.job_type, r.job_level]),
        yoe: parseExperienceRange(r.experience_range),
        level: r.job_level ?? undefined,
      };
    });
}

function pythonBin(): string {
  const venv = process.platform === "win32" ? path.join(VENV_DIR, "Scripts", "python.exe") : path.join(VENV_DIR, "bin", "python");
  return fs.existsSync(venv) ? venv : "python";
}

export function fetchJobSpy(): Promise<RawJob[]> {
  const config = loadSources().jobspy;
  return new Promise((resolve, reject) => {
    // -I: isolated mode, so nothing in the working directory shadows real modules
    const child = spawn(pythonBin(), ["-I", path.join(ROOT, "scripts", "jobspy_fetch.py")], { windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", reject);
    child.on("close", (code) => {
      if (stderr.trim()) console.warn(`jobspy: ${stderr.trim().split("\n").slice(-5).join(" | ")}`);
      try {
        resolve(parseJobSpy(JSON.parse(stdout) as JobSpyRow[]));
      } catch {
        reject(new Error(`jobspy exited with ${code}: ${stderr.trim().slice(-300) || "no output"}`));
      }
    });
    child.stdin.end(JSON.stringify(config));
  });
}
