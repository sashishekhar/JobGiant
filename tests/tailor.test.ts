import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MasterResumeSchema } from "@/resume/master";
import { checkRephrase, keywordCoverage, numbersIn, validateProposal, type Proposal } from "@/resume/validate";

const master = MasterResumeSchema.parse({
  summaries: [{ id: "default", text: "Full-stack developer who ships Next.js products." }],
  skills: [
    { label: "Frontend", items: ["React.js", "Next.js", "TypeScript"] },
    { label: "Backend", items: ["Node.js", "PostgreSQL", "Clerk"] },
  ],
  experience: [
    {
      id: "fl",
      company: "Freelance",
      position: "Full-Stack Developer",
      start: "2024-01",
      end: "present",
      bullets: [
        { id: "fl-1", text: "Boosted site engagement 5 times for a travel brand through a redesign." },
        { id: "fl-2", text: "Built responsive UIs with React and Next.js." },
      ],
    },
  ],
  projects: [
    { id: "gym", name: "GymLog", stack: ["Next.js", "PostgreSQL", "Clerk"], bullets: [{ id: "g1", text: "Used by 6+ active users; 130+ tests." }, { id: "g2", text: "Enforced ownership checks with Clerk auth." }] },
    { id: "canvas", name: "Canvas", stack: ["Next.js"], bullets: [{ id: "c1", text: "Real-time whiteboard with live sync." }] },
    { id: "net", name: "Network", stack: ["React.js"], bullets: [{ id: "n1", text: "Social app with posts and likes." }] },
    { id: "vault", name: "Vault", stack: ["Next.js"], bullets: [{ id: "v1", text: "Personal finance tracker." }] },
  ],
  education: [{ institution: "College", area: "EE", degree: "B.Tech", dates: "2022 – 2026" }],
});

const base: Proposal = {
  summary: "Full-stack developer shipping Next.js products.",
  experience: [{ id: "fl", bullets: [{ source_id: "fl-1", text: "Increased engagement 5x for a travel brand via a performance redesign." }] }],
  projects: [
    { id: "gym", bullets: [{ source_id: "g2", text: "Secured every API route with Clerk-based ownership checks." }] },
    { id: "canvas", bullets: [{ source_id: "c1", text: "Real-time collaborative whiteboard with live sync." }] },
  ],
  skills: [{ label: "Backend", items: ["PostgreSQL", "Node.js"] }],
  jd_keywords: ["React", "PostgreSQL"],
  missing_keywords: ["Kubernetes"],
};

describe("checkRephrase", () => {
  const skills = ["React.js", "Clerk", "Upstash Redis"];
  it("accepts honest rewording", () => assert.equal(checkRephrase("Raised engagement 5x via a redesign.", "Boosted engagement 5 times through a redesign.", skills), null));
  it("rejects new numbers", () => assert.match(checkRephrase("Raised engagement 50% via a redesign.", "Boosted engagement 5 times.", skills)!, /number "50"/));
  it("rejects new technologies", () => assert.match(checkRephrase("Built UIs in React and Kubernetes.", "Built UIs in React.", skills)!, /kubernetes/));
  it("rejects your own skills the source didn't mention", () => assert.match(checkRephrase("Secured routes with Clerk.", "Secured routes.", skills)!, /Clerk/));
  it("allows the project's stack as context", () => assert.equal(checkRephrase("Secured routes with Clerk.", "Secured routes.\nNext.js, Clerk", skills), null));
  it("reads numbers with symbols", () => assert.deepEqual([...numbersIn("130+ tests, 15s, 1,200 users")], ["130", "15", "1200"]));
});

describe("validateProposal", () => {
  it("keeps valid rephrasings and the proposed project order", () => {
    const { resume, diff } = validateProposal(master, base);
    assert.deepEqual(resume.projects.map((p) => p.id), ["gym", "canvas"]);
    assert.equal(resume.projects[0]!.bullets[0]!.text, "Secured every API route with Clerk-based ownership checks.");
    assert.equal(diff.projects[0]!.bullets[0]!.reverted, undefined);
    assert.equal(resume.summaries[0]!.text, "Full-stack developer shipping Next.js products.");
  });

  it("reverts a bullet that invents a metric", () => {
    const p: Proposal = { ...base, projects: [{ id: "gym", bullets: [{ source_id: "g1", text: "Used by 600+ active users; 130+ tests." }] }] };
    const { resume, diff } = validateProposal(master, p);
    assert.equal(resume.projects[0]!.bullets[0]!.text, "Used by 6+ active users; 130+ tests.");
    assert.match(diff.projects[0]!.bullets[0]!.reverted!, /600/);
  });

  it("never shows more than max_projects, ignores unknown and duplicate ids", () => {
    const p: Proposal = {
      ...base,
      projects: [
        { id: "gym", bullets: [] },
        { id: "gym", bullets: [] },
        { id: "nope", bullets: [] },
        { id: "canvas", bullets: [] },
        { id: "net", bullets: [] },
        { id: "vault", bullets: [] },
      ],
    };
    assert.deepEqual(validateProposal(master, p).resume.projects.map((x) => x.id), ["gym", "canvas", "net"]);
  });

  it("ignores bullets that belong to another project", () => {
    const p: Proposal = { ...base, projects: [{ id: "canvas", bullets: [{ source_id: "g1", text: "Used by 6+ active users." }] }] };
    const bullets = validateProposal(master, p).resume.projects[0]!.bullets;
    assert.equal(bullets[0]!.id, "c1"); // fell back to Canvas's own bullet
  });

  it("only keeps verified skills, in the bank's spelling", () => {
    const p: Proposal = { ...base, skills: [{ label: "backend", items: ["postgresql", "Kubernetes"] }, { label: "DevOps", items: ["Docker"] }] };
    const { resume, diff } = validateProposal(master, p);
    assert.deepEqual(resume.skills, [{ label: "Backend", items: ["PostgreSQL"], note: undefined }]);
    assert.deepEqual(diff.droppedSkills.sort(), ["Docker", "Kubernetes"]);
  });

  it("reverts a summary that claims something new", () => {
    const p: Proposal = { ...base, summary: "Developer with 3 years of Kubernetes experience." };
    const { resume, diff } = validateProposal(master, p);
    assert.equal(resume.summaries[0]!.text, master.summaries[0]!.text);
    assert.ok(diff.summary.reverted);
  });

  it("keeps every experience role", () => {
    const p: Proposal = { ...base, experience: [] };
    assert.equal(validateProposal(master, p).resume.experience.length, 1);
  });
});

describe("keywordCoverage", () => {
  it("measures how many of the job's technologies the resume mentions", () => {
    assert.equal(keywordCoverage("React, Next.js, PostgreSQL", "We use React and PostgreSQL"), 1);
    assert.equal(keywordCoverage("React", "We use React and PostgreSQL"), 0.5);
  });
});
