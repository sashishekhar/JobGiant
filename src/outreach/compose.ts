import { z } from "zod";
import type { Profile } from "@/lib/config";
import { askClaude } from "@/llm/claude";

/**
 * Writing the emails. Claude writes only the middle of the message; the greeting,
 * the opt-out line and the signature are added here, so names and links are
 * always right. Every draft is linted (length, clichés, invented numbers) and
 * rewritten once if it fails; if it still fails, it waits for you in the app.
 */

// ---------- triage: is this company worth an email at all? ----------

export const TRIAGE_VERSION = "triage-v1";

export interface TriageCompany {
  id: string;
  name: string;
  website: string | null;
  description: string | null;
  country: string | null;
  stage: string | null;
  roles: string[];
}

export const TriageSchema = z.object({
  id: z.string(),
  verdict: z.enum(["email", "skip"]),
  reason: z.string(), // a few words
  angle: z.string(), // what they build that the candidate's work connects to; "" when skipped
});
export type Triage = z.infer<typeof TriageSchema>;

const TRIAGE_SYSTEM = `You decide which companies a job seeker should cold-email about software engineering roles,
answering only through the structured output. Verdict "email" only if the company builds a software product (or has
a real in-house engineering team) AND someone living in India could plausibly be hired: an India office, India HQ, or
remote-friendly. Verdict "skip" for: non-tech businesses (food, apparel, schools, clinics, real estate) whose
tech is a small side function, hardware/semiconductor/biotech companies without software roles, IT services or
staffing firms, and companies limited to hiring in the US/EU. When unsure, skip. "angle": one sentence on what the
company builds that connects to the candidate's experience (empty when skipping). Use only the given facts and
well-known public knowledge; do not guess.`;

export async function triageCompanies(companies: TriageCompany[], candidate: string): Promise<Map<string, Triage>> {
  const out = new Map<string, Triage>();
  for (let i = 0; i < companies.length; i += 15) {
    const batch = companies.slice(i, i + 15);
    const res = await askClaude({
      task: "outreach.triage",
      promptVersion: TRIAGE_VERSION,
      system: TRIAGE_SYSTEM,
      input: `# Candidate\n${candidate}\n\n# Companies (one verdict per id)\n${JSON.stringify(batch, null, 1)}`,
      schema: z.object({ companies: z.array(TriageSchema) }),
      model: "sonnet",
      effort: "low",
    });
    for (const t of res.companies) if (batch.some((c) => c.id === t.id)) out.set(t.id, t);
  }
  return out;
}

// ---------- the first email ----------

export const DRAFT_VERSION = "email-v3";

export interface EmailFacts {
  company: string;
  about: string[]; // facts about the company: what it builds, its round, open roles
  contactRole: string | null;
  job: { title: string; url: string; whyYou: string | null; applied: boolean } | null;
}

const DRAFT_SYSTEM = `You write a short cold email from a job seeker to someone at a company, answering only through
the structured output. Write ONLY the middle of the email: no greeting line, no sign-off, no signature (those are
added separately).

Structure, as 2-3 short paragraphs, 60-110 words in total:
1. Why this company: open with a natural, complete sentence in the first person built on one specific, true detail
   from the company facts (what they build, a recent round, an open role). Not a formula like "X doing Y is why I'm
   reaching out".
2. Proof: one or two things the candidate actually built, with the stack, tied to what the company does.
3. A clear ask: whether they are hiring an SDE-1 (or an engineering intern), and an offer to share the resume or do
   a short take-home. If a specific job is given, name it and say the candidate applied or is applying.

Hard rules:
- Use only facts from the input. Never invent metrics, numbers, users, employers, dates or achievements.
- The candidate is a 2026 graduate with no full-time experience: never claim or imply experience they don't have,
  but don't volunteer the lack of it either, and leave the degree out. Let the projects speak.
- Plain, direct, warm-professional English. No flattery, no clichés ("hope this finds you well", "I am writing to",
  "passionate", "leverage", "synergy", "esteemed", "kindly", "revert"), no emojis, no exclamation marks,
  no bullet points, no placeholders.
- Subject: 3-7 words, specific to this company, no clickbait, no "Re:".

Example of the tone and shape, for a made-up company (never reuse its wording or facts):
"""
I saw Ledgerly is hiring backend engineers to scale its invoice reconciliation engine. Matching messy bank data in
real time is the kind of problem I like working on.

I recently built Tally, a Next.js and Postgres app that imports bank statements and auto-categorises them, with a
typed API layer and background jobs for the slow parts.

Are you hiring an SDE-1 for that team? I'd be glad to share my resume or do a short take-home.
"""`;

export const REFERRAL_VERSION = "referral-v1";

const REFERRAL_SYSTEM = `You write a short cold email from a job seeker to an engineer at a company, asking whether
they would refer the candidate for one specific opening, answering only through the structured output. Write ONLY
the middle of the email: no greeting line, no sign-off, no signature, no link to the job (those are added separately).

Structure, as 2-3 short paragraphs, 50-100 words in total:
1. The role: name the exact job title at the company and say the candidate is about to apply to it. If the
   recipient's role is given and relates to the job (same area: backend, platform, data...), mention that link in a
   few words; otherwise don't pretend to know their work.
2. Fit: one or two things the candidate actually built, with the stack, tied to what the job asks for.
3. The ask: whether they would be comfortable referring the candidate for this role. Make it easy: offer to send the
   resume and a two-line summary they can paste into the referral form. Acknowledge they don't know the candidate,
   without grovelling.

Hard rules:
- Use only facts from the input. Never invent metrics, numbers, users, employers, dates or achievements.
- The candidate is a 2026 graduate with no full-time experience: never claim or imply experience they don't have,
  but don't volunteer the lack of it either, and leave the degree out.
- Plain, direct, friendly English, peer to peer. No flattery, no clichés ("hope this finds you well", "I am writing
  to", "passionate", "leverage", "esteemed", "kindly", "revert"), no emojis, no exclamation marks, no bullet points,
  no placeholders.
- Subject: 3-7 words naming the role, e.g. "Referral for the Backend Engineer role". No "Re:".`;

export const DraftSchema = z.object({ subject: z.string(), body: z.string() });
export type DraftOut = z.infer<typeof DraftSchema>;

export function factsText(f: EmailFacts): string {
  return [
    `Company: ${f.company}`,
    ...f.about.map((a) => `- ${a}`),
    `Recipient's role: ${f.contactRole ?? "unknown (a general hiring address)"}`,
    f.job
      ? `Specific job: ${f.job.title} (${f.job.url}). The candidate ${f.job.applied ? "has applied" : "is applying"} to it.${f.job.whyYou ? `\nWhy the candidate fits it: ${f.job.whyYou}` : ""}`
      : "No specific job posting: ask about SDE-1 / engineering intern openings.",
  ].join("\n");
}

const CLICHES =
  /\b(hope (this|you|the) (e-?mail |message )?(finds|is finding)|i am writing to|i'm writing to|passionate|leverag\w*|synerg\w*|esteemed|kindly|revert|do the needful|game[- ]?changer|cutting[- ]edge|rockstar|ninja|dream (company|job)|perfect fit|huge fan|i came across)\b/i;

const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

/** What's wrong with a draft (empty = fine). `source` is everything Claude was given. */
export function lintEmail(d: DraftOut, source: string, company: string, purpose: "hiring" | "referral" = "hiring"): string[] {
  const problems: string[] = [];
  if (purpose === "referral" && !/\brefer/i.test(d.body)) problems.push("never actually asks for a referral");
  const n = words(d.body);
  if (n < 45 || n > 130) problems.push(`body is ${n} words (keep it 60-110)`);
  if (d.subject.length > 70 || words(d.subject) > 9) problems.push("subject is too long");
  if (/^re:/i.test(d.subject.trim())) problems.push('subject must not start with "Re:"');
  const cliche = `${d.subject} ${d.body}`.match(CLICHES);
  if (cliche) problems.push(`cliché: "${cliche[0]}"`);
  if (/[!]/.test(d.body + d.subject)) problems.push("no exclamation marks");
  if (/[[\]{}<>]|\b(your name|company name|xxx|tbd)\b/i.test(d.body + d.subject)) problems.push("looks like it has a placeholder");
  if (/^\s*[-•*]\s/m.test(d.body)) problems.push("no bullet points");
  const plainSource = source.replace(/,/g, "");
  const invented = [...new Set((d.body + " " + d.subject).match(/\d+(?:[.,]\d+)*/g) ?? [])].filter((num) => !plainSource.includes(num.replace(/,/g, "")));
  if (invented.length) problems.push(`numbers not in the facts: ${invented.join(", ")}`);
  if (!new RegExp(company.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").split(/\s+/)[0]!, "i").test(d.body + d.subject)) problems.push("never names the company");
  return problems;
}

/** Drops a greeting or sign-off Claude added anyway. */
export function stripFrame(body: string): string {
  let lines = body.trim().split(/\r?\n/);
  if (/^(hi|hello|hey|dear)\b[^\n]{0,40},?\s*$/i.test(lines[0] ?? "")) lines = lines.slice(1);
  const signOff = lines.findIndex((l, i) => i >= lines.length - 4 && /^(thanks|thank you|best|regards|cheers|sincerely|warm regards|best regards)\b[^\n]{0,20}$/i.test(l.trim()));
  if (signOff > 0) lines = lines.slice(0, signOff);
  return lines.join("\n").trim();
}

export async function draftEmail(
  candidate: string,
  facts: EmailFacts,
  purpose: "hiring" | "referral" = "hiring",
): Promise<{ draft: DraftOut; problems: string[] }> {
  const referral = purpose === "referral";
  const input = `# Candidate\n${candidate}\n\n# Company facts\n${factsText(facts)}`;
  let draft: DraftOut | undefined;
  let problems: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const out = await askClaude({
      task: referral ? "outreach.referral" : "outreach.draft",
      promptVersion: referral ? REFERRAL_VERSION : DRAFT_VERSION,
      system: referral ? REFERRAL_SYSTEM : DRAFT_SYSTEM,
      input: attempt === 0 ? input : `${input}\n\n# Your previous draft had these problems; fix them\n${problems.map((p) => `- ${p}`).join("\n")}\n\nPrevious draft:\n${draft!.body}`,
      schema: DraftSchema,
      model: "sonnet",
      effort: "medium",
    });
    draft = { subject: out.subject.trim(), body: stripFrame(out.body) };
    problems = lintEmail(draft, input, facts.company, purpose);
    if (!problems.length) break;
  }
  return { draft: draft!, problems };
}

// ---------- framing, follow-ups ----------

export function greeting(firstName: string | null, company: string): string {
  return firstName ? `Hi ${firstName},` : `Hi ${company} team,`;
}

export function signature(profile: Profile): string {
  const l = profile.links;
  const links = [l.portfolio, `GitHub: ${l.github}`, `LinkedIn: ${l.linkedin}`].filter(Boolean).join(" · ");
  return `Thanks,\n${profile.name}\n${links}`;
}

export const OPT_OUT = "If now isn't the right time, a one-word \"no\" is completely fine and I won't follow up.";

/** Greeting + body (+ the job link, for a referral ask) + opt-out line + signature. */
export function frameEmail(body: string, opts: { firstName: string | null; company: string; profile: Profile; job?: { title: string; url: string } | null }): string {
  const role = opts.job ? `\n\nThe role: ${opts.job.title}, ${opts.job.url}` : "";
  return `${greeting(opts.firstName, opts.company)}\n\n${body}${role}\n\n${OPT_OUT}\n\n${signature(opts.profile)}`;
}

const QUOTE_DATE = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

/** The one follow-up, a week later, quoting the first email. A template: no Claude call needed. */
export function followupEmail(opts: {
  firstName: string | null;
  company: string;
  profile: Profile;
  original: { sentAt: Date; body: string };
  referralFor?: string | null; // job title, when the first email asked for a referral
}): string {
  const quoted = opts.original.body
    .split("\n")
    .map((l) => (l ? `> ${l}` : ">"))
    .join("\n");
  return (
    `${greeting(opts.firstName, opts.company)}\n\n${
      opts.referralFor
        ? `Bumping my earlier note about the ${opts.referralFor} role at ${opts.company}, in case it got buried. If you're comfortable referring me, I can send my resume and a two-line summary right away.`
        : `Bumping my earlier note in case it got buried. If ${opts.company} is hiring engineers, I'd love to be considered, and I'm happy to share my resume or do a short take-home.`
    }\n\nIf it's not a fit, no reply needed; this is my last email.\n\n${signature(opts.profile)}` +
    `\n\nOn ${QUOTE_DATE.format(opts.original.sentAt)}, I wrote:\n${quoted}`
  );
}
