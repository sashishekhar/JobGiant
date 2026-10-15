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

/** Renders in a temp folder and uploads the PDF to object storage under `key`. */
export async function renderAndUpload(doc: object, key: string) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jobgiant-render-"));
  try {
    const { yaml, pdfPath } = await renderPdf(doc, tmp, "resume");
    await putFile(key, fs.readFileSync(pdfPath), "application/pdf");
    return { key, yaml };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
