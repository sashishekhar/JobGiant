import Link from "next/link";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

const SKIP_REASON: Record<string, string> = {
  location: "not open to India",
  location_unclear: "location unclear",
  office_role_company: "office role, not a T1/T2 company",
  office_role_pay: "office role, pay only meets the remote floor",
  salary_below_floor: "pay below floor",
  experience: "asks for too much experience",
  needs_enrollment: "needs current enrollment",
  graduation_year: "for another graduating batch",
  duplicate: "duplicate",
  blocked_company: "company ignored",
};
const DATE = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });

function salaryText(job: { salaryMin: number | null; salaryMax: number | null; currency: string | null; salaryRaw: string | null }) {
  if (job.salaryRaw) return job.salaryRaw;
  if (!job.salaryMin && !job.salaryMax) return null;
  const fmt = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
  const range = [job.salaryMin, job.salaryMax].filter((n): n is number => Boolean(n)).map(fmt).join("–");
  return `${job.currency ?? ""} ${range}`.trim();
}

export default async function JobsPage({ searchParams }: { searchParams: Promise<{ source?: string; page?: string }> }) {
  const { source, page: pageParam } = await searchParams;
  const page = Math.max(1, Number(pageParam) || 1);
  const where = { closedAt: null, ...(source ? { source } : {}) };

  const [jobs, total, sources] = await Promise.all([
    prisma.job.findMany({
      where,
      orderBy: [{ score: { sort: "desc", nulls: "last" } }, { postedAt: { sort: "desc", nulls: "last" } }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { company: { select: { name: true, payTier: true } } },
    }),
    prisma.job.count({ where }),
    prisma.job.groupBy({ by: ["source"], where: { closedAt: null }, _count: true, orderBy: { source: "asc" } }),
  ]);

  const chip = (label: string, value?: string, count?: number) => {
    const active = (value ?? "") === (source ?? "");
    return (
      <Link
        key={label}
        href={value ? `/jobs?source=${value}` : "/jobs"}
        className={`rounded-full border px-3 py-1 text-xs ${active ? "border-blue-500 bg-blue-950 text-blue-200" : "border-slate-700 text-slate-400"}`}
      >
        {label}
        {count !== undefined && <span className="ml-1 opacity-60">{count}</span>}
      </Link>
    );
  };

  return (
    <main className="space-y-4">
      <div className="flex items-baseline justify-between">
        <h1 className="text-lg font-semibold">Open jobs</h1>
        <span className="text-xs text-slate-500">{total} matching · best score first</span>
      </div>

      <div className="flex flex-wrap gap-2">
        {chip("All")}
        {sources.map((s) => chip(s.source, s.source, s._count))}
      </div>

      <ul className="space-y-2">
        {jobs.map((job) => {
          const salary = salaryText(job);
          return (
            <li key={job.id}>
              <a
                href={job.url}
                target="_blank"
                className="block rounded-xl border border-slate-800 bg-slate-900/60 p-3 hover:border-slate-600"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="font-medium leading-snug">
                    {job.title}
                    {job.engagement === "internship" && (
                      <span className="ml-2 rounded bg-violet-950 px-1.5 py-0.5 align-middle text-[10px] font-normal text-violet-300">
                        Internship
                      </span>
                    )}
                  </div>
                  {job.postedAt && <span className="shrink-0 text-xs text-slate-500">{DATE.format(job.postedAt)}</span>}
                </div>
                <div className="mt-1 text-sm text-slate-300">
                  {job.company.name}
                  {job.company.payTier && job.company.payTier !== "T3" && (
                    <span className="ml-2 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">{job.company.payTier}</span>
                  )}
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-slate-500">
                  {job.fitScore !== null && <span className="text-emerald-400">fit {job.fitScore}/10</span>}
                  {job.eligibility && job.eligibility !== "ok" && (
                    <span className="text-amber-400/80">{SKIP_REASON[job.eligibility] ?? job.eligibility}</span>
                  )}
                  <span>{job.locationRaw ?? "location not listed"}</span>
                  {salary && <span className="text-emerald-400">{salary}</span>}
                  <span>{job.source}</span>
                </div>
              </a>
            </li>
          );
        })}
      </ul>

      <div className="flex justify-between text-sm">
        {page > 1 ? (
          <Link href={`/jobs?${new URLSearchParams({ ...(source ? { source } : {}), page: String(page - 1) })}`}>← Newer</Link>
        ) : (
          <span />
        )}
        {page * PAGE_SIZE < total && (
          <Link href={`/jobs?${new URLSearchParams({ ...(source ? { source } : {}), page: String(page + 1) })}`}>Older →</Link>
        )}
      </div>
    </main>
  );
}
