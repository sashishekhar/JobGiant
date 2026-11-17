import { Icon, type IconName } from "./icons";
import { cx, TONE, type Tone } from "./tone";

const DEFAULT_ICON: Partial<Record<Tone, IconName>> = { amber: "alert", red: "alert", green: "checkCircle", blue: "info", violet: "users", orange: "zap" };

/** Tinted callout: a heading line plus optional details and an action. */
export function Notice({
  tone = "amber",
  icon,
  title,
  children,
  action,
  className,
}: {
  tone?: Tone;
  icon?: IconName;
  title?: React.ReactNode;
  children?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  const t = TONE[tone];
  return (
    <div className={cx("rounded-2xl border p-3", t.soft, t.line, className)}>
      <div className="flex items-start gap-2.5">
        <Icon name={icon ?? DEFAULT_ICON[tone] ?? "info"} className={cx("mt-0.5 size-4", t.ink)} />
        <div className={cx("min-w-0 flex-1 text-sm", t.ink)}>
          {title && <div className="font-semibold">{title}</div>}
          {children && <div className={cx(Boolean(title) && "mt-0.5", "text-[13px] leading-relaxed opacity-90")}>{children}</div>}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
    </div>
  );
}
