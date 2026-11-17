import { cx } from "./tone";

/** The white rounded surface everything sits on. */
export function Card({ as: Tag = "section", className, children }: { as?: "section" | "li" | "div" | "article"; className?: string; children: React.ReactNode }) {
  return <Tag className={cx("rounded-3xl border border-line bg-surface p-4 shadow-card sm:p-5", className)}>{children}</Tag>;
}

/** Card heading row: small uppercase title, optional action on the right. */
export function CardTitle({ children, action, hint }: { children: React.ReactNode; action?: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-start justify-between gap-3">
      <div>
        <h2 className="text-[13px] font-bold tracking-wide text-ink-2 uppercase">{children}</h2>
        {hint && <p className="mt-0.5 text-xs text-ink-3">{hint}</p>}
      </div>
      {action}
    </div>
  );
}

/** Inset grey panel inside a card (stat strips, email bodies). */
export function Inset({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cx("rounded-2xl border border-line bg-surface-2", className)}>{children}</div>;
}
