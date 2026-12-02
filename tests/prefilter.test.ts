import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadCompanies, loadFilters } from "@/lib/config";
import { detectEngagement } from "@/pipeline/engagement";
import { buildRules, locationLooksOk, prefilter } from "@/pipeline/prefilter";
import { companySlug, htmlToText, withCountry } from "@/sources/text";
import type { RawJob } from "@/sources/types";

const filters = loadFilters();
const companies = loadCompanies();
const rules = buildRules(filters, companies);
const withInternships = (on: boolean) =>
  buildRules({ ...filters, roles: { ...filters.roles, include_internships: on } }, companies);

function job(overrides: Partial<RawJob> = {}): RawJob {
  return {
    source: "test",
    sourceJobId: "1",
    company: { name: "Acme" },
    title: "Software Engineer",
    url: "https://example.com/1",
    locationRaw: "Bengaluru, India",
    jdText: "Build things.",
    postedAt: new Date(),
    ...overrides,
  };
}

describe("titles", () => {
  const keeps = ["Software Engineer", "SDE-1", "Full Stack Developer", "Frontend Engineer", "Founding Engineer", "AI Engineer", "Software Engineer II", "Software Engineer, Internal Tools"];
  const drops = ["Senior Software Engineer", "Staff Engineer", "Engineering Manager", "Software Engineer in Test", "SDET", "Software Engineer III", "Software Engineer 4", "Account Executive", "Data Analyst"];
  for (const title of keeps) it(`keeps "${title}"`, () => assert.equal(prefilter(job({ title }), rules), null));
  for (const title of drops) it(`drops "${title}"`, () => assert.equal(prefilter(job({ title }), rules), "title"));
});

describe("internships", () => {
  const on = withInternships(true);
  const off = withInternships(false);
  for (const title of ["Software Engineer, Intern", "SDE Intern", "Full Stack Developer Internship", "Intern - Frontend", "AI Intern"]) {
    it(`keeps "${title}" when internships are on`, () => assert.equal(prefilter(job({ title }), on), null));
    it(`drops "${title}" when internships are off`, () => assert.equal(prefilter(job({ title }), off), "title"));
  }
  for (const title of ["Marketing Intern", "Video Editor Intern", "HR Internship", "QA Intern"]) {
    it(`drops non-engineering "${title}" even when on`, () => assert.equal(prefilter(job({ title }), on), "title"));
  }
  it("tags internships and contracts", () => {
    assert.equal(detectEngagement({ title: "SDE Intern" }), "internship");
    assert.equal(detectEngagement({ title: "Software Engineer", tags: ["Internship"] }), "internship");
    assert.equal(detectEngagement({ title: "Software Engineer (Contract)" }), "contractor");
    assert.equal(detectEngagement({ title: "Software Engineer", tags: ["Full-time"] }), undefined);
  });
});

describe("location", () => {
  const ok = (overrides: Partial<RawJob>) => locationLooksOk(job(overrides));
  it("keeps Indian cities", () => assert.ok(ok({ locationRaw: "Gurugram, Haryana" })));
  it("keeps plain remote", () => assert.ok(ok({ locationRaw: "Remote", workplaceType: "remote" })));
  it("keeps worldwide", () => assert.ok(ok({ locationRaw: "Remote, Global" })));
  it("keeps unknown", () => assert.ok(ok({ locationRaw: "" })));
  it("drops remote limited to another country", () => assert.ok(!ok({ locationRaw: "Remote, France" })));
  it("drops remote US", () => assert.ok(!ok({ locationRaw: "Remote - US", workplaceType: "remote" })));
  it("drops onsite abroad", () => assert.ok(!ok({ locationRaw: "San Francisco, CA" })));
  it("keeps onsite abroad with visa sponsorship", () =>
    assert.ok(ok({ locationRaw: "Berlin, Germany", jdText: "Visa sponsorship is available for this role." })));
  it("uses structured restrictions when present", () => {
    assert.ok(ok({ locationRestrictions: ["India"], locationRaw: "Remote (India)" }));
    assert.ok(!ok({ locationRestrictions: ["United States"], locationRaw: "Remote (United States)" }));
  });
});

describe("experience", () => {
  it("drops postings asking for more than the stretch limit", () => assert.equal(prefilter(job({ yoe: { min: 4, max: 6 } }), rules), "experience"));
  it("keeps fresher ranges", () => assert.equal(prefilter(job({ yoe: { min: 0, max: 2 } }), rules), null));
  it("drops senior seniority labels", () => assert.equal(prefilter(job({ level: "Mid-Senior level" }), rules), "experience"));
  it("keeps entry-level labels", () => assert.equal(prefilter(job({ level: "Entry level" }), rules), null));
});

describe("other drops", () => {
  it("blocks service companies", () => assert.equal(prefilter(job({ company: { name: "Infosys Limited" } }), rules), "blocked_company"));
  it("does not block lookalike names", () => assert.equal(prefilter(job({ company: { name: "Eyeglass Co" } }), rules), null));
  it("drops agency postings", () =>
    assert.equal(prefilter(job({ jdText: "We are hiring on behalf of our client, a fintech." }), rules), "agency"));
  it("keeps product companies that mention clients", () =>
    assert.equal(prefilter(job({ jdText: "Our clients include Fortune 500 banks." }), rules), null));
  it("drops agencies by name", () => {
    for (const name of ["HuntingCube", "TalentRabbit", "PradeepIT Consulting Services Pvt Ltd", "MediNex Workforce", "Viraaj HR Solutions Private Limited", "TAJ PLACEMENT SERVICES", "MaSotech Recruitment (RPO)", "Agno Talents", "Manpowergroup Services India"])
      assert.equal(prefilter(job({ company: { name } }), rules), "agency", name);
  });
  it("keeps product companies with agency-like words in their name", () => {
    for (const name of ["Recruiterflow", "Keka HR", "Talentica Software", "Peoplebox", "Hiration"])
      assert.equal(prefilter(job({ company: { name } }), rules), null, name);
  });
  it("drops 'hiring for a leading ...' and keeps a company's own 'on behalf of' wording", () => {
    assert.equal(prefilter(job({ jdText: "We are hiring for a leading fintech in Bengaluru." }), rules), "agency");
    assert.equal(prefilter(job({ jdText: "Our client is a Series B SaaS startup." }), rules), "agency");
    assert.equal(prefilter(job({ jdText: "PayPal collects this data on behalf of its subsidiaries." }), rules), null);
    assert.equal(prefilter(job({ jdText: "We help solve problems for our clients across 40 countries." }), rules), null);
  });
  it("drops stale aggregator postings", () => assert.equal(prefilter(job({ postedAt: new Date(Date.now() - 90 * 86_400_000) }), rules), "stale"));
  it("keeps old postings still listed on a company's ATS board", () =>
    assert.equal(
      prefilter(job({ company: { name: "Acme", atsType: "greenhouse", atsToken: "acme" }, postedAt: new Date(Date.now() - 90 * 86_400_000) }), rules),
      null,
    ));
});

describe("text helpers", () => {
  it("decodes entity-escaped HTML", () =>
    assert.equal(htmlToText("&lt;p&gt;Hi&amp;nbsp;there&lt;/p&gt;&lt;ul&gt;&lt;li&gt;A&lt;/li&gt;&lt;li&gt;B&lt;/li&gt;&lt;/ul&gt;"), "Hi there\n• A\n• B"));
  it("makes the country explicit for single-country sources", () => {
    assert.equal(withCountry("Gorakhpur", "India"), "Gorakhpur, India");
    assert.equal(withCountry("Pune, India", "India"), "Pune, India");
    assert.equal(withCountry(null, "India"), "India");
    assert.ok(locationLooksOk(job({ locationRaw: withCountry("Vapi", "India") })));
  });
  it("normalizes company names", () => {
    assert.equal(companySlug("Supabase, Inc."), "supabase");
    assert.equal(companySlug("Café Labs Pvt. Ltd."), "cafe-labs");
  });
});

describe("the roles you asked to be searched", () => {
  const wanted = [
    "Full Stack Engineer", "Software Engineer (Full Stack)", "Product Engineer", "AI Engineer", "Applied AI Engineer", "LLM Engineer",
    "GenAI Engineer", "Gen AI Engineer", "AI Product Engineer", "Full Stack AI Engineer", "Founding Engineer (AI)", "SDE-1", "Software Engineer I",
    "Software Development Engineer", "Backend Engineer", "Python Developer (FastAPI)", "Node.js Engineer", "Frontend Engineer", "React Developer",
    "UI Engineer", "Forward Deployed Engineer", "Solutions Engineer (AI)", "AI Implementation Engineer", "AI Evaluation Engineer",
    "LLM Quality Engineer", "AI Reliability Engineer", "Founding Engineer", "Generalist Software Engineer", "Early-stage Engineer",
  ];
  for (const title of wanted) it(`keeps "${title}"`, () => assert.equal(prefilter(job({ title }), rules), null));
  it("still drops senior and non-engineering versions", () => {
    for (const title of ["Senior AI Engineer", "Lead LLM Engineer", "AI Engineering Manager", "Solutions Engineer", "Staff Founding Engineer", "QA Engineer (AI)"])
      assert.equal(prefilter(job({ title }), rules), "title", title);
  });
});
