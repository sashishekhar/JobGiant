import { prisma } from "@/lib/db";

/**
 * The last 7 days as a funnel: jobs found → passed the filters → made the
 * shortlist → applied, plus outreach. Shown on the home page and in the digest,
 * so it's clear whether the search is turning into applications.
 */

export interface WeekStats {
  found: number; // new jobs stored
  passed: number; // ...of which pass every rule (location, pay, experience, company)
  shortlisted: number; // jobs that joined the shortlist (first tailored resume this week, or waiting for one)
  applied: { auto: number; manual: number };
  emails: { drafted: number; sent: number; replies: number };
}

export async function weekStats(now = new Date()): Promise<WeekStats> {
  const since = new Date(now.getTime() - 7 * 86_400_000);
  const [found, passed, shortlisted, applied, drafted, sent, replies] = await Promise.all([
    prisma.job.count({ where: { firstSeen: { gte: since } } }),
    prisma.job.count({ where: { firstSeen: { gte: since }, eligibility: "ok" } }),
    prisma.job.count({
      where: {
        OR: [
          { resumes: { some: { createdAt: { gte: since } }, none: { createdAt: { lt: since } } } },
          { status: "shortlisted", closedAt: null, resumes: { none: {} } },
        ],
      },
    }),
    prisma.application.groupBy({ by: ["method"], where: { status: "submitted", submittedAt: { gte: since } }, _count: true }),
    prisma.outreach.count({ where: { createdAt: { gte: since } } }),
    prisma.outreach.count({ where: { sentAt: { gte: since } } }),
    prisma.outreach.count({ where: { repliedAt: { gte: since } } }),
  ]);
  const by = (m: string) => applied.find((a) => a.method === m)?._count ?? 0;
  return { found, passed, shortlisted, applied: { auto: by("auto"), manual: by("manual") }, emails: { drafted, sent, replies } };
}

const n = (x: number) => x.toLocaleString("en-IN");

/** "1,234 found → 56 passed the filters → 9 shortlisted → 3 applied (1 automatically, 2 by you)" */
export function funnelText(s: WeekStats): string {
  const applied = s.applied.auto + s.applied.manual;
  const how = applied ? ` (${s.applied.auto} automatically, ${s.applied.manual} by you)` : "";
  return `${n(s.found)} found → ${n(s.passed)} passed the filters → ${n(s.shortlisted)} shortlisted → ${n(applied)} applied${how}`;
}

/** "6 drafted · 2 sent · 1 reply" */
export function emailsText(s: WeekStats): string {
  const { drafted, sent, replies } = s.emails;
  return `${drafted} drafted · ${sent} sent · ${replies} ${replies === 1 ? "reply" : "replies"}`;
}
