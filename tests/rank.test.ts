import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyLocation, type LocationInput } from "@/rank/location";
import { inferMissing, judgeSalary, parseSalaryText, type SalaryFloors } from "@/rank/salary";
import { fresherScore, needsEnrollment, wrongBatch, yearsRequired } from "@/rank/signals";
import { canonicalSkills, skillsCoverage, techIn } from "@/rank/skills";

const rates = { INR: 1, USD: 95, EUR: 107 };
const floors: SalaryFloors = { minBaseInrLpa: 20, contractorMinInrLpa: 24, ctcToBaseRatio: 0.8, internMinStipendInrMonth: 50_000 };

describe("parseSalaryText", () => {
  const cases: [string, { min: number; max: number; currency?: string; period?: string }][] = [
    ["₹10-15 LPA", { min: 1_000_000, max: 1_500_000, currency: "INR", period: "year" }],
    ["INR 12,00,000 - 18,00,000 per annum", { min: 1_200_000, max: 1_800_000, currency: "INR", period: "year" }],
    ["₹ 25,000 /month", { min: 25_000, max: 25_000, currency: "INR", period: "month" }],
    ["₹ 7,000 - 10,000 /month", { min: 7_000, max: 10_000, currency: "INR", period: "month" }],
    ["$120k – $150k", { min: 120_000, max: 150_000, currency: "USD" }],
    ["$50/hr", { min: 50, max: 50, currency: "USD", period: "hour" }],
    ["€60,000 per year", { min: 60_000, max: 60_000, currency: "EUR", period: "year" }],
    ["25 LPA CTC", { min: 2_500_000, max: 2_500_000, currency: "INR", period: "year" }],
  ];
  for (const [text, want] of cases) {
    it(text, () => {
      const got = parseSalaryText(text);
      assert.ok(got, "nothing parsed");
      assert.equal(got.min, want.min);
      assert.equal(got.max, want.max);
      if (want.currency) assert.equal(got.currency, want.currency);
      if (want.period) assert.equal(got.period, want.period);
    });
  }
  it("reads 'Unpaid' as zero", () => assert.equal(parseSalaryText("Unpaid")?.max, 0));
  it("ignores numbers that aren't pay", () => assert.equal(parseSalaryText("Founded in 2015, 200 employees"), undefined));
  it("flags CTC", () => assert.equal(parseSalaryText("12-18 LPA CTC")?.ctc, true));
});

describe("inferMissing", () => {
  it("treats LinkedIn '$' amounts as rupees", () => {
    const m = inferMissing({ min: 1_200_000, max: 2_500_000, currency: "USD" }, "linkedin");
    assert.equal(m.currency, "INR");
    assert.equal(m.period, "year");
  });
  it("reads small Indian amounts as monthly", () => assert.equal(inferMissing({ max: 15_000 }, "naukri").period, "month"));
});

describe("judgeSalary", () => {
  const judge = (money: Parameters<typeof judgeSalary>[0], engagement: string | null = null, payTier: string | null = null) =>
    judgeSalary(money, { engagement, payTier, floors, rates });

  it("passes 30 LPA CTC (= 24 base)", () => assert.equal(judge({ max: 3_000_000, currency: "INR", period: "year", ctc: true }).status, "confirmed_pass"));
  it("fails 22 LPA CTC (= 17.6 base)", () => assert.equal(judge({ max: 2_200_000, currency: "INR", period: "year" }).status, "fail"));
  it("passes $30k remote (base)", () => assert.equal(judge({ max: 30_000, currency: "USD", period: "year" }).status, "confirmed_pass"));
  it("contract roles need the higher floor", () =>
    assert.equal(judge({ max: 22_000, currency: "USD", period: "year" }, "contractor").status, "fail"));
  it("internship stipend floor", () => {
    assert.equal(judge({ max: 60_000, currency: "INR", period: "month" }, "internship").status, "confirmed_pass");
    assert.equal(judge({ max: 10_000, currency: "INR", period: "month" }, "internship").status, "fail");
    assert.equal(judge({ min: 0, max: 0, currency: "INR", period: "month" }, "internship").status, "fail");
  });
  it("unknown pay falls back to company tier", () => {
    assert.equal(judge(undefined, null, "T1").status, "likely_pass");
    assert.equal(judge(undefined, null, "T2").status, "likely_pass");
    assert.equal(judge(undefined, null, "T3").status, "unknown");
    assert.equal(judge(undefined, "internship", "T2").status, "unknown");
  });
});

describe("classifyLocation", () => {
  const loc = (o: Partial<LocationInput>) =>
    classifyLocation({ locationRaw: "", workplaceType: null, locationRestrictions: [], jdText: "", ...o });
  it("remote India → A", () => assert.equal(loc({ locationRaw: "Remote, India", workplaceType: "remote" }), "A"));
  it("remote worldwide → A", () => assert.equal(loc({ locationRaw: "Remote (worldwide)" }), "A"));
  it("structured restrictions", () => {
    assert.equal(loc({ locationRestrictions: ["India"] }), "A");
    assert.equal(loc({ locationRestrictions: ["United States"] }), "X");
  });
  it("remote limited elsewhere → X", () => assert.equal(loc({ locationRaw: "Remote - US" }), "X"));
  it("plain remote with US-only text → X", () =>
    assert.equal(loc({ locationRaw: "Remote", jdText: "You must be authorized to work in the United States." }), "X"));
  it("plain remote with no clue → null (review decides)", () => assert.equal(loc({ locationRaw: "Remote" }), null));
  it("India hybrid → B", () => assert.equal(loc({ locationRaw: "Bengaluru, India", workplaceType: "hybrid" }), "B"));
  it("India onsite → C", () => assert.equal(loc({ locationRaw: "Pune, Maharashtra, India" }), "C"));
  it("abroad with sponsorship → D", () =>
    assert.equal(loc({ locationRaw: "Berlin, Germany", jdText: "Relocation support and visa sponsorship is available." }), "D"));
  it("abroad without → X", () => assert.equal(loc({ locationRaw: "San Francisco, CA" }), "X"));
});

describe("signals", () => {
  it("reads years of experience", () => {
    assert.equal(yearsRequired("We need 3+ years of experience with React."), 3);
    assert.equal(yearsRequired("Experience: 0-2 years in web development"), 0);
    assert.equal(yearsRequired("2+ years experience required, 5+ years preferred"), 2);
    assert.equal(yearsRequired("Founded 10 years ago, we build tools."), undefined);
  });
  it("scores fresher-friendliness", () => {
    assert.equal(fresherScore("Software Engineer I", "", undefined, 2), 1);
    assert.equal(fresherScore("Software Engineer", "Open to freshers", undefined, 2), 1);
    assert.equal(fresherScore("Software Engineer", "", 2, 2), 0.5);
    assert.equal(fresherScore("Software Engineer", "", 4, 2), 0);
    assert.equal(fresherScore("Software Engineer", "", undefined, 2), 0.6);
  });
  it("spots roles aimed at another graduating batch", () => {
    assert.ok(wrongBatch("Software Engineer (2027 Graduate)", "", 2026));
    assert.ok(wrongBatch("SDE", "Open to the class of 2027 only.", 2026));
    assert.ok(!wrongBatch("Software Engineer", "2025 and 2026 graduates are welcome.", 2026));
    assert.ok(!wrongBatch("Software Engineer, New Grad", "Join us in 2027!", 2026));
  });
  it("spots internships that need current enrollment", () => {
    assert.ok(needsEnrollment("SWE Intern", "Must be currently enrolled in a Bachelor's program."));
    assert.ok(needsEnrollment("SDE Intern", "Open to 2027 graduates only."));
    assert.ok(!needsEnrollment("SDE Intern", "Open to recent graduates and final projects welcome."));
  });
});

describe("skills", () => {
  const mine = canonicalSkills(["React.js", "Next.js", "TypeScript", "Node.js", "PostgreSQL", "Prisma ORM", "Tailwind CSS"]);
  it("maps your skill names onto canonical keys", () => assert.ok(mine.has("react") && mine.has("postgres") && mine.has("prisma")));
  it("doesn't mistake English words for technologies", () => {
    assert.deepEqual([...techIn("Work with the rest of the team to express ideas in Spring 2027.")], []);
    assert.deepEqual([...techIn("Build REST APIs with Node.js and Express; Spring Boot experience a plus.")].sort(), ["express", "node", "rest", "spring"]);
    assert.ok(techIn("RESTful services").has("rest"));
    assert.ok(techIn("Express.js").has("express"));
  });
  it("measures coverage", () => {
    assert.equal(skillsCoverage("We use React, Next.js and PostgreSQL.", "Frontend Engineer", mine), 1);
    assert.equal(skillsCoverage("Java, Spring Boot, Kafka", "Backend Engineer", mine), 0);
    assert.equal(skillsCoverage("Great culture.", "Engineer", mine), 0.5);
  });
});
