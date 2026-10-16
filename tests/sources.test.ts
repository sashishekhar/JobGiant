import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { parseAshby } from "@/sources/ats/ashby";
import { parseGreenhouse } from "@/sources/ats/greenhouse";
import { parseLever } from "@/sources/ats/lever";
import { parseHimalayas } from "@/sources/boards/himalayas";
import { parseJobicy } from "@/sources/boards/jobicy";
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
