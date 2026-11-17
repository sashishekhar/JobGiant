import Link from "next/link";
import { Icon, type IconName } from "./icons";
import { cx, TONE, type Tone } from "./tone";

/** Big-number tile for the dashboard. */
export function StatTile({ label, value, icon, tone = "blue", href }: { label: string; value: React.ReactNode; icon: IconName; tone?: Tone; href?: string }) {
  const t = TONE[tone];
  const body = (
    <>
      <span className={cx("flex size-9 items-center justify-center rounded-xl", t.soft, t.ink)}>
        <Icon name={icon} className="size-[18px]" />
      </span>
      <div className="mt-3 text-2xl font-extrabold tracking-tight tabular-nums">{value}</div>
      <div className="text-xs font-medium text-ink-3">{label}</div>
    </>
  );
  const cls = "block rounded-3xl border border-line bg-surface p-4 shadow-card transition";
  return href ? (
    <Link href={href} className={cx(cls, "hover:-translate-y-0.5 hover:border-line-strong")}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** One cell of a stat strip: icon + value + small label. */
export interface StripItem {
  icon: IconName;
  value: React.ReactNode;
  label?: string;
  tone?: Tone;
}

/** The grey strip of 2–4 key figures inside a card (fit · score · posted). */
export function StatStrip({ items }: { items: StripItem[] }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-2xl border border-line bg-surface-2 px-3 py-2.5">
      {items.map((it, i) => (
        <div key={i} className={cx("flex min-w-0 items-center gap-1.5 text-sm", i > 0 && i === items.length - 1 && "justify-end", it.tone ? TONE[it.tone].ink : "text-ink-2")}>
          <Icon name={it.icon} className="size-4" />
          <span className="truncate font-semibold tabular-nums">{it.value}</span>
          {it.label && <span className="hidden text-xs text-ink-3 sm:inline">{it.label}</span>}
        </div>
      ))}
    </div>
  );
}
