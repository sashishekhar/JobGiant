"use server";

import { revalidatePath } from "next/cache";
import YAML from "yaml";
import { requireUser } from "@/auth";
import { approveAnswers } from "@/apply/approve";
import { ConfigError } from "@/lib/config";
import { prisma } from "@/lib/db";
import { startWorker, WORKER_COMMANDS, type WorkerCommand } from "@/lib/github";
import { getAutomation, saveSetting, setAutomation, type SettingName } from "@/lib/settings";
import { deleteDraft, gmailConfigured } from "@/outreach/gmail";
import { queueDrafts, setStatus, unqueueAll } from "@/outreach/queue";

export interface ActionResult {
  ok: boolean;
  message: string;
}

export async function runWorkerAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  await requireUser();
  const command = String(form.get("command"));
  if (!WORKER_COMMANDS.includes(command as WorkerCommand)) return { ok: false, message: "Unknown command." };
  try {
    await startWorker(command as WorkerCommand);
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
  revalidatePath("/");
  return { ok: true, message: `Started "${command}". It shows up below within a few seconds; refresh to update.` };
}

export async function saveSettingAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  await requireUser();
  const name = String(form.get("name"));
  if (name !== "profile" && name !== "resume") return { ok: false, message: "Unknown setting." };

  let value: unknown;
  try {
    value = YAML.parse(String(form.get("yaml") ?? ""));
  } catch (err) {
    return { ok: false, message: `YAML syntax error: ${(err as Error).message}` };
  }

  try {
    await saveSetting(name as SettingName, value);
  } catch (err) {
    if (err instanceof ConfigError) return { ok: false, message: err.message };
    throw err;
  }
  revalidatePath("/");
  revalidatePath("/settings");
  return { ok: true, message: "Saved." };
}

export async function setAutomationAction(form: FormData): Promise<void> {
  await requireUser();
  const key = String(form.get("key"));
  if (key !== "autoApply" && key !== "autoEmail") return;
  const on = form.get("value") === "on";
  await setAutomation({ [key]: on });
  if (key === "autoEmail") await applyEmailSwitch(on);
  revalidatePath("/");
  revalidatePath("/outreach");
}

/**
 * Turning auto-email off must empty the send queue before the next morning: done
 * right here when the app can reach Gmail, otherwise by the worker. Turning it on
 * queues approved drafts through the worker (it knows the daily cap).
 */
async function applyEmailSwitch(on: boolean): Promise<void> {
  try {
    if (!on && gmailConfigured()) await unqueueAll();
    else await startWorker("outreach --sync-only");
  } catch (err) {
    console.warn(`auto-email switch: ${(err as Error).message} (the nightly run will apply it)`);
  }
}

/** "Looks good": the draft no longer waits for you; it's queued if auto-email is on. */
export async function approveOutreachAction(form: FormData): Promise<void> {
  await requireUser();
  const id = Number(form.get("outreachId"));
  if (!Number.isInteger(id)) return;
  await setStatus(id, { needsReview: false, reviewNote: null });
  if ((await getAutomation()).autoEmail && gmailConfigured()) await queueDrafts(Number.MAX_SAFE_INTEGER, id);
  revalidatePath("/outreach");
}

/** "Don't send": deletes the Gmail draft (now, or on the worker's next run). */
export async function skipOutreachAction(form: FormData): Promise<void> {
  await requireUser();
  const id = Number(form.get("outreachId"));
  if (!Number.isInteger(id)) return;
  const row = await prisma.outreach.findUnique({ where: { id } });
  if (!row || !["drafted", "queued"].includes(row.status)) return;
  if (row.gmailDraftId && gmailConfigured()) {
    await deleteDraft(row.gmailDraftId);
    await setStatus(id, { status: "skipped", gmailDraftId: null });
  } else {
    await setStatus(id, { status: "skipped" });
    if (row.status === "queued") await startWorker("outreach --sync-only").catch(() => undefined);
  }
  revalidatePath("/outreach");
}

/** "Not interested": ranking never shortlists this job again. */
export async function dismissJobAction(form: FormData): Promise<void> {
  await requireUser();
  const id = Number(form.get("jobId"));
  if (!Number.isInteger(id)) return;
  await prisma.job.update({ where: { id }, data: { status: "dismissed" } });
  revalidatePath("/shortlist");
  revalidatePath("/jobs");
}

/** "I applied" (by hand): records the application so caps and the tracker count it. */
export async function markAppliedAction(form: FormData): Promise<void> {
  await requireUser();
  const id = Number(form.get("jobId"));
  if (!Number.isInteger(id)) return;
  // Reuse the apply kit if there is one, so caps and the tracker see a single application.
  const kit = await prisma.application.findFirst({ where: { jobId: id }, orderBy: { updatedAt: "desc" } });
  await prisma.$transaction([
    prisma.job.update({ where: { id }, data: { status: "applied" } }),
    kit
      ? prisma.application.update({ where: { id: kit.id }, data: { method: "manual", status: "submitted", submittedAt: new Date(), error: null } })
      : prisma.application.create({ data: { jobId: id, method: "manual", status: "submitted", submittedAt: new Date() } }),
  ]);
  revalidatePath("/shortlist");
  revalidatePath("/jobs");
  revalidatePath("/");
}

/** Starts the worker to tailor a resume for one job (takes a few minutes on GitHub). */
export async function tailorJobAction(form: FormData): Promise<void> {
  await requireUser();
  const id = Number(form.get("jobId"));
  if (!Number.isInteger(id)) return;
  await startWorker("tailor", id);
  revalidatePath("/shortlist");
}

/** Saves your answers on an apply kit. Multi-select fields arrive as several values with the same name. */
export async function approveAnswersAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  await requireUser();
  const applicationId = Number(form.get("applicationId"));
  if (!Number.isInteger(applicationId)) return { ok: false, message: "Unknown application." };
  const values: Record<string, string | string[]> = {};
  for (const key of new Set([...form.keys()].filter((k) => k.startsWith("a:")))) {
    const all = form.getAll(key).map(String);
    values[key.slice(2)] = form.get(`multi:${key.slice(2)}`) ? all : all[0]!;
  }
  await approveAnswers(applicationId, values);
  revalidatePath("/shortlist");
  revalidatePath("/");
  return { ok: true, message: "Saved. Reusable answers were added to your answer bank." };
}

/** Starts the worker to fill (and, if auto-apply is on and everything passes, submit) one application. */
export async function applyNowAction(form: FormData): Promise<void> {
  await requireUser();
  const id = Number(form.get("jobId"));
  if (!Number.isInteger(id)) return;
  await startWorker("apply", id);
}

/** "Ignore": the radar stops tracking the company, its board isn't fetched, its jobs leave the shortlist on the next ranking. */
export async function ignoreCompanyAction(form: FormData): Promise<void> {
  await requireUser();
  const id = Number(form.get("companyId"));
  if (!Number.isInteger(id)) return;
  await prisma.company.update({ where: { id }, data: { blocked: true } });
  revalidatePath("/radar");
}
