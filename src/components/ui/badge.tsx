import { Icon, type IconName } from "./icons";
import { cx, TONE, type Tone } from "./tone";

/** Small status label, e.g. "Internship", "Resume ready". */
export function Badge({ tone = "slate", icon, children, className }: { tone?: Tone; icon?: IconName; children: React.ReactNode; className?: string }) {
  const t = TONE[tone];
  return (
    <span className={cx("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap", t.soft, t.ink, t.line, className)}>
      {icon && <Icon name={icon} className="size-3" />}
      {children}
    </span>
  );
}

/** Neutral tag for skills / keywords. */
export function Chip({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex items-center rounded-lg bg-surface-2 px-2.5 py-1 text-xs font-medium text-ink-2 ring-1 ring-line">{children}</span>;
}

/** Highlighted figure pill, e.g. salary "₹20 LPA". */
export function Pill({ tone = "blue", children }: { tone?: Tone; children: React.ReactNode }) {
  const t = TONE[tone];
  return <span className={cx("inline-flex items-center rounded-xl border px-2.5 py-1 text-sm font-bold whitespace-nowrap", t.soft, t.ink, t.line)}>{children}</span>;
}
