import Link from "next/link";
import { ON_YOUR_LIST } from "@/apply/kits";
import { IST_DATETIME } from "@/components/jobs/format";
import { SHORTLIST_INCLUDE, ShortlistCard } from "@/components/jobs/shortlist-card";
import { EmptyState, Notice, PageHeader, Tabs } from "@/components/ui";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";
export const metadata = { title: "Shortlist" };

const UNKNOWN_PAY = { status: "new", closedAt: null, eligibility: "ok", salaryStatus: "unknown", fitScore: { gte: 7 } };

export default async function ShortlistPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab: raw } = await searchParams;
  const tab = raw === "pay" ? "pay" : "list";
  const [jobs, listCount, payCount, awaiting, lastRanked] = await Promise.all([
    tab === "pay"
      ? prisma.job.findMany({ where: UNKNOWN_PAY, orderBy: { score: "desc" }, take: 20, include: SHORTLIST_INCLUDE })
      : prisma.job.findMany({ where: { status: { in: ON_YOUR_LIST }, closedAt: null }, orderBy: { score: "desc" }, include: SHORTLIST_INCLUDE }),
    prisma.job.count({ where: { status: { in: ON_YOUR_LIST }, closedAt: null } }),
    prisma.job.count({ where: UNKNOWN_PAY }),
    prisma.job.count({ where: { status: "new", closedAt: null, eligibility: { in: ["ok", "location_unclear"] }, fitScore: null } }),
    prisma.job.aggregate({ _max: { rankedAt: true } }),
  ]);
  const ranked = lastRanked._max.rankedAt ? IST_DATETIME.format(lastRanked._max.rankedAt) : "never";

  return (
    <main className="space-y-5">
      <PageHeader title="Shortlist" subtitle={`Best matches first · ranked ${ranked}`} />

      <Tabs
        items={[
          { href: "/shortlist", label: "On your list", count: listCount, active: tab === "list" },
          { href: "/shortlist?tab=pay", label: "Pay not listed", count: Math.min(payCount, 20), active: tab === "pay" },
        ]}
      />

      {tab === "pay" && jobs.length > 0 && (
        <Notice tone="blue" title="Good fits that don't state pay">
          Never applied to automatically. Worth a look if the company is one you'd want anyway.
        </Notice>
      )}

      {jobs.length ? (
        <ul className="space-y-4">
          {jobs.map((j) => (
            <ShortlistCard key={j.id} job={j} />
          ))}
        </ul>
      ) : (
        <EmptyState icon="bookmark" title={tab === "pay" ? "Nothing here right now" : "No matches yet"}>
          {tab === "pay" ? "Strong fits without listed pay show up here." : "Nothing passes every rule yet. New jobs are fetched and reviewed every night."}
        </EmptyState>
      )}

      <p className="text-center text-xs text-ink-3">
        {awaiting.toLocaleString("en-IN")} eligible jobs are waiting for a review (25 per night, best first). Everything else is under{" "}
        <Link href="/jobs" className="font-semibold text-primary hover:underline">
          Jobs
        </Link>
        .
      </p>
    </main>
  );
}
