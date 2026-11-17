import Link from "next/link";
import { cx } from "./tone";

export interface TabItem {
  href: string;
  label: string;
  count?: number;
  active: boolean;
}

/** Segmented pill tabs with counts, e.g. "To send (4) | Sent (2)". Links, so every tab has a URL. */
export function Tabs({ items, className }: { items: TabItem[]; className?: string }) {
  return (
    <nav className={cx("no-scrollbar -mx-4 overflow-x-auto px-4", className)}>
      <div className="inline-flex gap-1 rounded-2xl border border-line bg-surface p-1 shadow-card">
        {items.map((t) => (
          <Link
            key={t.href}
            href={t.href}
            aria-current={t.active ? "page" : undefined}
            className={cx(
              "flex items-center gap-1.5 rounded-xl px-3 py-2 text-[13px] font-semibold whitespace-nowrap transition sm:px-3.5 sm:text-sm",
              t.active ? "bg-primary text-on-primary shadow-sm" : "text-ink-2 hover:bg-surface-2 hover:text-ink",
            )}
          >
            {t.label}
            {t.count !== undefined && (
              <span className={cx("rounded-full px-1.5 text-[11px] tabular-nums", t.active ? "bg-white/20" : "bg-surface-2 text-ink-3")}>{t.count}</span>
            )}
          </Link>
        ))}
      </div>
    </nav>
  );
}
