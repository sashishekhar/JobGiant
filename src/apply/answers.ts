import type { Profile } from "@/lib/config";
import { REFERRAL_QUESTION } from "@/outreach/referral";
import type { MasterResume } from "@/resume/master";
import { chooseByText, chooseDecline, chooseImmediate, chooseRange, chooseYesNo } from "./options";
import type { FilledAnswer, FormQuestion } from "./types";

/**
 * Fills application questions from your profile, with rules for the standard
 * ones and your approved answers for the rest. Order matters:
 *   1. legal / consent questions → always need your approval (never reused)
 *   2. answers you approved before → reused
 *   3. rules (name, links, authorization, CTC, notice period, EEO decline, ...)
 *   4. anything left → left for a Claude draft, which needs your approval
 */

export interface AnswerContext {
  profile: Profile;
  master: MasterResume;
  company: string;
  /** Location tier of the job: A remote, B/C India office, D abroad with sponsorship. */
  tier: string | null;
  engagement: string | null; // "internship" | "contractor" | null
  source: string; // where the job was found (for "how did you hear")
  referredBy?: string | null; // who referred you for this job, if anyone
  approved: Map<string, string | string[]>;
  ctcToBaseRatio: number;
  internStipendFloor: number; // INR per month
}

// Questions that are legal acts (signing, agreeing, attesting), not facts.
const LEGAL =
  /\b(nda|non[- ]disclosure|i agree|agree(ment)? to|acknowledg\w*|consent\w*|certif(y|ies)|attest\w*|declar(e|ation)|signature|sign(ing)? (below|here)|type your (full |legal )?name|terms (and|&) conditions|accurate and complete|true and (correct|complete)|background (check|verification)|criminal|convicted|felony)/i; // stems match ("acknowledge", "consenting")

/** Question text as an answer-bank key: lowercase words, company name generalized. */
export function answerKey(label: string, company: string): string {
  let s = label.toLowerCase();
  const co = company.toLowerCase().trim();
  if (co.length > 1) s = s.split(co).join(" {company} ");
  return s.replace(/[^a-z0-9{}]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
}

function splitName(full: string): { first: string; last: string } {
  const parts = full.trim().split(/\s+/);
  return { first: parts[0] ?? full, last: parts.slice(1).join(" ") || parts[0] || full };
}

type Rule = (q: FormQuestion, l: string, ctx: AnswerContext) => string | string[] | boolean | null | undefined;
//   string / string[] → that answer; true / false → yes / no; null → leave empty on purpose; undefined → rule doesn't apply

const OTHER_COUNTRY = /\b(united states|u\.s\.|usa|us\b|canada|united kingdom|uk\b|europe|eu\b|germany|ireland|netherlands|singapore|australia|japan)\b/i;
const officeAbroad = (ctx: AnswerContext) => ctx.tier === "D";

const RULES: Rule[] = [
  // --- files ---
  (q, l) => (q.kind === "file" ? (/resume|cv\b/.test(l) ? "resume" : null) : undefined),

  // --- identity & contact ---
  (q, l, c) => (/\bfirst name\b|^given name/.test(l) ? splitName(c.profile.name).first : undefined),
  (q, l, c) => (/\b(last name|surname|family name)\b/.test(l) ? splitName(c.profile.name).last : undefined),
  (q, l, c) => (/^preferred (first )?name/.test(l) ? splitName(c.profile.name).first : undefined),
  (q, l, c) => (/^(full |legal )?name$|^your (full )?name|^full name/.test(l) ? c.profile.name : undefined),
  (q, l, c) => (q.kind === "email" || /^e-?mail/.test(l) ? c.profile.email : undefined),
  (q, l, c) => (q.kind === "phone" || /^(phone|mobile|contact number)/.test(l) ? c.profile.phone : undefined),
  (q, l) => (/pronoun/.test(l) ? null : undefined),

  // --- links ---
  (q, l, c) => {
    const k = c.profile.links;
    const wants = [/linkedin/.test(l) && k.linkedin, /github/.test(l) && k.github, /(portfolio|website|personal site|blog)/.test(l) && (k.portfolio ?? k.github)].filter(Boolean) as string[];
    if (!wants.length) return /leetcode/.test(l) && k.leetcode ? k.leetcode : undefined;
    return wants.length === 1 ? wants[0]! : wants.join(" | ");
  },

  // --- where you are ---
  (q, l, c) => {
    if (!/(country|nationality|citizenship|passport)/.test(l)) return undefined;
    return q.options ? chooseByText(q.options, "India") : "India";
  },
  (q, l, c) => {
    if (!(q.kind === "location" || /^(current )?(location|city)|where (are you|do you) (currently )?(located|live|based|reside)/.test(l))) return undefined;
    if (c.profile.location && c.profile.location !== "India") return c.profile.location;
    // No city saved: a free-text field can say "India"; a required city picker needs you.
    return q.kind === "location" && q.required ? undefined : "India";
  },

  // --- employment ---
  (q, l, c) =>
    /(current|previous|most recent|present).{0,25}(employer|company|organi[sz]ation)|^(current )?company$|^org$/.test(l)
      ? `${c.master.experience[0]?.company ?? "Freelance"} (self-employed)`
      : undefined,
  (q, l, c) => (/(current|previous|most recent|present).{0,25}(job )?(title|role|position|designation)/.test(l) ? c.master.experience[0]?.position : undefined),
  (q, l) =>
    /(employed by|worked (at|for)|contracted to|been an? (employee|intern|contractor) (of|at))\s*({company}|this company|us\b)|ever (worked|been employed)/.test(l)
      ? false
      : undefined,
  (q, l) => (/(relative|family member|related to).{0,40}(work|employ)/.test(l) ? false : undefined),
  (q, l) => (REFERRAL_QUESTION.test(l) ? (q.required ? "No referral" : null) : undefined),

  // --- sponsorship & authorization (sponsorship first: "sponsor you for a work permit" is not an authorization question) ---
  (q, l, c) => {
    if (!/(sponsor|visa)/.test(l)) return undefined;
    if (/india/.test(l)) return false;
    if (OTHER_COUNTRY.test(l)) return c.profile.answers.requires_sponsorship_outside_india;
    return officeAbroad(c) ? c.profile.answers.requires_sponsorship_outside_india : false;
  },
  (q, l, c) => {
    if (/sponsor/.test(l)) return undefined; // handled above
    if (!/(authori[sz]ed|eligible|legally (able|permitted)|right|permit) to work|work (authori[sz]ation|permit)/.test(l)) return undefined;
    if (/india/.test(l)) return c.profile.answers.authorized_to_work_in_india;
    if (OTHER_COUNTRY.test(l)) return false;
    if (/where this role is based|for this (role|position)/.test(l) || q.options) return !officeAbroad(c) && c.tier !== null;
    return undefined;
  },
  (q, l, c) => (/relocat/.test(l) ? (q.options ? true : c.profile.answers.willing_to_relocate) : undefined),
  (q, l) => (/(over|at least) (the age of )?18|18 years|legal (working )?age/.test(l) ? true : undefined),

  // --- availability ---
  (q, l, c) => {
    if (!/notice period/.test(l)) return undefined;
    return q.options ? chooseImmediate(q.options) : c.profile.answers.notice_period;
  },
  (q, l, c) => {
    if (!/(start date|available to (start|join)|when can you (start|join)|earliest (start|joining)|joining date|availability)/.test(l)) return undefined;
    return q.options ? chooseImmediate(q.options) ?? chooseByText(q.options, "immediately") : "Immediately";
  },

  // --- pay ---
  (q, l, c) => {
    if (!/current (ctc|salary|compensation|pay|stipend)/.test(l)) return undefined;
    return q.kind === "number" ? "0" : "0 (fresher)";
  },
  (q, l, c) => {
    if (!/(expected|desired|expectation).{0,20}(ctc|salary|compensation|pay|stipend)|(ctc|salary|compensation|stipend) expectation/.test(l)) return undefined;
    const intern = c.engagement === "internship";
    const ctc = /ctc/.test(l);
    const lpa = Math.round(c.profile.answers.expected_ctc_inr_lpa / (ctc ? c.ctcToBaseRatio : 1));
    if (q.options) {
      if (intern) return chooseRange(q.options, c.internStipendFloor) ?? chooseRange(q.options, c.internStipendFloor / 1000);
      return chooseRange(q.options, lpa);
    }
    if (intern) return q.kind === "number" ? String(c.internStipendFloor) : `₹${c.internStipendFloor.toLocaleString("en-IN")} per month or above`;
    if (q.kind === "number") return /lakh|lpa/.test(l) ? String(lpa) : undefined; // unit unclear → needs you
    return ctc ? `${lpa} LPA` : c.profile.answers.expected_ctc_text;
  },

  // --- experience & education ---
  (q, l, c) => {
    if (!/(how many|number of|total) years|years of (professional |relevant |work |industry )?experience/.test(l)) return undefined;
    if (/\b(with|in|using) [a-z]/.test(l.replace(/years of (professional |relevant |work |industry )?experience/, ""))) return undefined; // per-technology → needs you
    if (q.options) return chooseByText(q.options, "0") ?? q.options.find((o) => /(less than|<|under) ?1|fresher|0 ?- ?1|no experience/i.test(o));
    return String(c.profile.answers.years_of_experience);
  },
  (q, l, c) => (/graduat(ion|ed|e) (year|date)|year of graduation|when did you graduate/.test(l) ? (q.options ? chooseByText(q.options, String(c.profile.answers.graduation_year ?? "")) : String(c.profile.answers.graduation_year ?? c.profile.education.graduation ?? "")) : undefined),
  (q, l) => (/(currently enrolled|current(ly a)? student|are you a student)/.test(l) ? false : undefined),
  (q, l, c) => (/(university|college|school|institution)( name)?\b/.test(l) && !/high school/.test(l) ? c.profile.education.college : undefined),
  (q, l, c) => (/^(highest )?degree|degree (obtained|earned|level)|level of education/.test(l) ? (q.options ? chooseByText(q.options, "Bachelor") : c.profile.education.degree) : undefined),
  (q, l, c) => (/(major|discipline|field of study|branch|specialization)/.test(l) ? c.profile.education.branch : undefined),
  (q, l, c) => {
    if (!/\b(gpa|cgpa|grade point)\b/.test(l)) return undefined;
    const score = c.master.education[0]?.score?.match(/[\d.]+/)?.[0];
    return score ? `${score}/10` : null;
  },

  // --- sourcing, EEO, opt-ins ---
  (q, l, c) => {
    if (!/how did you (hear|find|learn|come across)|where did you (hear|find|see)|source of (this )?application/.test(l)) return undefined;
    const said: Record<string, string> = { linkedin: "LinkedIn", naukri: "Naukri", indeed: "Indeed", wellfound: "Wellfound", internshala: "Internshala" };
    const answer = said[c.source] ?? "Company careers page";
    return q.options ? chooseByText(q.options, answer) ?? q.options.find((o) => /(website|career|job board|online|other)/i.test(o)) : answer;
  },
  (q, l) => {
    if (!/(gender|\bsex\b|race|ethnic|veteran|disabilit|sexual orientation|transgender|hispanic|latin[oa])/.test(l)) return undefined;
    if (q.options) return chooseDecline(q.options) ?? null;
    return q.required ? "Prefer not to say" : null;
  },
  (q, l) => (/(whatsapp|sms|text message|marketing|newsletter|subscribe|talent (community|network))/.test(l) ? false : undefined),
];

function asAnswer(q: FormQuestion, raw: string | string[] | boolean): { value: string | string[] | null; note?: string } {
  if (typeof raw === "boolean") {
    if (q.options) {
      const opt = chooseYesNo(q.options, raw);
      return opt ? { value: opt } : { value: null, note: `couldn't find a "${raw ? "yes" : "no"}" option` };
    }
    return { value: raw ? "Yes" : "No" };
  }
  if ((q.kind === "select" || q.kind === "boolean") && typeof raw === "string" && q.options && !q.options.includes(raw)) {
    const opt = chooseByText(q.options, raw);
    return opt ? { value: opt } : { value: null, note: `"${raw}" isn't one of the options` };
  }
  if (q.kind === "multiselect" && typeof raw === "string") return { value: [raw] };
  return { value: raw };
}

const HEARD = /how did you (hear|find|learn|come across)|where did you (hear|find|see)|source of (this )?application/;
const YES_NO = /^(were|was|have|has|did|do|are|is)\b|\?$/;

/** Answers that change once someone referred you; undefined = not a referral question. */
function referralAnswer(q: FormQuestion, l: string, referredBy: string): string | boolean | undefined {
  const heard = HEARD.test(l);
  if (!heard && !REFERRAL_QUESTION.test(l)) return undefined;
  if (q.options) {
    const pick = q.options.find((o) => /refer|employee/i.test(o));
    if (pick) return pick;
    if (heard) return undefined; // no referral option: the usual "how did you hear" answer
    return true; // "Were you referred?" Yes / No
  }
  if (heard) return `Employee referral (${referredBy})`;
  return YES_NO.test(l) && !/\b(name|who)\b/.test(l) ? true : referredBy;
}

export function resolveAnswers(questions: FormQuestion[], ctx: AnswerContext): FilledAnswer[] {
  return questions.map((q): FilledAnswer => {
    const base = { key: q.key, label: q.label, required: q.required, kind: q.kind };
    const l = answerKey(q.label, ctx.company);

    if (LEGAL.test(q.label)) {
      // Propose the obvious answer, but a person has to approve it every time.
      const draft = q.options ? chooseYesNo(q.options, true) ?? null : /name/i.test(q.label) ? ctx.profile.name : null;
      return { ...base, value: draft, source: "draft", needsReview: true, note: "legal / consent question — confirm it yourself" };
    }

    // Referred for this job: that beats any saved answer (those are about other companies).
    const referral = ctx.referredBy ? referralAnswer(q, l, ctx.referredBy) : undefined;
    if (referral !== undefined) {
      const { value, note } = asAnswer(q, referral);
      if (value !== null) return { ...base, value, source: "rule", needsReview: false };
      return { ...base, value: null, source: "missing", needsReview: q.required, note: note ?? "add your referrer" };
    }

    const approved = ctx.approved.get(l);
    if (approved !== undefined) return { ...base, value: approved, source: "approved", needsReview: false };

    for (const rule of RULES) {
      const raw = rule(q, l, ctx);
      if (raw === undefined) continue;
      if (raw === null) return { ...base, value: null, source: "rule", needsReview: false };
      const { value, note } = asAnswer(q, raw);
      if (value === null) return { ...base, value: null, source: "missing", needsReview: q.required, ...(note ? { note } : {}) };
      return { ...base, value, source: q.kind === "file" ? "profile" : "rule", needsReview: false, ...(note ? { note } : {}) };
    }

    // Nothing matched: optional questions stay empty; required ones get a Claude draft later.
    return { ...base, value: null, source: "missing", needsReview: q.required, ...(q.required ? { note: "no saved answer" } : {}) };
  });
}
