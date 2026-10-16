import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import YAML from "yaml";
import { VENV_DIR } from "@/lib/paths";
import { putFile } from "@/lib/storage";

const execFileAsync = promisify(execFile);

/** Project .venv locally (see README → Setup); plain `rendercv` on PATH in GitHub Actions. */
export function rendercvBin(): string {
  const venvBin =
    process.platform === "win32" ? path.join(VENV_DIR, "Scripts", "rendercv.exe") : path.join(VENV_DIR, "bin", "rendercv");
  return fs.existsSync(venvBin) ? venvBin : "rendercv";
}

/**
 * Renders a RenderCV document to `<outDir>/<baseName>.pdf` (plus the `.yaml`
 * input and intermediate `.typ`, handy for debugging layout).
 *
 * RenderCV quirks this works around:
 *  - relative output paths are resolved against the YAML's folder → always pass absolute paths
 *  - `--dont-generate-typst` also silently skips the PDF (the PDF is compiled from the Typst file)
 *  - it reports success even when nothing was written → we check the file exists
 */
export async function renderPdf(doc: object, outDir: string, baseName: string) {
  const dir = path.resolve(outDir);
  fs.mkdirSync(dir, { recursive: true });
  const yaml = YAML.stringify(doc, { lineWidth: 0 });
  const yamlPath = path.join(dir, `${baseName}.yaml`);
  const typPath = path.join(dir, `${baseName}.typ`);
  const pdfPath = path.join(dir, `${baseName}.pdf`);
  fs.writeFileSync(yamlPath, yaml);
  fs.rmSync(pdfPath, { force: true });

  let output = "";
  try {
    const { stdout, stderr } = await execFileAsync(
      rendercvBin(),
      ["render", yamlPath, "--typst-path", typPath, "--pdf-path", pdfPath, "-nomd", "-nohtml", "-nopng"],
      // RenderCV prints ✓ symbols; the default Windows console encoding can't, so force UTF-8.
      { env: { ...process.env, PYTHONIOENCODING: "utf-8" }, windowsHide: true },
    );
    output = stdout + stderr;
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message: string };
    output = `${e.stdout ?? ""}${e.stderr ?? e.message}`;
  }
  if (!fs.existsSync(pdfPath)) throw new Error(`RenderCV did not produce ${pdfPath}:\n${output}`);
  return { yaml, yamlPath, pdfPath };
}

/** Pages in a PDF (RenderCV/Typst write a plain page tree, so /Count is reliable). */
export function pdfPageCount(pdf: Buffer): number {
  const text = pdf.toString("latin1");
  const count = text.match(/\/Type\s*\/Pages[^>]*?\/Count\s+(\d+)/)?.[1] ?? text.match(/\/Count\s+(\d+)/)?.[1];
  return count ? Number(count) : (text.match(/\/Type\s*\/Page(?!s)/g) ?? []).length;
}

/**
 * Renders `build(level)` at increasing compaction levels until it fits on one
 * page (or levels run out). Returns the PDF bytes and what it took.
 */
export async function renderOnePage(build: (level: number) => object, maxLevel: number) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jobgiant-render-"));
  try {
    for (let level = 0; ; level++) {
      const { yaml, pdfPath } = await renderPdf(build(level), tmp, "resume");
      const pdf = fs.readFileSync(pdfPath);
      const pages = pdfPageCount(pdf);
      if (pages <= 1 || level >= maxLevel) return { pdf, yaml, pages, level };
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Renders (fitted to one page) and uploads the PDF to object storage under `key`. */
export async function renderAndUpload(build: (level: number) => object, maxLevel: number, key: string) {
  const { pdf, yaml, pages, level } = await renderOnePage(build, maxLevel);
  await putFile(key, pdf, "application/pdf");
  return { key, yaml, pages, level };
}
