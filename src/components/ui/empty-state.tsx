import { Icon, type IconName } from "./icons";

/** Friendly placeholder when a list is empty. */
export function EmptyState({ icon = "inbox", title, children }: { icon?: IconName; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-3xl border border-dashed border-line-strong bg-surface/60 px-6 py-10 text-center">
      <span className="flex size-12 items-center justify-center rounded-2xl bg-surface-2 text-ink-3">
        <Icon name={icon} className="size-6" />
      </span>
      <div className="mt-3 font-bold">{title}</div>
      {children && <div className="mt-1 max-w-sm text-sm text-ink-3">{children}</div>}
    </div>
  );
}
