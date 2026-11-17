import Link from "next/link";
import { Icon } from "./icons";

/** Page title block: optional back link, title, one-line subtitle, actions on the right. */
export function PageHeader({
  title,
  subtitle,
  back,
  actions,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  back?: { href: string; label: string };
  actions?: React.ReactNode;
}) {
  return (
    <header className="space-y-1">
      {back && (
        <Link href={back.href} className="inline-flex items-center gap-1 text-xs font-semibold text-ink-3 hover:text-ink">
          <Icon name="arrowLeft" className="size-3.5" />
          {back.label}
        </Link>
      )}
      <div className="flex items-end justify-between gap-3">
        <h1 className="text-2xl leading-tight font-extrabold tracking-tight">{title}</h1>
        {actions}
      </div>
      {subtitle && <p className="text-sm text-ink-3">{subtitle}</p>}
    </header>
  );
}
