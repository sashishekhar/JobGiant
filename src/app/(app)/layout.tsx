import { requireUser } from "@/auth";
import { LIVE_KIT } from "@/apply/kits";
import { AppNav } from "@/components/nav/app-nav";
import { prisma } from "@/lib/db";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireUser();
  // Badges on the tabs: things waiting on you. Never let them break the page.
  const [kits, drafts] = await Promise.all([
    prisma.application.count({ where: { status: { in: ["needs_review", "blocked", "failed"] }, ...LIVE_KIT } }).catch(() => 0),
    prisma.outreach.count({ where: { status: "drafted" } }).catch(() => 0),
  ]);

  return (
    <div className="min-h-dvh">
      <AppNav counts={{ shortlist: kits, outreach: drafts }} />
      <div className="mx-auto max-w-3xl px-4 pt-5 pb-[calc(6rem+env(safe-area-inset-bottom))] md:pb-16">{children}</div>
    </div>
  );
}
