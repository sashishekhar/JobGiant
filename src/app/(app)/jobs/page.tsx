import Link from "next/link";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { JobFilters, type FilterField, type Option } from "./filters";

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
  agency: "recruitment agency or consultancy",
};

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  shortlisted: { label: "Shortlisted", cls: "bg-emerald-950 text-emerald-300" },
  tailored: { label: "Resume ready", cls: "bg-emerald-950 text-emerald-300" },
  applied: { label: "Applied", cls: "bg-blue-950 text-blue-300" },
  manual: { label: "Apply by hand", cls: "bg-amber-950 text-amber-300" },
  dismissed: { label: "Dismissed", cls: "bg-slate-800 text-slate-400" },
  closed: { label: "Closed", cls: "bg-slate-800 text-slate-400" },
};

// ---------- filters (all in the URL, so a view can be bookmarked) ----------

const FILTER_KEYS = ["q", "status", "sort", "why", "type", "where", "pay", "company", "fit", "posted", "source"] as const;
type Filters = Record<(typeof FILTER_KEYS)[number], string>;

const TYPE: Option[] = [["", "Any type"], ["fulltime", "Full-time"], ["internship", "Internship"], ["contract", "Contract"]];
const WHERE: Option[] = [["", "Anywhere"], ["A", "Remote from India"], ["B", "India, hybrid"], ["C", "India, office"], ["D", "Abroad, sponsored"], ["X", "Not open to India"]];
const PAY: Option[] = [["", "Any pay"], ["pass", "Above the floor"], ["likely", "Likely above"], ["unknown", "Pay not listed"], ["below", "Below the floor"]];
const COMPANY: Option[] = [["", "Any company"], ["T1", "T1 companies"], ["T2", "T2 companies"], ["T12", "T1 or T2"]];
const FIT: Option[] = [["", "Any fit"], ["reviewed", "Reviewed by Claude"], ["8", "Fit 8+"], ["7", "Fit 7+"], ["6", "Fit 6+"], ["5", "Fit 5+"]];
const POSTED: Option[] = [["", "Posted any time"], ["1", "Last 24 hours"], ["3", "Last 3 days"], ["7", "Last week"], ["14", "Last 2 weeks"], ["30", "Last month"]];
const SORT: Option[] = [["", "Best score first"], ["newest", "Newest first"], ["fit", "Best fit first"], ["pay", "Highest pay first"]];

function whereFor(f: Filters): Prisma.JobWhereInput {
  const and: Prisma.JobWhereInput[] = [f.status === "closed" ? { closedAt: { not: null } } : { closedAt: null }];
  if (f.status === "shortlist") and.push({ status: { in: ["shortlisted", "tailored"] } });
  else if (f.status && f.status !== "closed") and.push({ status: f.status });
  if (f.why) and.push({ eligibility: f.why });
  if (f.type === "fulltime") and.push({ OR: [{ engagement: null }, { engagement: "fte" }] });
  if (f.type === "internship") and.push({ engagement: "internship" });
  if (f.type === "contract") and.push({ engagement: { in: ["contractor", "eor"] } });
  if (f.where) and.push({ locationTier: f.where });
  if (f.pay === "pass") and.push({ salaryStatus: "confirmed_pass" });
  if (f.pay === "likely") and.push({ salaryStatus: "likely_pass" });
  if (f.pay === "unknown") and.push({ OR: [{ salaryStatus: "unknown" }, { salaryStatus: null }] });
  if (f.pay === "below") and.push({ salaryStatus: { in: ["unlikely", "fail"] } });
  if (f.company === "T12") and.push({ company: { payTier: { in: ["T1", "T2"] } } });
  else if (f.company) and.push({ company: { payTier: f.company } });
  if (f.fit === "reviewed") and.push({ fitScore: { not: null } });
  else if (Number(f.fit)) and.push({ fitScore: { gte: Number(f.fit) } });
  if (Number(f.posted)) {
    const since = new Date(Date.now() - Number(f.posted) * 86_400_000);
    and.push({ OR: [{ postedAt: { gte: since } }, { postedAt: null, firstSeen: { gte: since } }] });
  }
  if (f.source) and.push({ source: f.source });
  const q = f.q.trim();
  if (q) and.push({ OR: [{ title: { contains: q, mode: "insensitive" } }, { company: { name: { contains: q, mode: "insensitive" } } }] });
  return { AND: and };
}

function orderFor(sort: string): Prisma.JobOrderByWithRelationInput[] {
  const newest: Prisma.JobOrderByWithRelationInput[] = [{ postedAt: { sort: "desc", nulls: "last" } }, { firstSeen: "desc" }];
  if (sort === "newest") return newest;
  if (sort === "fit") return [{ fitScore: { sort: "desc", nulls: "last" } }, { score: { sort: "desc", nulls: "last" } }];
  if (sort === "pay") return [{ baseInrEst: { sort: "desc", nulls: "last" } }, { stipendInrMonth: { sort: "desc", nulls: "last" } }, ...newest];
  return [{ score: { sort: "desc", nulls: "last" } }, ...newest];
}

function salaryText(job: { salaryMin: number | null; salaryMax: number | null; currency: string | null; salaryRaw: string | null }) {
  if (job.salaryRaw) return job.salaryRaw;
  if (!job.salaryMin && !job.salaryMax) return null;
  const fmt = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
  const range = [job.salaryMin, job.salaryMax].filter((n): n is number => Boolean(n)).map(fmt).join("–");
  return `${job.currency ?? ""} ${range}`.trim();
}

const DATE = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });
const withCount = (label: string, n: number | undefined) => (n === undefined ? label : `${label} (${n})`);

export default async function JobsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const f = Object.fromEntries(FILTER_KEYS.map((k) => [k, typeof params[k] === "string" ? params[k] : ""])) as Filters;
  const page = Math.max(1, Number(params.page) || 1);
  const where = whereFor(f);

  const [jobs, total, statuses, closed, sources] = await Promise.all([
    prisma.job.findMany({
      where,
      orderBy: orderFor(f.sort),
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { company: { select: { name: true, payTier: true } } },
    }),
    prisma.job.count({ where }),
    prisma.job.groupBy({ by: ["status"], where: { closedAt: null }, _count: true }),
    prisma.job.count({ where: { closedAt: { not: null } } }),
    prisma.job.groupBy({ by: ["source"], where: { closedAt: null }, _count: true, orderBy: { source: "asc" } }),
  ]);

  // Counts next to statuses and sources are over all open jobs, not the current filters.
  const n = Object.fromEntries(statuses.map((s) => [s.status, s._count]));
  const open = statuses.reduce((sum, s) => sum + s._count, 0);
  const STATUS: Option[] = [
    ["", withCount("All open", open)],
    ["shortlist", withCount("Shortlisted", (n.shortlisted ?? 0) + (n.tailored ?? 0))],
    ["new", withCount("Passed filters, not shortlisted", n.new ?? 0)],
    ["skipped", withCount("Filtered out", n.skipped ?? 0)],
    ["applied", withCount("Applied", n.applied ?? 0)],
    ["manual", withCount("Apply by hand", n.manual ?? 0)],
    ["dismissed", withCount("Dismissed by you", n.dismissed ?? 0)],
    ["closed", withCount("Closed", closed)],
  ];
  const WHY: Option[] = [["", "Any reason"], ...Object.entries(SKIP_REASON).map(([k, label]): Option => [k, `Filtered: ${label}`])];
  const SOURCE: Option[] = [["", "Any source"], ...sources.map((s): Option => [s.source, withCount(s.source, s._count)])];

  const main: FilterField[] = [
    { name: "status", options: STATUS },
    { name: "sort", options: SORT },
  ];
  const more: FilterField[] = [
    { name: "type", options: TYPE },
    { name: "where", options: WHERE },
    { name: "pay", options: PAY },
    { name: "company", options: COMPANY },
    { name: "fit", options: FIT },
    { name: "posted", options: POSTED },
    { name: "why", options: WHY },
    { name: "source", options: SOURCE },
  ];

  const pageLink = (p: number) => {
    const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v));
    if (p > 1) qs.set("page", String(p));
    return `/jobs${qs.size ? `?${qs}` : ""}`;
  };

  return (
    <main className="space-y-4">
      <div className="flex items-baseline justify-between">
        <h1 className="text-lg font-semibold">Jobs</h1>
        <span className="text-xs text-slate-500">
          {total} matching{total > PAGE_SIZE && ` · page ${page} of ${Math.ceil(total / PAGE_SIZE)}`}
        </span>
      </div>

      <JobFilters values={f} main={main} more={more} />

      {jobs.length === 0 && <p className="text-sm text-slate-500">No jobs match these filters.</p>}

      <ul className="space-y-2">
        {jobs.map((job) => {
          const salary = salaryText(job);
          const badge = STATUS_BADGE[job.status];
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
                      <span className="ml-2 whitespace-nowrap rounded bg-violet-950 px-1.5 py-0.5 align-middle text-[10px] font-normal text-violet-300">
                        Internship
                      </span>
                    )}
                    {badge && (
                      <span className={`ml-2 whitespace-nowrap rounded px-1.5 py-0.5 align-middle text-[10px] font-normal ${badge.cls}`}>{badge.label}</span>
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
                  {/* Passed every rule but pay: say why it isn't on the shortlist */}
                  {job.status === "new" && job.eligibility === "ok" && (job.salaryStatus === "unknown" || job.salaryStatus === "unlikely") && job.salaryEvidence && (
                    <span className="text-amber-400/80">{job.salaryEvidence}</span>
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
        {page > 1 ? <Link href={pageLink(page - 1)}>← Previous</Link> : <span />}
        {page * PAGE_SIZE < total && <Link href={pageLink(page + 1)}>Next →</Link>}
      </div>
    </main>
  );
}
