import type { WeekStats } from "@/notify/weekly";
import { Icon, type IconName } from "@/components/ui/icons";
import { cx } from "@/components/ui/tone";

const n = (x: number) => x.toLocaleString("en-IN");

/**
 * The last 7 days as bars: found → passed → shortlisted → applied.
 * Square-root widths, so 2,000 found and 3 applied are both visible.
 */
export function Funnel({ week }: { week: WeekStats }) {
  const applied = week.applied.auto + week.applied.manual;
  const steps: { label: string; value: number; icon: IconName; bar: string; note?: string }[] = [
    { label: "Found", value: week.found, icon: "search", bar: "bg-slate-ink/25" },
    { label: "Passed filters", value: week.passed, icon: "filter", bar: "bg-blue-ink/40" },
    { label: "Shortlisted", value: week.shortlisted, icon: "bookmark", bar: "bg-violet-ink/50" },
    {
      label: "Applied",
      value: applied,
      icon: "send",
      bar: "bg-green-ink/60",
      note: applied ? `${week.applied.auto} auto · ${week.applied.manual} by you` : undefined,
    },
  ];
  const top = Math.sqrt(Math.max(1, ...steps.map((s) => s.value)));

  return (
    <ol className="space-y-2.5">
      {steps.map((s) => (
        <li key={s.label} className="space-y-1">
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <span className="inline-flex items-center gap-1.5 font-semibold text-ink-2">
              <Icon name={s.icon} className="size-3.5 text-ink-3" />
              {s.label}
              {s.note && <span className="text-xs font-normal text-ink-3">· {s.note}</span>}
            </span>
            <span className="font-extrabold tabular-nums">{n(s.value)}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-surface-2">
            <div className={cx("h-full rounded-full", s.bar)} style={{ width: `${s.value ? Math.max(3, (Math.sqrt(s.value) / top) * 100) : 0}%` }} />
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Three small figures for the week's emails. */
export function EmailStats({ week }: { week: WeekStats }) {
  const items = [
    ["Drafted", week.emails.drafted],
    ["Sent", week.emails.sent],
    [week.emails.replies === 1 ? "Reply" : "Replies", week.emails.replies],
  ] as const;
  return (
    <div className="grid grid-cols-3 divide-x divide-line rounded-2xl border border-line bg-surface-2">
      {items.map(([label, value]) => (
        <div key={label} className="px-3 py-2.5 text-center">
          <div className="text-lg font-extrabold tabular-nums">{n(value)}</div>
          <div className="text-[11px] font-semibold text-ink-3">{label}</div>
        </div>
      ))}
    </div>
  );
}
