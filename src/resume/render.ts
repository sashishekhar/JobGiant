import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import YAML from "yaml";
import { VENV_DIR } from "@/lib/paths";

const execFileAsync = promisify(execFile);

/** RenderCV lives in the project's Python 3.12 venv (see README → Setup). */
export function rendercvBin(): string {
  return process.platform === "win32"
    ? path.join(VENV_DIR, "Scripts", "rendercv.exe")
    : path.join(VENV_DIR, "bin", "rendercv");
}

/**
 * Writes `<outDir>/<baseName>.yaml` and renders `<outDir>/<baseName>.pdf`
 * (plus the intermediate `.typ`, handy for debugging layout).
 *
 * RenderCV quirks this works around:
 *  - relative output paths are resolved against the YAML's folder → always pass absolute paths
 *  - `--dont-generate-typst` also silently skips the PDF (the PDF is compiled from the Typst file)
 *  - it reports success even when nothing was written → we check the file exists
 */
export async function renderPdf(doc: object, outDir: string, baseName: string) {
  const dir = path.resolve(outDir);
  fs.mkdirSync(dir, { recursive: true });
  const yamlPath = path.join(dir, `${baseName}.yaml`);
  const typPath = path.join(dir, `${baseName}.typ`);
  const pdfPath = path.join(dir, `${baseName}.pdf`);
  fs.writeFileSync(yamlPath, YAML.stringify(doc, { lineWidth: 0 }));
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
  return { yamlPath, pdfPath };
}
