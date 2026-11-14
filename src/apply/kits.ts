import type { Prisma } from "@/generated/prisma/client";

/** Job statuses that are on your list (what the Shortlist page shows). */
export const ON_YOUR_LIST = ["shortlisted", "tailored", "manual"];

/**
 * Applications still worth your time: the job is open and still on your list.
 * Kits for jobs that closed, were dismissed or fell off the shortlist stay in the
 * database but aren't counted as waiting.
 */
export const LIVE_KIT: Prisma.ApplicationWhereInput = { job: { closedAt: null, status: { in: ON_YOUR_LIST } } };
