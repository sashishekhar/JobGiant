import { CompanyCard, FETCHED_BOARDS, RADAR_VIA } from "@/components/radar/company-card";
import { EmptyState, PageHeader, Tabs } from "@/components/ui";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";
export const metadata = { title: "Startup radar" };

export default async function RadarPage({ searchParams }: { searchParams: Promise<{ via?: string }> }) {
  const { via } = await searchParams;
  const [companies, counts, boards] = await Promise.all([
    prisma.company.findMany({
      where: { discoveredVia: via ? via : { not: null }, blocked: false },
      orderBy: [{ radarScore: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
      take: 100,
      include: { _count: { select: { jobs: { where: { closedAt: null, eligibility: "ok" } } } } },
    }),
    prisma.company.groupBy({ by: ["discoveredVia"], where: { discoveredVia: { not: null }, blocked: false }, _count: true }),
    prisma.company.count({ where: { discoveredVia: { not: null }, blocked: false, atsType: { in: [...FETCHED_BOARDS] } } }),
  ]);
  const total = counts.reduce((n, c) => n + c._count, 0);

  return (
    <main className="space-y-5">
      <PageHeader
        title="Startup radar"
        subtitle={`${total} companies from funding news, YC and Hacker News · ${boards} with a job board fetched nightly. Best prospects first.`}
      />

      <Tabs
        items={[
          { href: "/radar", label: "All", count: total, active: !via },
          ...counts.map((c) => ({
            href: `/radar?via=${c.discoveredVia}`,
            label: RADAR_VIA[c.discoveredVia!] ?? c.discoveredVia!,
            count: c._count,
            active: via === c.discoveredVia,
          })),
        ]}
      />

      {companies.length ? (
        <ul className="space-y-3">
          {companies.map((c) => (
            <CompanyCard key={c.id} c={c} />
          ))}
        </ul>
      ) : (
        <EmptyState icon="radar" title="No companies yet">
          The radar reads funding news, YC and Hacker News every night.
        </EmptyState>
      )}
    </main>
  );
}
