import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { it } from "node:test";

// Invisible control characters (e.g. a backspace where "\b" was meant) silently
// break regexes and YAML. Tabs, newlines and carriage returns are fine.
const CONTROL = /[\x00-\x08\x0B\x0C\x0E-\x1F]/;
const ROOTS = ["src", "tests", "config", "scripts", "prisma", ".github"];
const EXTENSIONS = new Set([".ts", ".tsx", ".yaml", ".yml", ".py", ".prisma", ".json", ".css"]);

function* files(dir: string): Generator<string> {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "generated" && entry.name !== "node_modules") yield* files(full);
    } else if (EXTENSIONS.has(path.extname(entry.name))) yield full;
  }
}

it("source and config files contain no invisible control characters", () => {
  const bad = ROOTS.filter((r) => fs.existsSync(r))
    .flatMap((r) => [...files(r)])
    .filter((f) => CONTROL.test(fs.readFileSync(f, "utf8")));
  assert.deepEqual(bad, []);
});
