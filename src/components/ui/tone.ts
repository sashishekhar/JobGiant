/** Color tones shared by badges, notices and chips. Each maps to the soft/ink/line tokens in globals.css. */
export type Tone = "slate" | "blue" | "green" | "amber" | "red" | "violet" | "orange";

export const TONE: Record<Tone, { soft: string; ink: string; line: string }> = {
  slate: { soft: "bg-slate-soft", ink: "text-slate-ink", line: "border-slate-line" },
  blue: { soft: "bg-blue-soft", ink: "text-blue-ink", line: "border-blue-line" },
  green: { soft: "bg-green-soft", ink: "text-green-ink", line: "border-green-line" },
  amber: { soft: "bg-amber-soft", ink: "text-amber-ink", line: "border-amber-line" },
  red: { soft: "bg-red-soft", ink: "text-red-ink", line: "border-red-line" },
  violet: { soft: "bg-violet-soft", ink: "text-violet-ink", line: "border-violet-line" },
  orange: { soft: "bg-orange-soft", ink: "text-orange-ink", line: "border-orange-line" },
};

/** Joins class names, skipping falsy ones. */
export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");
