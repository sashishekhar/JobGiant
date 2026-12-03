import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Profile } from "@/lib/config";
import { MasterResumeSchema } from "@/resume/master";
import { pdfPageCount } from "@/resume/render";
import { toRenderCv } from "@/resume/rendercv";

const profile = {
  name: "Test Person",
  email: "test@example.com",
  phone: "+91 90000 00000",
  location: "India",
  links: { linkedin: "https://www.linkedin.com/in/test/", github: "https://github.com/test" },
  education: { degree: "B.Tech", branch: "CS", college: "X", graduation: "2026-06" },
  answers: {},
} as unknown as Profile;

const bullets = (id: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${id}-${i}`, text: `${id} bullet ${i}` }));

const master = MasterResumeSchema.parse({
  summaries: [{ id: "default", text: "Summary." }],
  skills: [
    { label: "Problem Solving", items: ["Data Structures & Algorithms"] },
    { label: "Frontend", items: ["React.js"] },
    { label: "Coursework", items: ["DBMS"] },
  ],
  experience: [{ id: "e", company: "C", position: "P", start: "2024-01", end: "present", bullets: bullets("e", 5) }],
  projects: ["a", "b", "c", "d"].map((id) => ({ id, name: id.toUpperCase(), stack: ["React.js"], bullets: bullets(id, 5) })),
  education: [
    { institution: "College", area: "CS", degree: "B.Tech", dates: "2022 – 2026" },
    { institution: "School", area: "Class XII", dates: "2022" },
  ],
});

type Doc = ReturnType<typeof toRenderCv>;
const projects = (d: Doc) => d.cv.sections.Projects;
const skillLabels = (d: Doc) => d.cv.sections.Skills.map((s) => s.label);

describe("resume layout rules", () => {
  it("never shows more than max_projects (default 3), in bank order", () => {
    const d = toRenderCv(profile, master);
    assert.deepEqual(projects(d).map((p) => p.name), ["A", "B", "C"]);
  });
  it("caps bullets per project and keeps the stack line", () => {
    const p = projects(toRenderCv(profile, master))[0]!;
    assert.equal(p.highlights.length, 3 + 1);
    assert.match(p.highlights.at(-1)!, /^Stack:/);
  });
  it("skips draft projects", () => {
    const withDraft = MasterResumeSchema.parse({ ...master, projects: [{ ...master.projects[0]!, draft: true }, ...master.projects.slice(1)] });
    assert.equal(projects(toRenderCv(profile, withDraft))[0]!.name, "B");
  });
});

describe("compaction levels (fit to one page)", () => {
  const at = (level: number) => toRenderCv(profile, master, { compact: level });
  const hasStack = (p: { highlights: string[] }) => p.highlights.some((h) => h.startsWith("Stack: "));
  it("1: the Stack lines go first, every bullet stays", () => {
    assert.ok(projects(at(0)).every(hasStack));
    const ps = projects(at(1));
    assert.ok(!ps.some(hasStack));
    assert.equal(ps[0]!.highlights.length, 3);
    assert.equal(ps[1]!.highlights.length, 3);
  });
  it("4: projects after the first get 2 bullets", () => {
    const ps = projects(at(4));
    assert.equal(ps[0]!.highlights.length, 3);
    assert.equal(ps[1]!.highlights.length, 2);
  });
  it("2 and 7: drop skill groups from the end (least relevant first)", () => {
    assert.deepEqual(skillLabels(at(2)), ["Problem Solving", "Frontend"]);
    assert.deepEqual(skillLabels(at(7)), ["Problem Solving"]);
  });
  it("3: education keeps only the degree, before any project bullet is cut", () => {
    assert.equal(at(3).cv.sections.Education.length, 1);
    assert.equal(projects(at(3))[1]!.highlights.length, 3);
  });
  it("5: experience keeps 3 bullets", () => assert.equal(at(5).cv.sections.Experience[0]!.highlights.length, 3));
  it("6: smaller font", () => assert.equal((at(6).design as { typography?: { font_size?: { body?: string } } }).typography?.font_size?.body, "9.5pt"));
  it("8: every project 2 bullets", () => assert.equal(projects(at(8))[0]!.highlights.length, 2));
  it("only drops lines, never rewrites them", () => {
    const all = JSON.stringify(at(0));
    for (const p of projects(at(8))) for (const h of p.highlights) assert.ok(all.includes(JSON.stringify(h)));
  });
});

describe("pdfPageCount", () => {
  it("reads the page tree count", () => {
    const fake = Buffer.from("%PDF-1.7\n1 0 obj << /Type /Pages /Kids [2 0 R 3 0 R] /Count 2 >> endobj\n", "latin1");
    assert.equal(pdfPageCount(fake), 2);
  });
});
