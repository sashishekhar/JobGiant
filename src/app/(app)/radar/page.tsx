import Link from "next/link";
import { prisma } from "@/lib/db";
import { ignoreCompanyAction } from "../actions";

export const dynamic = "force-dynamic";

const FETCHED = new Set(["greenhouse", "lever", "ashby"]);
const STAGE: Record<string, string> = { pre_seed: "Pre-seed", seed: "Seed", series_a: "Series A", series_b: "Series B", series_c_plus: "Series C+" };
const VIA: Record<string, string> = { funding: "funding news", yc: "YC", hn: "Hacker News" };
const DATE = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" });

export default async function RadarPage({ searchParams }: { searchParams: Promise<{ via?: string }> }) {
  const { via } = await searchParams;
  const where = { discoveredVia: via ? via : { not: null }, blocked: false };
  const [companies, counts, boards] = await Promise.all([
    prisma.company.findMany({
      where,
      orderBy: [{ radarScore: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
      take: 100,
      include: { _count: { select: { jobs: { where: { closedAt: null, eligibility: "ok" } } } } },
    }),
    prisma.company.groupBy({ by: ["discoveredVia"], where: { discoveredVia: { not: null }, blocked: false }, _count: true }),
    prisma.company.count({ where: { discoveredVia: { not: null }, blocked: false, atsType: { in: [...FETCHED] } } }),
  ]);
  const total = counts.reduce((n, c) => n + c._count, 0);

  return (
    <main className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold">Startup radar</h1>
        <p className="text-xs text-slate-500">
          {total} companies found from funding news, YC and Hacker News · {boards} with a job board fetched nightly. Best prospects first.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {[["All", undefined, total] as const, ...counts.map((c) => [VIA[c.discoveredVia!] ?? c.discoveredVia!, c.discoveredVia!, c._count] as const)].map(([label, value, n]) => (
          <Link
            key={label}
            href={value ? `/radar?via=${value}` : "/radar"}
            className={`rounded-full border px-3 py-1 text-xs ${(value ?? "") === (via ?? "") ? "border-blue-500 bg-blue-950 text-blue-200" : "border-slate-700 text-slate-400"}`}
          >
            {label} <span className="opacity-60">{n}</span>
          </Link>
        ))}
      </div>

      <ul className="space-y-2">
        {companies.map((c) => {
          const board = c.atsType
            ? FETCHED.has(c.atsType)
              ? { text: `${c.atsType} board · ${c._count.jobs} eligible job${c._count.jobs === 1 ? "" : "s"}`, cls: "text-emerald-400" }
              : { text: `jobs on ${c.atsType} (not fetched)`, cls: "text-slate-400" }
            : c.radarCheckedAt
              ? { text: "no job board found", cls: "text-slate-500" }
              : { text: "not checked yet", cls: "text-slate-600" };
          return (
            <li key={c.id} className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-medium">
                    {c.website ? (
                      <a href={c.website} target="_blank" className="hover:underline">
                        {c.name}
                      </a>
                    ) : (
                      c.name
                    )}
                    {c.payTier && c.payTier !== "T3" && <span className="ml-2 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-normal text-slate-400">{c.payTier}</span>}
                  </div>
                  {c.description && <div className="text-xs text-slate-400">{c.description}</div>}
                </div>
                {c.radarScore !== null && <div className="shrink-0 text-sm font-semibold text-slate-300">{c.radarScore}</div>}
              </div>
              <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-slate-500">
                {c.fundingStage && (
                  <span className="text-slate-300">
                    {STAGE[c.fundingStage] ?? c.fundingStage}
                    {c.lastRoundUsdM ? ` · $${c.lastRoundUsdM}M` : ""}
                    {c.lastRoundDate ? ` · ${DATE.format(c.lastRoundDate)}` : ""}
                  </span>
                )}
                <span>via {VIA[c.discoveredVia ?? ""] ?? c.discoveredVia}</span>
                <span className={board.cls}>
                  {c.careersUrl ? (
                    <a href={c.careersUrl} target="_blank" className="underline">
                      {board.text}
                    </a>
                  ) : (
                    board.text
                  )}
                </span>
                {c.hiringEmail && <span className="text-blue-300">✉ {c.hiringEmail}</span>}
              </div>
              <form action={ignoreCompanyAction} className="mt-2">
                <input type="hidden" name="companyId" value={c.id} />
                <button className="text-xs text-slate-600 hover:text-slate-300">Ignore company</button>
              </form>
            </li>
          );
        })}
      </ul>
    </main>
  );
}
