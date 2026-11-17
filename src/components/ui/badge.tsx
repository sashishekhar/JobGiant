import { Icon, type IconName } from "./icons";
import { cx, TONE, type Tone } from "./tone";

/**
 * Small status label, e.g. "Internship", "Resume ready". Short labels stay on one
 * line; long ones (a pay note, a board description) wrap inside the badge
 * instead of pushing past the card.
 */
export function Badge({ tone = "slate", icon, children, className }: { tone?: Tone; icon?: IconName; children: React.ReactNode; className?: string }) {
  const t = TONE[tone];
  return (
    <span className={cx("inline-flex max-w-full items-center gap-1 rounded-[10px] border px-2 py-0.5 text-[11px] leading-snug font-semibold", t.soft, t.ink, t.line, className)}>
      {icon && <Icon name={icon} className="size-3" />}
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </span>
  );
}

/** Neutral tag for skills / keywords. */
export function Chip({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex max-w-full items-center rounded-lg bg-surface-2 px-2.5 py-1 text-xs font-medium text-ink-2 ring-1 ring-line [overflow-wrap:anywhere]">{children}</span>;
}

/** Highlighted figure pill, e.g. salary "₹20 LPA". Long text (a raw salary line) wraps, right-aligned, within half the row. */
export function Pill({ tone = "blue", children }: { tone?: Tone; children: React.ReactNode }) {
  const t = TONE[tone];
  return (
    <span className={cx("inline-flex max-w-[50%] shrink-0 items-center rounded-xl border px-2.5 py-1 text-right text-sm leading-snug font-bold [overflow-wrap:anywhere]", t.soft, t.ink, t.line)}>
      {children}
    </span>
  );
}
