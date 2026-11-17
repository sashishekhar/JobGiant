import { OUTREACH_INCLUDE, OutreachCard } from "@/components/outreach/outreach-card";
import { EmptyState, PageHeader, Tabs } from "@/components/ui";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { getProfile } from "@/lib/settings";

export const dynamic = "force-dynamic";
export const metadata = { title: "Outreach" };

const TABS = [
  ["drafted", "To send"],
  ["sent", "Sent"],
  ["replied", "Answered"],
  ["all", "All"],
] as const;
type Tab = (typeof TABS)[number][0];

const WHERE: Record<Tab, Prisma.OutreachWhereInput> = {
  drafted: { status: "drafted" },
  sent: { status: "sent" },
  replied: { status: { in: ["replied", "opted_out", "bounced"] } },
  all: {},
};

const EMPTY: Record<Tab, string> = {
  drafted: "New drafts appear here after the nightly run.",
  sent: "Emails you mark as sent show up here, with a follow-up a week later.",
  replied: "Replies, no's and bounces you mark land here.",
  all: "Nothing drafted yet. Outreach needs contacts: a Hunter key, or companies that publish a hiring email.",
};

export default async function OutreachPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab: raw } = await searchParams;
  const counts = await Promise.all(TABS.map(([t]) => prisma.outreach.count({ where: WHERE[t] })));
  const tab: Tab = TABS.some(([t]) => t === raw) ? (raw as Tab) : counts[0] ? "drafted" : "all";
  const [rows, profile] = await Promise.all([
    prisma.outreach.findMany({ where: WHERE[tab], orderBy: { updatedAt: "desc" }, take: 100, include: OUTREACH_INCLUDE }),
    getProfile().catch(() => null),
  ]);

  return (
    <main className="space-y-5">
      <PageHeader
        title="Outreach"
        subtitle="Emails to founders and hiring managers, and referral asks at big companies. Nothing is sent for you: send from your own mail, then mark it."
      />

      <Tabs items={TABS.map(([t, label], i) => ({ href: `/outreach?tab=${t}`, label, count: counts[i], active: t === tab }))} />

      {rows.length ? (
        <ul className="space-y-4">
          {rows.map((o) => (
            <OutreachCard key={o.id} o={o} account={profile?.email ?? null} />
          ))}
        </ul>
      ) : (
        <EmptyState icon="mail" title="Nothing here yet">
          {EMPTY[tab]}
        </EmptyState>
      )}
    </main>
  );
}
