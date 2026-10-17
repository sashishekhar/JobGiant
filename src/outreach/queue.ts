import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/log";
import { deleteDraft, labelThread, LABELS } from "./gmail";

/**
 * The send queue: a draft is "queued" when its Gmail thread carries the
 * JobGiant/queued label, which is what the Apps Script sends. Used by the
 * nightly run and by the app (switch, approve, skip), so it only needs the
 * database and Gmail.
 */

const log = logger("outreach");

export const setStatus = (id: number, data: Prisma.OutreachUpdateInput) => prisma.outreach.update({ where: { id }, data });

/** Auto-email off: take every queued draft out of the send queue (they stay as drafts). */
export async function unqueueAll(): Promise<number> {
  const rows = await prisma.outreach.findMany({ where: { status: "queued" } });
  for (const r of rows) {
    if (r.gmailThreadId) await labelThread(r.gmailThreadId, [], [LABELS.queued]).catch((err: Error) => log.warn(`unqueue ${r.id}: ${err.message}`));
    await setStatus(r.id, { status: "drafted" });
  }
  return rows.length;
}

/**
 * Auto-email on: queue approved drafts, topping the queue up to `cap` (the Apps
 * Script still sends at most its daily maximum). `only` queues just that one.
 */
export async function queueDrafts(cap: number, only?: number): Promise<number> {
  const room = Math.max(0, cap - (await prisma.outreach.count({ where: { status: "queued" } })));
  const rows = await prisma.outreach.findMany({
    where: { status: "drafted", needsReview: false, gmailThreadId: { not: null }, ...(only ? { id: only } : {}) },
    orderBy: [{ kind: "desc" }, { createdAt: "asc" }], // follow-ups first
    take: room,
  });
  const suppressed = new Set((await prisma.suppression.findMany({ where: { email: { in: rows.map((r) => r.toEmail) } } })).map((s) => s.email));
  let queued = 0;
  for (const r of rows) {
    if (suppressed.has(r.toEmail)) {
      if (r.gmailDraftId) await deleteDraft(r.gmailDraftId);
      await setStatus(r.id, { status: "skipped", reviewNote: "address is on the do-not-contact list", gmailDraftId: null });
      continue;
    }
    await labelThread(r.gmailThreadId!, [LABELS.queued]);
    await setStatus(r.id, { status: "queued" });
    queued++;
  }
  return queued;
}

/** Skipped in the app while Gmail wasn't reachable from there: delete the Gmail draft now. */
export async function cleanUpSkipped(): Promise<void> {
  for (const r of await prisma.outreach.findMany({ where: { status: "skipped", gmailDraftId: { not: null } } })) {
    await deleteDraft(r.gmailDraftId!);
    await setStatus(r.id, { gmailDraftId: null });
  }
}
