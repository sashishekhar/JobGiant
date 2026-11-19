import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findDuplicates } from "@/rank";
import { classifyLocation, type LocationInput } from "@/rank/location";
import { payDoubt } from "@/rank/review";
import { inferMissing, judgeSalary, parseSalaryText, type SalaryFloors } from "@/rank/salary";
import { fresherScore, needsEnrollment, wrongBatch, yearsRequired } from "@/rank/signals";
import { canonicalSkills, skillsCoverage, techIn } from "@/rank/skills";
import { tierKey, tierLookup } from "@/rank/tiers";

const rates = { INR: 1, USD: 95, EUR: 107 };
const floors: SalaryFloors = {
  officeBaseLpa: 15,
  remoteBaseLpa: 12,
  contractorMarkup: 1.2,
  ctcToBaseRatio: 0.8,
  internMinStipendInrMonth: 50_000,
  maxRangeSpread: 3,
};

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
    // "between X and Y", and payroll frequency isn't the pay period
    [
      "base salary for this position will be between $135,000 and $155,000 annually (paid semi-monthly)",
      { min: 135_000, max: 155_000, currency: "USD", period: "year" },
    ],
    ["$95,000 per month", { min: 95_000, max: 95_000, currency: "USD", period: "year" }], // no one earns that monthly
  ];
  it("doesn't read 'paid monthly' as a monthly amount", () => assert.notEqual(parseSalaryText("$90,000 - $110,000, paid monthly")?.period, "month"));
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
  const judge = (money: Parameters<typeof judgeSalary>[0], engagement: string | null = null, payTier: string | null = null, remote = false) =>
    judgeSalary(money, { engagement, payTier, floors, rates, remote });
  const lpaCtc = (min: number, max = min) => ({ min: min * 100_000, max: max * 100_000, currency: "INR", period: "year" as const });

  it("passes 20 LPA CTC (= 16 base) for an office role", () => assert.equal(judge(lpaCtc(20)).status, "confirmed_pass"));
  it("18 LPA CTC (= 14.4 base): remote only", () => {
    const office = judge(lpaCtc(18));
    assert.equal(office.status, "fail");
    assert.equal(office.passesIfRemote, true);
    assert.match(office.evidence, /office roles need ₹15 LPA/);
    assert.equal(judge(lpaCtc(18), null, null, true).status, "confirmed_pass");
  });
  it("14 LPA CTC (= 11.2 base) fails even remote", () => {
    assert.equal(judge(lpaCtc(14), null, null, true).status, "fail");
    assert.equal(judge(lpaCtc(14)).passesIfRemote, undefined);
  });
  it("passes $30k (base)", () => assert.equal(judge({ max: 30_000, currency: "USD", period: "year" }).status, "confirmed_pass"));
  it("contract roles need 20% more", () => {
    assert.equal(judge({ max: 17_000, currency: "USD", period: "year" }).status, "confirmed_pass"); // ₹16.2 LPA
    assert.equal(judge({ max: 17_000, currency: "USD", period: "year" }, "contractor").status, "fail"); // needs 18
  });
  it("judges a range by its middle", () => {
    // ₹15-25 LPA CTC → middle 20 → 16 base: passes. ₹10-22 LPA → 16 → 12.8 base: remote only.
    assert.equal(judge(lpaCtc(15, 25)).status, "confirmed_pass");
    assert.equal(judge(lpaCtc(10, 22)).status, "fail");
    assert.equal(judge(lpaCtc(10, 22), null, null, true).status, "confirmed_pass");
    assert.match(judge(lpaCtc(15, 25)).evidence, /middle of the range, from CTC/);
  });
  it("can't judge a range that's too wide", () => {
    const wide = { min: 11_000, max: 105_001, currency: "INR", period: "month" as const };
    assert.equal(judge(wide, "internship").status, "unknown");
    assert.match(judge(wide, "internship").evidence, /too wide/);
    assert.equal(judge(wide, "internship", "T1").status, "likely_pass");
    assert.equal(judge({ min: 0, max: 2_500_000, currency: "INR", period: "year" }).status, "unknown");
  });
  it("still fails a wide range whose top is below the floor", () => {
    const v = judge({ min: 1_000, max: 30_000, currency: "INR", period: "month" }, "internship");
    assert.equal(v.status, "fail");
    assert.match(v.evidence, /at the top of INR 1,000–30,000\/month/);
  });
  it("internship stipend floor", () => {
    assert.equal(judge({ max: 60_000, currency: "INR", period: "month" }, "internship").status, "confirmed_pass");
    assert.equal(judge({ max: 10_000, currency: "INR", period: "month" }, "internship").status, "fail");
    assert.equal(judge({ min: 0, max: 0, currency: "INR", period: "month" }, "internship").status, "fail");
    assert.equal(judge({ min: 40_000, max: 70_000, currency: "INR", period: "month" }, "internship").status, "confirmed_pass"); // middle 55k
  });
  it("unknown pay falls back to company tier", () => {
    assert.equal(judge(undefined, null, "T1").status, "likely_pass");
    assert.equal(judge(undefined, null, "T2").status, "likely_pass");
    assert.equal(judge(undefined, null, "T3").status, "unknown");
    assert.equal(judge(undefined, "internship", "T2").status, "unknown");
  });
});

describe("pay the review doubts", () => {
  const cases: [string[], boolean][] = [
    [["Salary range implausible"], true],
    [["Contradictory pay line (₹150,000/month vs no stipend)"], true],
    [["Salary cap of 50 LPA likely a typo"], true],
    [["Salary figure in USD looks unreliable"], true],
    [["implausible pay"], true],
    [["Salary not listed", "Likely low pay"], false],
    [["5+ years required"], false],
    [["Unpaid (no stipend)"], false],
  ];
  for (const [flags, doubted] of cases) it(flags.join(", "), () => assert.equal(Boolean(payDoubt({ red_flags: flags })), doubted));
});

describe("pay tiers by company name", () => {
  it("ignores legal suffixes, India, .com and brackets", () => {
    assert.equal(tierKey("Microsoft India (R&D) Pvt Ltd"), "microsoft");
    assert.equal(tierKey("Amazon.com"), "amazon");
    assert.equal(tierKey("D. E. Shaw & Co."), "deshaw");
    assert.equal(tierKey("DE Shaw"), "deshaw");
    assert.equal(tierKey("Atlassian India LLP"), "atlassian");
    assert.equal(tierKey("Hewlett Packard Enterprise | HPE"), "hewlettpackardenterprise");
  });
  const lookup = tierLookup({ T1: ["Google", "Amazon", "D. E. Shaw"], T2: ["Cisco Systems", "Cisco", "Walmart Global Tech"], T3: ["Amazon Flex"] });
  it("matches listed names exactly", () => {
    assert.equal(lookup("Google LLC"), "T1");
    assert.equal(lookup("Amazon.com, Inc."), "T1");
    assert.equal(lookup("The D. E. Shaw Group"), undefined); // "group" isn't ignored; list such spellings
    assert.equal(lookup("Cisco Systems"), "T2");
    assert.equal(lookup("Walmart Global Tech India"), "T2");
    assert.equal(lookup("Amazon Flex"), "T3");
  });
  it("doesn't match a different company with a similar name", () => {
    assert.equal(lookup("Google Operations Center"), undefined);
    assert.equal(lookup("Amazonia Software"), undefined);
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

describe("duplicates", () => {
  const row = (id: number, source: string, status: string, jd = "x".repeat(100)) => ({ id, companyId: 7, title: "Backend Engineer (Fresh grad, India)", source, status, jdText: jd });
  it("keeps the company's own listing over a job-site copy", () =>
    assert.deepEqual([...findDuplicates([row(1, "linkedin", "new", "x".repeat(500)), row(2, "ashby", "new")])], [1]));
  it("keeps the copy you're already handling, so no second application is made", () => {
    assert.deepEqual([...findDuplicates([row(1, "wellfound", "applied"), row(2, "ashby", "new")])], [2]);
    assert.deepEqual([...findDuplicates([row(1, "wellfound", "dismissed"), row(2, "ashby", "new")])], [2]);
  });
  it("between two kits, keeps the company's own", () => assert.deepEqual([...findDuplicates([row(2701, "wellfound", "manual"), row(3448, "ashby", "manual")])], [2701]));
  it("leaves other titles and companies alone", () =>
    assert.equal(findDuplicates([row(1, "linkedin", "new"), { ...row(2, "ashby", "new"), title: "Frontend Engineer" }, { ...row(3, "ashby", "new"), companyId: 8 }]).size, 0));
});
