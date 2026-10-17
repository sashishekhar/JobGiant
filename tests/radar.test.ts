import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { careersLinks, domainOf, findBoard } from "@/radar/detect";
import { radarScore } from "@/radar/score";
import { isFundingNews, keepYc } from "@/radar/sources";

describe("funding headlines", () => {
  const yes = [
    "Exclusive: Battery Smart tops up Series C round with $10 Mn",
    "Former Flipkart Exec Anil Goteti's Scapia Raises $9 Mn In Seed Funding",
    "Daily Indian Funding Roundup & Key News - 16 October 2026: RapidCanvas Raises $29 Million",
    "Funding and acquisitions in Indian startups this week [Oct 12- Oct 17]",
    "Boldfit bags Rs 400 Cr in Series B",
  ];
  const no = [
    "Ixigo posts Rs 63 Cr profit in Q2 FY27 on the back of FreshBus exit",
    "Burma Burma parent Hunger Pangs files DRHP for Rs 150 Cr fresh issue",
    "Cult.fit gets SEBI nod for proposed IPO",
    "5 Non-fiction books you must read before 2026 ends",
  ];
  for (const t of yes) it(`keeps "${t.slice(0, 50)}"`, () => assert.ok(isFundingNews(t)));
  for (const t of no) it(`skips "${t.slice(0, 50)}"`, () => assert.ok(!isFundingNews(t)));
});

describe("job board detection", () => {
  it("finds boards linked or embedded on a page", () => {
    assert.deepEqual(findBoard('<a href="https://jobs.ashbyhq.com/supabase">Jobs</a>'), { type: "ashby", token: "supabase" });
    assert.deepEqual(findBoard('<script src="https://boards.greenhouse.io/embed/job_board/js?for=razorpaysoftwareprivatelimited"></script>'), { type: "greenhouse", token: "razorpaysoftwareprivatelimited" });
    assert.deepEqual(findBoard('<a href="https://jobs.lever.co/hevodata/abc">x</a>'), { type: "lever", token: "hevodata" });
    assert.deepEqual(findBoard('<a href="https://acme.keka.com/careers">Careers</a>'), { type: "keka", token: "acme" });
    assert.equal(findBoard("<p>no jobs here</p>"), null);
  });
  it("prefers a board we can fetch over others on the same page", () => {
    assert.equal(findBoard('<a href="https://wellfound.com/company/acme">W</a> <a href="https://jobs.lever.co/acme">L</a>')!.type, "lever");
  });
  it("ignores path words that aren't company tokens", () => assert.equal(findBoard('<a href="https://boards.greenhouse.io/embed">x</a>'), null));
  it("finds careers links", () =>
    assert.deepEqual(careersLinks('<a href="/careers">Careers</a><a href="/blog">Blog</a><a href="https://x.com/jobs">Join us</a>', "https://acme.com"), [
      "https://acme.com/careers",
      "https://x.com/jobs",
    ]));
  it("normalizes domains", () => {
    assert.equal(domainOf("https://www.RapidCanvas.ai/about"), "rapidcanvas.ai");
    assert.equal(domainOf("clueso.io"), "clueso.io");
  });
});

describe("YC filter", () => {
  const base = { slug: "x", name: "X", website: "https://x.com", isHiring: true, status: "Active", team_size: 10 };
  it("keeps India and fully remote", () => {
    assert.ok(keepYc({ ...base, regions: ["India"] }));
    assert.ok(keepYc({ ...base, regions: ["Fully Remote"] }));
  });
  it("skips US-only, tiny or inactive", () => {
    assert.ok(!keepYc({ ...base, regions: ["United States of America"] }));
    assert.ok(!keepYc({ ...base, regions: ["India"], team_size: 2 }));
    assert.ok(!keepYc({ ...base, regions: ["India"], status: "Inactive" }));
  });
});

describe("radar score", () => {
  const c = { lastRoundDate: null, fundingStage: null, lastRoundUsdM: null, atsType: null, indiaPresence: null, remotePolicy: null, discoveredVia: "yc" };
  it("rewards recent funding and a fetchable board", () => {
    const fresh = radarScore({ ...c, lastRoundDate: new Date(), fundingStage: "series_b", lastRoundUsdM: 29, atsType: "ashby", indiaPresence: true });
    const stale = radarScore(c);
    assert.ok(fresh > 80 && stale < 10, `${fresh} / ${stale}`);
  });
});
