import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Profile } from "@/lib/config";
import { classifyReply, factsText, followupEmail, frameEmail, lintEmail, OPT_OUT, stripFrame } from "@/outreach/compose";
import { buildRaw } from "@/outreach/gmail";
import { contactRank, pickContacts, trustedAddress } from "@/outreach/people";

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

  it("writes a short follow-up", () => {
    const f = followupEmail({ firstName: "Priya", company: "Acme", profile });
    assert.ok(f.startsWith("Hi Priya,") && f.includes("Acme") && f.split(/\s+/).length < 80);
  });

  it("tells Claude whether the candidate applied to the linked job", () => {
    const facts = { company: "Acme", about: [], contactRole: "CTO", job: { title: "SDE I", url: "https://jobs.example/1", whyYou: null, applied: true } };
    assert.match(factsText(facts), /has applied/);
    assert.match(factsText({ ...facts, job: { ...facts.job, applied: false } }), /is applying/);
    assert.match(factsText({ ...facts, job: null }), /No specific job/);
  });
});

describe("replies", () => {
  it("spots bounces", () => assert.equal(classifyReply("Mail Delivery Subsystem <mailer-daemon@googlemail.com>", "Address not found"), "bounced"));
  for (const text of ["No thanks.", "Not interested at the moment", "no", "Please remove me from your list", "Unsubscribe"]) {
    it(`"${text}" → opted out`, () => assert.equal(classifyReply("Asha <asha@acme.dev>", text), "opted_out"));
  }
  for (const text of ["Sure, can you send your resume?", "No worries, let's talk Thursday", "Thanks! On Mon, 20 Oct 2026 at 10:00 Test Candidate wrote: a one-word \"no\" is completely fine"]) {
    it(`"${text.slice(0, 30)}" → replied`, () => assert.equal(classifyReply("Asha <asha@acme.dev>", text), "replied"));
  }
});

describe("gmail message", () => {
  const decode = (raw: string) => Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");

  it("builds a UTF-8 plain-text message", () => {
    const msg = decode(buildRaw({ to: "asha@acme.dev", subject: "SDE-1 — Acme", body: "Hi Asha,\n\n₹ fine." }));
    const [head, body] = msg.split("\r\n\r\n");
    assert.match(head!, /^To: asha@acme\.dev\r\nSubject: =\?UTF-8\?B\?/);
    assert.match(head!, /Content-Type: text\/plain; charset=UTF-8/);
    assert.equal(Buffer.from(body!.replace(/\r\n/g, ""), "base64").toString("utf8"), "Hi Asha,\r\n\r\n₹ fine.");
  });

  it("threads follow-ups", () => {
    const msg = decode(buildRaw({ to: "a@b.co", subject: "Re: Hello", body: "x", inReplyTo: "<abc@mail.gmail.com>" }));
    assert.match(msg, /In-Reply-To: <abc@mail\.gmail\.com>\r\nReferences: <abc@mail\.gmail\.com>/);
    assert.match(msg, /Subject: Re: Hello\r\n/);
  });
});
