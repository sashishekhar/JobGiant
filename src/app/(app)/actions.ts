"use server";

import { revalidatePath } from "next/cache";
import YAML from "yaml";
import { requireUser } from "@/auth";
import { approveAnswers } from "@/apply/approve";
import { ConfigError } from "@/lib/config";
import { prisma } from "@/lib/db";
import { startWorker, WORKER_COMMANDS, type WorkerCommand } from "@/lib/github";
import { saveSetting, setAutomation, type SettingName } from "@/lib/settings";
import { deleteDraft, gmailConfigured } from "@/outreach/gmail";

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
  if (key !== "autoApply") return;
  await setAutomation({ [key]: form.get("value") === "on" });
  revalidatePath("/");
}

/** "Discard": deletes the Gmail draft (now, or on the worker's next run). */
export async function discardOutreachAction(form: FormData): Promise<void> {
  await requireUser();
  const id = Number(form.get("outreachId"));
  if (!Number.isInteger(id)) return;
  const row = await prisma.outreach.findUnique({ where: { id } });
  if (row?.status !== "drafted") return;
  const deleted = Boolean(row.gmailDraftId && gmailConfigured());
  if (deleted) await deleteDraft(row.gmailDraftId!);
  await prisma.outreach.update({ where: { id }, data: { status: "skipped", ...(deleted ? { gmailDraftId: null } : {}) } });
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
