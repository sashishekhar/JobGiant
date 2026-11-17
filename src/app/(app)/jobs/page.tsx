import Link from "next/link";
import { SKIP_REASON } from "@/components/jobs/format";
import { JobRow } from "@/components/jobs/job-row";
import { buttonClass, EmptyState, Icon, PageHeader } from "@/components/ui";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { JobFilters, type FilterField, type Option } from "./filters";

export const dynamic = "force-dynamic";
export const metadata = { title: "Jobs" };

const PAGE_SIZE = 50;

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

  const pages = Math.ceil(total / PAGE_SIZE);
  const past = page > pages; // a stale or hand-typed ?page= beyond the end

  return (
    <main className="space-y-5">
      <PageHeader
        title="Jobs"
        subtitle={`${total.toLocaleString("en-IN")} matching${total > PAGE_SIZE && !past ? ` · page ${page} of ${pages}` : ""}`}
      />

      <JobFilters values={f} main={main} more={more} />

      {jobs.length === 0 ? (
        total > 0 ? (
          <EmptyState icon="search" title="That page is past the end">
            <Link href={pageLink(1)} className="font-semibold text-primary hover:underline">
              Back to the first page
            </Link>
          </EmptyState>
        ) : FILTER_KEYS.some((k) => f[k]) ? (
          <EmptyState icon="search" title="No jobs match these filters">
            Try fewer filters, or clear them.
          </EmptyState>
        ) : (
          <EmptyState icon="briefcase" title="No jobs yet">
            Jobs appear here after the nightly fetch.
          </EmptyState>
        )
      ) : (
        <ul className="space-y-3">
          {jobs.map((job) => (
            <JobRow key={job.id} job={job} />
          ))}
        </ul>
      )}

      {pages > 1 && !past && (
        <nav className="flex items-center justify-between gap-3">
          {page > 1 ? (
            <Link href={pageLink(page - 1)} className={buttonClass("secondary", "md")}>
              <Icon name="arrowLeft" />
              Previous
            </Link>
          ) : (
            <span />
          )}
          <span className="text-xs font-semibold text-ink-3 tabular-nums">
            {page} / {pages}
          </span>
          {page < pages ? (
            <Link href={pageLink(page + 1)} className={buttonClass("secondary", "md")}>
              Next
              <Icon name="arrowRight" />
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </main>
  );
}
