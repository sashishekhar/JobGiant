/**
 * Experience, fresher-friendliness and enrollment, read from titles and
 * descriptions with plain rules. The Claude review double-checks the top jobs.
 */

/** Smallest "N years" the description asks for, e.g. "2+ years of experience" → 2. */
export function yearsRequired(jd: string): number | undefined {
  const mins: number[] = [];
  // "3+ years", "2-4 yrs", "1 to 3 years", "minimum 2 years" ... near the word experience
  const re = /(\d{1,2})\s*(?:\+|plus)?\s*(?:(?:-|–|to)\s*\d{1,2}\s*)?\+?\s*(?:years?|yrs?)\b([^.\n]{0,60})/gi;
  for (const m of jd.matchAll(re)) {
    const before = jd.slice(Math.max(0, m.index - 60), m.index);
    if (/experience|exp\b/i.test(before + m[2]) && !/old|age|warranty|company|founded|history/i.test(m[2] ?? "")) {
      mins.push(Number(m[1]));
    }
  }
  return mins.length ? Math.min(...mins) : undefined;
}

const FRESHER_TITLE = /\b(intern(ship)?|new grad(uate)?|graduate|junior|jr\.?|entry[- ]level|associate|fresher|trainee|apprentice|sde[- ]?(1|i)\b|engineer (1|i)\b|developer (1|i)\b|early career|university)\b/i;
const FRESHER_TEXT = /\b(freshers?|new grads?|recent graduates?|0\s*-\s*[12] years?|entry[- ]level|no (prior )?experience (is )?required|class of 202[5-7]|202[5-6] (graduates|batch|pass(ed)?[- ]out))\b/i;

/** 1 = clearly for freshers, 0.5 = stretch (asks ~2 years), 0.6 = no signal either way, 0 = too senior. */
export function fresherScore(title: string, jd: string, yoeMin: number | undefined, maxRequired: number): number {
  if (yoeMin !== undefined && yoeMin > maxRequired) return 0;
  if (FRESHER_TITLE.test(title) || FRESHER_TEXT.test(jd)) return 1;
  if (yoeMin === undefined) return 0.6;
  if (yoeMin <= 1) return 1;
  return 0.5;
}

// Internships that only take students still in college (you graduated in June 2026).
const NEEDS_ENROLLMENT =
  /\b(currently (enrolled|pursuing)|must be (a )?(current(ly)? )?(enrolled|student)|pursuing (a |an )?(bachelor|master|b\.?tech|m\.?tech|degree)|final[- ]year students?|pre-final[- ]year|returning to (school|university|college)|graduating in (202[7-9])|expected graduation (date )?(in |of )?(202[7-9])|class of 202[7-9]|202[7-9] (graduates|batch|pass(ed)?[- ]out))\b/i;

export function needsEnrollment(title: string, jd: string): boolean {
  return NEEDS_ENROLLMENT.test(`${title}\n${jd}`);
}

// "2027 Graduate", "class of 2027", "2027 batch", "graduating in 2027", "2027 pass-outs"
const TARGET_BATCH = /\b(?:class of|graduating(?: in)?|batch of)\s+(20\d\d)\b|\b(20\d\d) (?:graduates?|grads?|batch|pass[- ]?outs?)\b/gi;

/**
 * True when a posting names the graduating batches it wants and yours isn't
 * one of them (e.g. "Software Engineer (2027 Graduate)" when you graduated in 2026).
 */
export function wrongBatch(title: string, jd: string, myGradYear: number): boolean {
  const years = [...`${title}\n${jd}`.matchAll(TARGET_BATCH)].map((m) => Number(m[1] ?? m[2]));
  return years.length > 0 && !years.includes(myGradYear);
}
