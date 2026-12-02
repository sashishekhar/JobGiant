import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Profile } from "@/lib/config";
import { factsText, followupEmail, frameEmail, lintEmail, OPT_OUT, stripFrame } from "@/outreach/compose";
import { contactRank, foundInIndia, pickContacts, placesFor, trustedAddress } from "@/outreach/people";
import { asksWanted, isReferralCompany, NO_ASKS, referralRank } from "@/outreach/referral";

const profile = {
  name: "Test Candidate",
  email: "candidate@example.com",
  links: { linkedin: "https://www.linkedin.com/in/test", github: "https://github.com/test", portfolio: "https://test.dev" },
} as unknown as Profile;

describe("who to email", () => {
  const cases: [string | null, number | null][] = [
    ["CTO", 1],
    ["Chief Technology Officer", 1],
    ["VP of Engineering", 1],
    ["Engineering Manager", 1],
    ["Head of Engineering", 1],
    ["Co-founder & CEO", 2],
    ["Founder", 2],
    ["Talent Acquisition Lead", 3],
    ["Head of People", 3],
    ["HR Manager", 3],
    ["Senior Software Engineer", null],
    ["Founding Engineer", null],
    ["Head of Marketing", null],
    [null, null],
  ];
  for (const [role, rank] of cases) it(`${role ?? "no title"} → ${rank ?? "skip"}`, () => assert.equal(contactRank(role), rank));

  it("ranks Hunter results: leaders first, no generic or invalid addresses", () => {
    const picked = pickContacts([
      { value: "hello@acme.dev", type: "generic", confidence: 99, position: "CEO" },
      { value: "bad@acme.dev", type: "personal", confidence: 90, position: "CTO", verification: { status: "invalid" } },
      { value: "dev@acme.dev", type: "personal", confidence: 99, first_name: "Dev", last_name: "One", position: "Software Engineer" },
      { value: "Asha@acme.dev", type: "personal", confidence: 95, first_name: "Asha", last_name: "Rao", position: "Co-founder", verification: { status: "valid" } },
      { value: "ravi@acme.dev", type: "personal", confidence: 70, first_name: "Ravi", last_name: "K", position: "CTO", verification: { status: "accept_all" } },
    ]);
    assert.deepEqual(
      picked.map((c) => [c.email, c.rank, c.verification]),
      [
        ["ravi@acme.dev", 1, "catch_all"],
        ["asha@acme.dev", 2, "verified"],
      ],
    );
    assert.equal(picked[1]!.name, "Asha Rao");
  });

  it("only sends without review to addresses that are public, verified or high-confidence", () => {
    assert.ok(trustedAddress({ method: "public", verification: null, confidence: null }));
    assert.ok(trustedAddress({ method: "hunter", verification: "verified", confidence: 60 }));
    assert.ok(trustedAddress({ method: "hunter", verification: "unknown", confidence: 92 }));
    assert.ok(!trustedAddress({ method: "hunter", verification: "catch_all", confidence: 70 }));
  });
});

describe("email drafts", () => {
  const source = "Company: Acme\n- Recent funding: Series A round of $12M (October 2026)\nGymLog AI, 6 active users, graduated 2026, SDE-1";
  const good = {
    subject: "SDE-1 interest after Acme's Series A",
    body:
      "Congrats on the Series A. Acme's work on developer tooling caught my eye because I build in the same space.\n\n" +
      "I recently shipped GymLog AI, a Next.js and Prisma app with real users, and I handle the whole stack from schema to deploy.\n\n" +
      "Are you hiring an SDE-1 this quarter? I'd be glad to share my resume or take on a short take-home.",
  };

  it("passes a clean draft", () => assert.deepEqual(lintEmail(good, source, "Acme"), []));

  it("catches invented numbers", () => {
    const d = { ...good, body: good.body.replace("with real users", "with 500 users") };
    assert.match(lintEmail(d, source, "Acme").join(), /numbers not in the facts: 500/);
  });

  it("allows numbers that are in the facts", () => {
    const d = { ...good, body: good.body.replace("Congrats on the Series A.", "Congrats on the $12M Series A.") };
    assert.deepEqual(lintEmail(d, source, "Acme"), []);
  });

  it("catches clichés, exclamation marks, placeholders and length", () => {
    assert.match(lintEmail({ ...good, body: `I hope this email finds you well. ${good.body}` }, source, "Acme").join(), /cliché/);
    assert.match(lintEmail({ ...good, body: `${good.body} Thanks!` }, source, "Acme").join(), /exclamation/);
    assert.match(lintEmail({ ...good, body: `${good.body} [Your Name]` }, source, "Acme").join(), /placeholder/);
    assert.match(lintEmail({ ...good, body: "Are you hiring at Acme?" }, source, "Acme").join(), /words/);
  });

  it("catches a draft that never names the company", () => {
    const d = { subject: "SDE-1 interest", body: good.body.replaceAll("Acme's", "your") };
    assert.match(lintEmail(d, source, "Acme").join(), /never names the company/);
  });

  it("strips a greeting and sign-off Claude added anyway", () => {
    assert.equal(stripFrame("Hi Priya,\n\nFirst line.\n\nSecond line.\n\nBest,\nTest Candidate"), "First line.\n\nSecond line.");
    assert.equal(stripFrame("First line.\nSecond line."), "First line.\nSecond line.");
  });

  it("frames the email with greeting, opt-out and signature", () => {
    const mail = frameEmail("Middle.", { firstName: "Priya", company: "Acme", profile });
    assert.ok(mail.startsWith("Hi Priya,\n\nMiddle.\n\n"));
    assert.ok(mail.includes(OPT_OUT));
    assert.ok(mail.endsWith("Thanks,\nTest Candidate\nhttps://test.dev · GitHub: https://github.com/test · LinkedIn: https://www.linkedin.com/in/test"));
    assert.ok(frameEmail("Middle.", { firstName: null, company: "Hevo Data", profile }).startsWith("Hi Hevo Data team,"));
  });

  it("writes a short follow-up that quotes the first email", () => {
    const original = { sentAt: new Date("2026-10-20T05:00:00Z"), body: "Hi Priya,\n\nFirst email.\n\nThanks" };
    const f = followupEmail({ firstName: "Priya", company: "Acme", profile, original });
    const [mine, quote] = f.split("\n\nOn 20 Oct 2026, I wrote:\n");
    assert.ok(mine!.startsWith("Hi Priya,") && mine!.includes("Acme") && mine!.split(/\s+/).length < 80);
    assert.equal(quote, "> Hi Priya,\n>\n> First email.\n>\n> Thanks");
  });

  it("tells Claude whether the candidate applied to the linked job", () => {
    const facts = { company: "Acme", about: [], contactRole: "CTO", job: { title: "SDE I", url: "https://jobs.example/1", whyYou: null, applied: true } };
    assert.match(factsText(facts), /has applied/);
    assert.match(factsText({ ...facts, job: { ...facts.job, applied: false } }), /is applying/);
    assert.match(factsText({ ...facts, job: null }), /No specific job/);
  });
});

describe("referrals", () => {
  const cfg = { enabled: true, pay_tiers: ["T1", "T2"] as ("T1" | "T2" | "T3")[], min_team_size: 500, hold_days: 5, first_wave: 3, next_wave: 2, next_wave_after_days: 5, max_asks_per_job: 5 };

  it("asks for referrals at big companies only", () => {
    assert.ok(isReferralCompany({ payTier: "T1", teamSize: null }, cfg));
    assert.ok(isReferralCompany({ payTier: null, teamSize: 2000 }, cfg));
    assert.ok(!isReferralCompany({ payTier: "T3", teamSize: 40 }, cfg));
    assert.ok(!isReferralCompany({ payTier: null, teamSize: null }, cfg));
    assert.ok(!isReferralCompany({ payTier: "T1", teamSize: 5000 }, { ...cfg, enabled: false }));
  });

  const cases: [string | null, number | null][] = [
    ["Software Engineer", 1],
    ["Senior Backend Engineer", 1],
    ["SDE II", 1],
    ["Member of Technical Staff", 1],
    ["Staff Software Engineer, Platform", 1],
    ["Engineering Manager", 2],
    ["Tech Lead", 2],
    ["CTO", null],
    ["VP of Engineering", null],
    ["Director of Engineering", null],
    ["Co-founder", null],
    ["Technical Recruiter", null],
    ["Software Engineering Intern", null],
    ["Sales Engineer", null],
    ["Product Designer", null],
    [null, null],
  ];
  for (const [role, rank] of cases) it(`${role ?? "no title"} → ${rank ?? "skip"}`, () => assert.equal(referralRank(role), rank));

  it("picks engineers from Hunter results for a referral ask", () => {
    const picked = pickContacts(
      [
        { value: "cto@big.com", type: "personal", confidence: 99, position: "CTO" },
        { value: "em@big.com", type: "personal", confidence: 95, position: "Engineering Manager" },
        { value: "dev@big.com", type: "personal", confidence: 80, first_name: "Dev", last_name: "S", position: "Software Engineer" },
      ],
      3,
      "referral",
    );
    assert.deepEqual(
      picked.map((c) => [c.email, c.rank]),
      [
        ["dev@big.com", 1],
        ["em@big.com", 2],
      ],
    );
  });

  it("a referral draft has to actually ask for one", () => {
    const source = "Company: Big\nSpecific job: Backend Engineer";
    const d = {
      subject: "Referral for the Backend Engineer role",
      body:
        "I'm about to apply for the Backend Engineer role at Big and wanted to reach out to someone on the engineering side first.\n\n" +
        "I built GymLog AI, a Next.js and Postgres app with a typed API layer and background jobs, which lines up with the role's focus on APIs.\n\n" +
        "Would you be comfortable referring me? I can send my resume and a two-line summary to paste into the form.",
    };
    assert.deepEqual(lintEmail(d, source, "Big", "referral"), []);
    const noAsk = { ...d, body: d.body.replace("Would you be comfortable referring me?", "Would you be open to a quick chat?") };
    assert.match(lintEmail(noAsk, source, "Big", "referral").join(), /never actually asks/);
  });

  it("puts the job link in a referral email and its follow-up talks about the role", () => {
    const body = frameEmail("Middle.", { firstName: "Dev", company: "Big", profile, job: { title: "Backend Engineer", url: "https://big.com/jobs/1" } });
    assert.match(body, /The role: Backend Engineer, https:\/\/big\.com\/jobs\/1/);
    const f = followupEmail({ firstName: "Dev", company: "Big", profile, original: { sentAt: new Date("2026-11-01"), body }, referralFor: "Backend Engineer" });
    assert.match(f, /about the Backend Engineer role at Big/);
    assert.match(f, /referring me/);
  });
});

describe("where to look for contacts", () => {
  it("the job's city first, then anywhere in India", () => {
    assert.deepEqual(placesFor("Hyderabad, Telangana, India"), [{ country: "IN", city: "Hyderabad" }, { country: "IN" }]);
    assert.deepEqual(placesFor("Bangalore, India")[0], { country: "IN", city: "Bengaluru" });
  });
  it("reads state codes that job sites use for cities", () => {
    assert.equal(placesFor("KA, India")[0]?.city, "Bengaluru");
    assert.equal(placesFor("TS, India")[0]?.city, "Hyderabad");
  });
  it("falls back to India when no city is named", () => assert.deepEqual(placesFor("Remote, India"), [{ country: "IN" }]));
  it("only trusts contacts found by a search limited to India", () => {
    assert.equal(foundInIndia("hunter.io · Bengaluru, IN"), true);
    assert.equal(foundInIndia("hunter.io · IN"), true);
    assert.equal(foundInIndia("hunter.io"), false, "found before location search: unknown");
    assert.equal(foundInIndia(null), false);
  });
});

describe("referral asks in waves", () => {
  const cfg = { enabled: true, pay_tiers: ["T1", "T2"] as ("T1" | "T2" | "T3")[], min_team_size: 500, hold_days: 5, first_wave: 3, next_wave: 2, next_wave_after_days: 5, max_asks_per_job: 5 };
  const now = new Date("2026-12-10T12:00:00Z");
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);
  it("starts with three people", () => assert.equal(asksWanted(NO_ASKS, cfg, now), 3));
  it("waits while the last wave is still unsent", () => assert.equal(asksWanted({ asked: 3, unsent: 1, answered: false, lastSentAt: daysAgo(9) }, cfg, now), 0));
  it("asks two more when nobody answered five days after you sent", () => {
    assert.equal(asksWanted({ asked: 3, unsent: 0, answered: false, lastSentAt: daysAgo(4) }, cfg, now), 0);
    assert.equal(asksWanted({ asked: 3, unsent: 0, answered: false, lastSentAt: daysAgo(5) }, cfg, now), 2);
  });
  it("tops up a job that was asked about once before waves existed", () => assert.equal(asksWanted({ asked: 1, unsent: 0, answered: false, lastSentAt: daysAgo(12) }, cfg, now), 2));
  it("stops at five people, or as soon as someone answers", () => {
    assert.equal(asksWanted({ asked: 5, unsent: 0, answered: false, lastSentAt: daysAgo(30) }, cfg, now), 0);
    assert.equal(asksWanted({ asked: 3, unsent: 0, answered: true, lastSentAt: daysAgo(30) }, cfg, now), 0);
  });
});
