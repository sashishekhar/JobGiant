/**
 * Picking the right option in a choice question when forms phrase the same
 * thing differently ("Yes", "Yes, I am currently eligible to work...", "Immediate").
 */

const NEGATIVE = /^\s*(no\b|never\b|not\b|none\b|i do not\b|i don't\b|i am not\b|i have never\b|i have not\b)|\b(have never|do not require|don't require|not (been )?employed)\b/i;
const POSITIVE = /^\s*(yes\b|i am\b|i do\b|i have\b|i will\b|i can\b)|\b(am currently eligible|i am eligible|authori[sz]ed)\b/i;
const DECLINE = /\b(decline|prefer not|don['’]?t wish|do not wish|not to (say|answer|disclose)|rather not|choose not)\b/i;

export function chooseYesNo(options: string[], yes: boolean): string | undefined {
  if (yes) return options.find((o) => POSITIVE.test(o) && !NEGATIVE.test(o)) ?? options.find((o) => /\byes\b/i.test(o));
  return options.find((o) => NEGATIVE.test(o)) ?? options.find((o) => /\bno\b/i.test(o));
}

export function chooseDecline(options: string[]): string | undefined {
  return options.find((o) => DECLINE.test(o));
}

const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9+]+/).filter((w) => w.length > 1));

/** Exact match, then containment either way, then the option sharing the most words. */
export function chooseByText(options: string[], wanted: string): string | undefined {
  const w = wanted.trim().toLowerCase();
  if (!w) return undefined;
  const exact = options.find((o) => o.trim().toLowerCase() === w);
  if (exact) return exact;
  const contains = options.find((o) => o.toLowerCase().includes(w)) ?? options.find((o) => w.includes(o.trim().toLowerCase()));
  if (contains) return contains;
  const want = words(wanted);
  let best: { o: string; score: number } | undefined;
  for (const o of options) {
    const score = [...words(o)].filter((x) => want.has(x)).length;
    if (score > 0 && (!best || score > best.score)) best = { o, score };
  }
  return best?.o;
}

/**
 * For range options like "10-15 LPA", "15-20 LPA", "25+ LPA": the option that
 * contains `value`, else the lowest option above it. Numbers are read as
 * written (pass the value in the options' own unit, e.g. lakhs).
 */
export function chooseRange(options: string[], value: number): string | undefined {
  const ranges = options
    .map((o) => {
      const nums = [...o.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
      if (!nums.length) return null;
      const min = nums[0]!;
      const max = /\+|above|more than|or more/i.test(o) ? Infinity : (nums[1] ?? nums[0]!);
      const below = /below|less than|under|upto|up to/i.test(o);
      return { o, min: below ? 0 : min, max: below ? nums[0]! : max };
    })
    .filter((r): r is { o: string; min: number; max: number } => r !== null);
  // On a boundary (25 with "20-25" and "25-30") take the higher range: never undersell.
  return (
    ranges.find((r) => value >= r.min && value < r.max) ??
    ranges.find((r) => value >= r.min && value <= r.max) ??
    ranges.filter((r) => r.min >= value).sort((a, b) => a.min - b.min)[0]
  )?.o;
}

/** Notice period: the shortest option, preferring "immediate". */
export function chooseImmediate(options: string[]): string | undefined {
  return (
    options.find((o) => /\b(immediate(ly)?|0 ?days?|right away|serving notice)\b/i.test(o)) ??
    options.find((o) => /\b(less than|within|under|upto|up to) ?(15|30|2 ?weeks?|1 ?month)\b|\b15 ?days?\b/i.test(o))
  );
}
