import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { parseAshby } from "@/sources/ats/ashby";
import { parseAmazon } from "@/sources/careers/amazon";
import { parseAtlassian } from "@/sources/careers/atlassian";
import { googleData, parseGoogle } from "@/sources/careers/google";
import { parseWorkdayJob, workdayApi } from "@/sources/careers/workday";
import { isDue, parseFeed, parseLinkedIn } from "@/sources/boards/apify";
import { parseGreenhouse } from "@/sources/ats/greenhouse";
import { parseLever } from "@/sources/ats/lever";
import { parseHimalayas } from "@/sources/boards/himalayas";
import { parseJobicy } from "@/sources/boards/jobicy";
import { parseExperienceRange, parseJobSpy } from "@/sources/boards/jobspy";
import { parseRemoteOk } from "@/sources/boards/remoteok";
import { parseRemotive } from "@/sources/boards/remotive";
import { parseWwr } from "@/sources/boards/wwr";
import type { RawJob } from "@/sources/types";

// Fixtures are real API responses (trimmed), so these catch format changes in our parsers.
const fixture = (name: string) => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const json = (name: string) => JSON.parse(fixture(name));

function assertWellFormed(jobs: RawJob[], source: string) {
  assert.ok(jobs.length > 0, `${source}: no jobs parsed`);
  for (const j of jobs) {
    assert.equal(j.source, source);
    assert.ok(j.sourceJobId, "sourceJobId");
    assert.ok(j.title && j.title === j.title.trim(), "title");
    assert.ok(j.company.name, "company name");
    assert.match(j.url, /^https?:\/\//, "url");
    assert.equal(typeof j.locationRaw, "string");
    assert.ok(j.jdText.length > 50, "description text");
    assert.doesNotMatch(j.jdText, /<\/?(p|div|li|ul|br|strong)\b/i, "description still contains HTML tags");
    if (j.postedAt) assert.ok(!Number.isNaN(j.postedAt.getTime()), "postedAt");
  }
}

describe("ATS parsers", () => {
  it("greenhouse", () => {
    const jobs = parseGreenhouse(json("greenhouse.json"), "gitlab", "GitLab");
    assertWellFormed(jobs, "greenhouse");
    assert.equal(jobs[0]!.company.atsToken, "gitlab");
  });
  it("lever", () => assertWellFormed(parseLever(json("lever.json"), "zeta", "Zeta"), "lever"));
  it("ashby", () => assertWellFormed(parseAshby(json("ashby.json"), "supabase", "Supabase"), "ashby"));
});

describe("job board parsers", () => {
  it("himalayas", () => {
    const jobs = parseHimalayas(json("himalayas.json"));
    assertWellFormed(jobs, "himalayas");
    assert.ok(jobs.every((j) => j.workplaceType === "remote"));
  });
  it("remoteok skips the legal notice", () => {
    const data = json("remoteok.json");
    const jobs = parseRemoteOk(data);
    assertWellFormed(jobs, "remoteok");
    assert.equal(jobs.length, data.length - 1);
  });
  it("remotive", () => assertWellFormed(parseRemotive(json("remotive.json")), "remotive"));
  it("jobicy", () => assertWellFormed(parseJobicy(json("jobicy.json")), "jobicy"));
  it("wwr splits 'Company: Role' titles", () => {
    const jobs = parseWwr(fixture("wwr.xml"));
    assertWellFormed(jobs, "wwr");
    assert.ok(jobs.every((j) => !j.title.includes(": ") || j.company.name !== "Unknown"));
  });
});

describe("jobspy (LinkedIn / Indeed / Naukri / Glassdoor)", () => {
  const jobs = parseJobSpy(json("jobspy.json"));
  it("keeps each site as the source", () => {
    assert.ok(jobs.length > 0);
    for (const j of jobs) assert.ok(["linkedin", "indeed", "naukri", "glassdoor"].includes(j.source), j.source);
  });
  it("produces usable jobs", () => {
    for (const j of jobs) {
      assert.ok(j.title && j.url && j.sourceJobId);
      assert.ok(j.jdText.length > 0, `${j.source} has no text at all`);
    }
  });
  it("parses Naukri experience ranges", () => {
    assert.deepEqual(parseExperienceRange("0-2 Yrs"), { min: 0, max: 2 });
    assert.deepEqual(parseExperienceRange("3+ Yrs"), { min: 3 });
    assert.deepEqual(parseExperienceRange("Fresher"), { min: 0, max: 0 });
    assert.equal(parseExperienceRange(null), undefined);
  });
});

describe("apify India jobs feed (Wellfound / Hirist / Internshala)", () => {
  const jobs = parseFeed(json("apify-feed.json"));
  it("parses rows with the board as source", () => {
    assert.ok(jobs.length > 0);
    for (const j of jobs) {
      assert.ok(["wellfound", "hirist", "internshala"].includes(j.source), j.source);
      assert.ok(j.sourceJobId && j.title && j.company.name);
      assert.match(j.url, /^https:\/\//);
      assert.doesNotMatch(j.jdText, /<\/?(p|div|li|ul|br)\b/i);
    }
  });
  it("names Internshala internships explicitly and reads monthly stipends", () => {
    const interns = jobs.filter((j) => j.source === "internshala");
    assert.ok(interns.length > 0);
    for (const j of interns) {
      assert.match(j.title, /intern/i);
      assert.ok(j.tags?.includes("Internship"));
      if (j.salary?.min) assert.equal(j.salary.period, "month");
    }
  });
  it("reads Wellfound salaries as yearly", () => {
    const wf = jobs.find((j) => j.source === "wellfound" && j.salary?.max);
    if (wf) assert.equal(wf.salary?.period, "year");
  });
});

describe("apify LinkedIn actor", () => {
  const raw = json("apify-linkedin.json");
  const jobs = parseLinkedIn(raw);
  it("uses JobSpy's id format so both sources update the same job", () => {
    assert.ok(jobs.length > 0);
    for (const j of jobs) {
      assert.equal(j.source, "linkedin");
      assert.match(j.sourceJobId, /^li-\d+$/);
      assert.match(j.url, /^https:\/\/www\.linkedin\.com\/jobs\/view\/\d+$/);
      assert.ok(j.jdText.length > 50);
    }
  });
  it("skips rows the actor flagged (recruiting agencies)", () => {
    const flagged = raw.filter((r: { dynamicFilterMatch?: boolean }) => r.dynamicFilterMatch === false).length;
    assert.equal(jobs.length, raw.length - flagged);
  });
  it("carries seniority and years asked for the experience rule", () => {
    assert.ok(jobs.some((j) => j.level));
    for (const j of jobs) if (j.yoe) assert.ok(Number.isFinite(j.yoe.min));
  });
});

describe("apify schedule", () => {
  const at = (iso: string) => new Date(iso);
  it("runs a never-run search right away", () => assert.equal(isDue(undefined, 3, at("2026-11-15T17:10:00Z")), true));
  it("counts every_days from the last success, with slack for late starts", () => {
    assert.equal(isDue("2026-11-12T22:40:00Z", 3, at("2026-11-15T17:10:00Z")), true, "2.8 days later counts as 3");
    assert.equal(isDue("2026-11-12T22:40:00Z", 3, at("2026-11-14T22:40:00Z")), false);
    assert.equal(isDue("2026-11-14T17:10:00Z", 1, at("2026-11-15T17:10:00Z")), true);
    assert.equal(isDue("2026-11-15T17:10:00Z", 1, at("2026-11-15T20:00:00Z")), false, "a manual run the same evening doesn't repeat it");
  });
  it("catches up after a skipped night instead of waiting another full cycle", () =>
    assert.equal(isDue("2026-11-06T22:00:00Z", 3, at("2026-11-10T00:39:00Z")), true));
});

describe("careers sites", () => {
  it("workday: reads a posting with its full description", () => {
    const j = parseWorkdayJob(json("workday-job.json"), "PayPal", "paypal");
    assert.equal(j.source, "workday");
    assert.match(j.sourceJobId, /^paypal:/);
    assert.match(j.locationRaw, /India/);
    assert.ok(j.jdText.length > 500);
    assert.ok(j.postedAt);
    assert.match(j.url, /^https:\/\//);
  });
  it("workday: finds the API from the careers site address", () => {
    assert.equal(workdayApi("https://paypal.wd1.myworkdayjobs.com/jobs"), "https://paypal.wd1.myworkdayjobs.com/wday/cxs/paypal/jobs");
    assert.equal(
      workdayApi("https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite"),
      "https://nvidia.wd5.myworkdayjobs.com/wday/cxs/nvidia/NVIDIAExternalCareerSite",
    );
  });
  it("amazon: India postings with qualifications in the description", () => {
    const jobs = parseAmazon(json("amazon.json"));
    assert.equal(jobs.length, 2);
    for (const j of jobs) {
      assert.match(j.locationRaw, /India/);
      assert.match(j.url, /^https:\/\/www\.amazon\.jobs\/en\/jobs\/\d+/);
      assert.match(j.jdText, /Basic qualifications/);
      assert.ok(j.postedAt);
    }
  });
  it("google: reads the jobs embedded in the results page", () => {
    const data = googleData(fixture("google-results.html"));
    const jobs = parseGoogle(data.jobs, "Google");
    assert.equal(jobs.length, 2);
    for (const j of jobs) {
      assert.ok(j.title);
      assert.match(j.locationRaw, /India/);
      assert.match(j.url, /\/jobs\/results\/\d+$/);
      assert.match(j.jdText, /Qualifications/);
      assert.ok(j.postedAt && j.postedAt.getFullYear() > 2020);
    }
  });
  it("google: a changed page is an error, not an empty result", () => assert.throws(() => googleData("<html></html>")));
  it("atlassian: every listing, India ones marked as India", () => {
    const jobs = parseAtlassian(json("atlassian.json"));
    assert.equal(jobs.length, 3);
    assert.equal(jobs.filter((j) => /India/.test(j.locationRaw)).length, 2);
    assert.ok(jobs.every((j) => j.jdText.length > 200 && j.postedAt));
  });
});
