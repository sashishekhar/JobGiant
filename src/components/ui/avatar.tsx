import { cx } from "./tone";

const TINTS = ["bg-blue-soft text-blue-ink", "bg-violet-soft text-violet-ink", "bg-green-soft text-green-ink", "bg-orange-soft text-orange-ink", "bg-amber-soft text-amber-ink"];

/** Initials in a tinted square; the tint is stable per name. */
export function Avatar({ name, size = "md" }: { name: string; size?: "sm" | "md" }) {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, " ").trim().split(/\s+/);
  const initials = ((words[0]?.[0] ?? "?") + (words.length > 1 ? (words[1]?.[0] ?? "") : (words[0]?.[1] ?? ""))).toUpperCase();
  const tint = TINTS[[...name].reduce((h, c) => h + c.charCodeAt(0), 0) % TINTS.length];
  return (
    <span className={cx("flex shrink-0 items-center justify-center rounded-xl font-bold", tint, size === "sm" ? "size-8 text-xs" : "size-10 text-sm")} aria-hidden>
      {initials}
    </span>
  );
}
