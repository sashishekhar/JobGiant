import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "./db";

/**
 * The nightly run is started on time by Vercel Cron (api/cron/nightly). GitHub's
 * own schedule still fires as a fallback, usually hours late: when tonight's run
 * already started, that late one skips itself. Runs you start by hand always run.
 */

const KEY = "nightly_last_start";
const SAME_NIGHT_HOURS = 20;

/** Why a run started by GitHub's schedule should skip, or null to go ahead. */
export async function lateScheduledDuplicate(now = new Date()): Promise<string | null> {
  if (process.env.GITHUB_EVENT_NAME !== "schedule") return null;
  const row = await prisma.setting.findUnique({ where: { key: KEY } });
  const last = (row?.value as { startedAt?: string } | null)?.startedAt;
  if (last && now.getTime() - new Date(last).getTime() < SAME_NIGHT_HOURS * 3_600_000) return `tonight's run already started at ${last}`;
  return null;
}

export async function recordNightlyStart(now = new Date()): Promise<void> {
  const value = { startedAt: now.toISOString(), by: process.env.GITHUB_EVENT_NAME ?? "local" } as Prisma.InputJsonValue;
  await prisma.setting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
}
