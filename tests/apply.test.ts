import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { answerKey, resolveAnswers, type AnswerContext } from "@/apply/answers";
import { parseAshby, parseGreenhouse, parseLever } from "@/apply/forms";
import { chooseImmediate, chooseRange, chooseYesNo } from "@/apply/options";
import { pickPosting } from "@/apply/board-match";
import { numberOnly } from "@/apply/fill";
import { jdSimilarity, placeMatch, titleSimilarity } from "@/sources/match";
import { formUrl, targetFromUrl } from "@/apply/targets";
import type { FilledAnswer, FormQuestion } from "@/apply/types";
import type { RawJob } from "@/sources/types";
import type { Profile } from "@/lib/config";
import { MasterResumeSchema } from "@/resume/master";

// Real forms, saved from the live ATSs.
const fixture = (n: string) => fs.readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8");
const rubrik = parseGreenhouse(JSON.parse(fixture("gh-questions-rubrik.json")));
const stripe = parseGreenhouse(JSON.parse(fixture("gh-questions-stripe.json")));
const hevo = parseLever(fixture("lever-form-hevo.html"));
const supabase = parseAshby(JSON.parse(fixture("ashby-form.json")));

const profile = {
  name: "Asha Kumar",
  email: "asha@example.com",
  phone: "+91 90000 00000",
  location: "Bengaluru, Karnataka, India",
  links: { linkedin: "https://www.linkedin.com/in/asha/", github: "https://github.com/asha", portfolio: "https://asha.dev" },
  education: { degree: "B.Tech", branch: "Electrical Engineering", college: "Some Institute of Technology", graduation: "2026-06" },
  answers: {
    years_of_experience: 0,
    notice_period: "Immediate joiner",
    current_ctc: "Not applicable",
    expected_ctc_inr_lpa: 20,
    expected_ctc_text: "Negotiable (₹20 LPA+ base)",
    authorized_to_work_in_india: true,
    requires_sponsorship_outside_india: true,
    willing_to_relocate: "Yes",
    how_did_you_hear: "Company careers page",
    eeo_preference: "Prefer not to say",
    graduation_year: 2026,
  },
} as unknown as Profile;

const master = MasterResumeSchema.parse({
  summaries: [{ id: "d", text: "Dev." }],
  skills: [{ label: "Frontend", items: ["React.js"] }],
  experience: [{ id: "f", company: "Freelance", position: "Full-Stack Developer", start: "2024-01", end: "present", bullets: [{ id: "f1", text: "Built sites." }] }],
  education: [{ institution: "Some Institute of Technology", area: "EE", degree: "B.Tech", dates: "2022 – 2026", score: "CGPA: 7.6" }],
});

const ctx = (over: Partial<AnswerContext> = {}): AnswerContext => ({
  profile,
  master,
  company: "Rubrik",
  tier: "C",
  engagement: null,
  source: "greenhouse",
  approved: new Map(),
  ctcToBaseRatio: 0.8,
  internStipendFloor: 50_000,
  ...over,
});

const byLabel = (answers: FilledAnswer[], re: RegExp) => answers.find((a) => re.test(a.label))!;

describe("targets", () => {
  it("recognizes ATS links found on job boards", () => {
    assert.deepEqual(targetFromUrl("https://job-boards.greenhouse.io/stripe/jobs/8031833"), { type: "greenhouse", board: "stripe", postingId: "8031833" });
    assert.deepEqual(targetFromUrl("https://boards.greenhouse.io/rubrik/jobs/8258200?gh_src=x"), { type: "greenhouse", board: "rubrik", postingId: "8258200" });
    assert.equal(targetFromUrl("https://jobs.lever.co/hevodata/53987105-3d28-42b1-9132-3672abcef2aa/apply")?.type, "lever");
    assert.equal(targetFromUrl("https://jobs.ashbyhq.com/supabase/0371342b-5cb8-487b-9310-4d0eb5b37f47")?.board, "supabase");
    assert.equal(targetFromUrl("https://www.linkedin.com/jobs/view/123"), null);
  });
  it("builds form URLs", () => assert.equal(formUrl({ type: "lever", board: "hevodata", postingId: "x" }), "https://jobs.lever.co/hevodata/x/apply"));
});

describe("finding a job-site posting on the company's own board", () => {
  const jd = (topic: string) =>
    `We are looking for a fresh graduate to join our ${topic} team in India. You will build and ship services used by thousands of customers, ` +
    `write clean tested code in TypeScript and Go, review pull requests, take part in on-call with support from senior engineers, and work closely ` +
    `with product managers and designers to turn customer problems into features. You have a degree in computer science or a related field, ` +
    `strong fundamentals in data structures and algorithms, and curiosity about distributed systems. We offer mentorship, a learning budget and a hybrid setup.`;
  const posting = (over: Partial<RawJob>): RawJob => ({ source: "ashby", sourceJobId: "p1", company: { name: "Acme" }, title: "Backend Engineer", url: "", locationRaw: "Remote - India", jdText: jd("backend"), ...over });
  const job = { title: "Backend Engineer", jdText: jd("backend"), locationRaw: "Bengaluru, Karnataka, India" };

  it("compares titles and descriptions", () => {
    assert.equal(titleSimilarity("Software Engineer, New Grad", "Software Engineer - New Grad (Remote)"), 1);
    assert.ok(titleSimilarity("Backend Engineer – GTM Engineering", "GTM Engineer") < 0.75);
    assert.equal(jdSimilarity(jd("backend"), jd("backend")), 1);
    assert.ok(jdSimilarity(jd("backend"), jd("backend").slice(0, 400)) > 0.95, "a description cut short by the job site still matches");
    assert.ok(jdSimilarity(jd("backend"), "Join our sales team to grow revenue across APAC and close enterprise deals with banks and insurers worldwide.") === 0);
  });
  it("matches places", () => {
    assert.equal(placeMatch("Bangalore, India", "Bengaluru; Hyderabad"), 2);
    assert.equal(placeMatch("Bengaluru, Karnataka, India", "Remote - India"), 1);
    assert.equal(placeMatch("Bengaluru, Karnataka, India", "Singapore; SG-Singapore"), 0);
    assert.equal(placeMatch("London, United Kingdom", "London"), 2);
  });
  it("picks the same posting and nothing else", () => {
    assert.equal(pickPosting(job, [posting({ sourceJobId: "sales", title: "Account Executive", jdText: "Sell things to banks." }), posting({})])?.sourceJobId, "p1");
    assert.equal(pickPosting(job, [posting({ locationRaw: "Singapore" }), posting({ locationRaw: "Toronto, Canada" })]), null, "same role, only abroad");
    assert.equal(pickPosting(job, [posting({ jdText: "Performance technician for our trading floor in New York." })]), null, "same name, different company");
    assert.equal(pickPosting(job, [posting({ title: "Frontend Engineer", jdText: jd("frontend") })]), null, "sibling role");
  });
  it("prefers the job's own city and won't guess between other cities", () => {
    const two = [posting({ sourceJobId: "hyd", locationRaw: "Hyderabad, India" }), posting({ sourceJobId: "blr", locationRaw: "Bengaluru, India" })];
    assert.equal(pickPosting(job, two)?.sourceJobId, "blr");
    assert.equal(pickPosting({ ...job, locationRaw: "Pune, India" }, two), null);
  });
});

describe("options", () => {
  it("picks yes/no options however they're worded", () => {
    const opts = ["Yes, I am currently eligible to work in the country where this role is based.", "No, I am not currently eligible to work in the country where this role is based."];
    assert.match(chooseYesNo(opts, true)!, /^Yes/);
    assert.match(chooseYesNo(opts, false)!, /^No/);
    assert.match(chooseYesNo(["I have never been employed by Rubrik", "I am currently a full/part-time employee for Rubrik"], false)!, /never/);
  });
  it("picks CTC ranges without underselling", () => {
    const opts = ["< 10 LPA", "10 - 15 LPA", "15 - 20 LPA", "20 - 25 LPA", "25 - 30 LPA", "30+ LPA"];
    assert.equal(chooseRange(opts, 25), "25 - 30 LPA");
    assert.equal(chooseRange(opts, 22), "20 - 25 LPA");
    assert.equal(chooseRange(opts, 40), "30+ LPA");
  });
  it("picks the shortest notice period", () => assert.equal(chooseImmediate(["0 - 7 days", "Immediate Joiner", "45 days"]), "Immediate Joiner"));
});

describe("form readers", () => {
  it("reads Greenhouse questions (file over paste-text, location, education)", () => {
    assert.ok(rubrik.questions.some((q) => q.key === "resume" && q.kind === "file"));
    assert.ok(!rubrik.questions.some((q) => q.key === "resume_text"));
    assert.ok(rubrik.questions.some((q) => q.kind === "location" && q.required));
    assert.deepEqual(stripe.manualReasons, ["education section (school/degree pickers)"]);
  });
  it("reads Lever standard fields and custom card questions", () => {
    assert.ok(hevo.questions.some((q) => q.key === "org" && q.required));
    const ctc = hevo.questions.find((q) => q.label === "Expected CTC")!;
    assert.equal(ctc.kind, "select");
    assert.ok(ctc.options!.includes("20 - 25 LPA"));
  });
  it("reads Ashby fields with types", () => {
    assert.equal(supabase.questions.find((q) => q.key === "_systemfield_resume")?.kind, "file");
    assert.ok(supabase.questions.some((q) => q.kind === "boolean"));
  });
});

describe("answers on real forms", () => {
  it("Rubrik: fills facts, never signs the NDA or acknowledgment by itself", () => {
    const a = resolveAnswers(rubrik.questions, ctx());
    assert.equal(byLabel(a, /^First Name/).value, "Asha");
    assert.equal(byLabel(a, /^Last Name/).value, "Kumar");
    assert.equal(byLabel(a, /^Email/).value, "asha@example.com");
    assert.equal(byLabel(a, /^Resume/).value, "resume");
    assert.match(String(byLabel(a, /current employer/).value), /Freelance/);
    assert.match(String(byLabel(a, /employed by Rubrik/).value), /never/);
    assert.equal(byLabel(a, /^Location/).value, "Bengaluru, Karnataka, India");
    const nda = byLabel(a, /NDA/);
    const privacy = byLabel(a, /acknowledge/);
    assert.ok(nda.needsReview && privacy.needsReview);
    assert.equal(nda.source, "draft");
    assert.equal(privacy.source, "draft"); // recognized as legal, not just unknown
    assert.equal(privacy.value, "Yes");
  });

  it("Stripe intern: residence India, authorized yes, sponsorship no, WhatsApp no", () => {
    const a = resolveAnswers(stripe.questions, ctx({ company: "Stripe", engagement: "internship" }));
    assert.equal(byLabel(a, /country where you currently reside/).value, "India");
    assert.match(String(byLabel(a, /authorized to work in the location/).value), /^Yes/);
    assert.match(String(byLabel(a, /sponsor you for a work permit/).value), /^No/);
    assert.equal(byLabel(a, /ever been employed by Stripe/).value, "No");
    assert.equal(byLabel(a, /WhatsApp/).value, "No");
    assert.ok(byLabel(a, /remote location/).needsReview);
  });

  it("Hevo (Lever): CTC asked as CTC is the base floor grossed up, notice immediate", () => {
    const a = resolveAnswers(hevo.questions, ctx({ company: "Hevo Data", source: "lever" }));
    assert.equal(byLabel(a, /^Expected CTC/).value, "25 - 30 LPA");
    assert.equal(byLabel(a, /^Notice Period/).value, "Immediate Joiner");
    assert.equal(byLabel(a, /^Current CTC/).value, "0 (fresher)");
    assert.equal(a.filter((x) => x.needsReview).length, 0);
  });

  it("Supabase (Ashby): countries, age, links; essays left for a draft", () => {
    const a = resolveAnswers(supabase.questions, ctx({ company: "Supabase", tier: "A", source: "ashby" }));
    assert.equal(byLabel(a, /Passport Country/).value, "India");
    assert.equal(byLabel(a, /over the age of 18/).value, "Yes");
    assert.equal(byLabel(a, /^Github/).value, "https://github.com/asha");
    const why = byLabel(a, /Why are you interested/);
    assert.equal(why.source, "missing");
    assert.ok(why.needsReview);
  });

  it("reuses approved answers, keyed without the company name", () => {
    const key = answerKey("Why are you interested in joining the Supabase team?", "Supabase");
    assert.equal(key, "why are you interested in joining the {company} team");
    const a = resolveAnswers(supabase.questions, ctx({ company: "Supabase", approved: new Map([[key, "Because ..."]]) }));
    assert.equal(byLabel(a, /Why are you interested/).value, "Because ...");
  });
});

describe("referrals on application forms", () => {
  const qs: FormQuestion[] = [
    { key: "who", label: "Who referred you?", required: true, kind: "text" },
    { key: "were", label: "Were you referred by a current employee?", required: true, kind: "select", options: ["Yes", "No"] },
    { key: "hear", label: "How did you hear about this job?", required: true, kind: "select", options: ["LinkedIn", "Employee Referral", "Other"] },
    { key: "heardText", label: "How did you hear about us?", required: false, kind: "text" },
  ];

  it("says there's no referral when nobody referred you", () => {
    const a = resolveAnswers(qs, ctx());
    assert.equal(byLabel(a, /^Who referred/).value, "No referral");
    assert.notEqual(byLabel(a, /^How did you hear about this/).value, "Employee Referral");
  });

  it("names the referrer, answers yes, and picks the referral source", () => {
    const a = resolveAnswers(qs, ctx({ referredBy: "Asha Rao" }));
    assert.equal(byLabel(a, /^Who referred/).value, "Asha Rao");
    assert.equal(byLabel(a, /^Were you referred/).value, "Yes");
    assert.equal(byLabel(a, /^How did you hear about this/).value, "Employee Referral");
    assert.equal(byLabel(a, /^How did you hear about us/).value, "Employee referral (Asha Rao)");
  });

  it("a referral beats an answer saved for other companies", () => {
    const key = answerKey("Who referred you?", "Rubrik");
    const a = resolveAnswers(qs, ctx({ referredBy: "Asha Rao", approved: new Map([[key, "No referral"]]) }));
    assert.equal(byLabel(a, /^Who referred/).value, "Asha Rao");
  });
});

describe("number fields", () => {
  it("keep only the number", () => {
    assert.equal(numberOnly("7.6/10"), "7.6");
    assert.equal(numberOnly("0"), "0");
    assert.equal(numberOnly("about 3 years"), "3");
  });
  it("refuse answers with no number, so the form is flagged instead of half-filled", () => assert.throws(() => numberOnly("Not applicable")));
});
