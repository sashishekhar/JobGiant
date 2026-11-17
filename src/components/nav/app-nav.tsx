"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "@/components/ui/icons";
import { LogoMark } from "@/components/ui/logo";
import { cx } from "@/components/ui/tone";

export interface NavCounts {
  shortlist: number; // applications waiting on you
  outreach: number; // drafts to send
}

const ITEMS: { href: string; label: string; icon: IconName; count?: keyof NavCounts }[] = [
  { href: "/", label: "Home", icon: "home" },
  { href: "/shortlist", label: "Shortlist", icon: "bookmark", count: "shortlist" },
  { href: "/jobs", label: "Jobs", icon: "briefcase" },
  { href: "/outreach", label: "Outreach", icon: "mail", count: "outreach" },
  { href: "/radar", label: "Radar", icon: "radar" },
];

const isActive = (path: string, href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`));

function Dot({ n }: { n: number | undefined }) {
  if (!n) return null;
  return (
    <span className="absolute -top-1.5 left-1/2 ml-1.5 min-w-4 rounded-full bg-accent px-1 text-center text-[10px] leading-4 font-bold text-white tabular-nums">
      {n > 99 ? "99+" : n}
    </span>
  );
}

/** Top bar everywhere; tabs inline on wide screens and as a bottom bar on phones. */
export function AppNav({ counts }: { counts: NavCounts }) {
  // Job pages (resume, apply kit) belong to the shortlist tab.
  const raw = usePathname();
  const path = /^\/jobs\/\d+/.test(raw) ? "/shortlist" : raw;
  const settingsActive = isActive(path, "/settings");

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-line/70 bg-bg/80 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-3 px-4">
          <Link href="/" className="flex items-center gap-2.5 font-extrabold tracking-tight">
            <LogoMark className="size-8 text-xs" />
            <span className="text-[17px]">JobGiant</span>
          </Link>
          <nav className="ml-4 hidden items-center gap-1 md:flex">
            {ITEMS.map((it) => (
              <Link
                key={it.href}
                href={it.href}
                aria-current={isActive(path, it.href) ? "page" : undefined}
                className={cx(
                  "relative flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-semibold transition",
                  isActive(path, it.href) ? "bg-surface text-ink shadow-card" : "text-ink-3 hover:text-ink",
                )}
              >
                {it.label}
                {it.count && counts[it.count] > 0 && (
                  <span className="rounded-full bg-accent px-1.5 text-[10px] leading-4 font-bold text-white tabular-nums">{counts[it.count]}</span>
                )}
              </Link>
            ))}
          </nav>
          <Link
            href="/settings"
            aria-label="Settings"
            aria-current={settingsActive ? "page" : undefined}
            className={cx(
              "ml-auto flex size-9 items-center justify-center rounded-xl border transition",
              settingsActive ? "border-line bg-surface text-ink shadow-card" : "border-transparent text-ink-3 hover:bg-surface hover:text-ink",
            )}
          >
            <Icon name="sliders" className="size-[18px]" />
          </Link>
        </div>
      </header>

      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden">
        <div className="mx-auto grid max-w-md grid-cols-5">
          {ITEMS.map((it) => {
            const active = isActive(path, it.href);
            return (
              <Link
                key={it.href}
                href={it.href}
                aria-current={active ? "page" : undefined}
                className={cx("flex flex-col items-center gap-1 py-2.5 text-[11px] font-semibold transition", active ? "text-primary" : "text-ink-3")}
              >
                <span className="relative">
                  <Icon name={it.icon} className="size-[22px]" strokeWidth={active ? 2.2 : 1.8} />
                  <Dot n={it.count ? counts[it.count] : undefined} />
                </span>
                {it.label}
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
}
