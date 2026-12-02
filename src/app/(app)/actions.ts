"use server";

import { revalidatePath } from "next/cache";
import YAML from "yaml";
import { requireUser } from "@/auth";
import { approveAnswers } from "@/apply/approve";
import { ConfigError } from "@/lib/config";
import { prisma } from "@/lib/db";
import { startWorker, WORKER_COMMANDS, type WorkerCommand } from "@/lib/github";
import { saveSetting, setAutomation, type SettingName } from "@/lib/settings";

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

/** "Discard": this draft won't be sent. */
export async function discardOutreachAction(form: FormData): Promise<void> {
  await requireUser();
  const id = Number(form.get("outreachId"));
  if (!Number.isInteger(id)) return;
  await prisma.outreach.updateMany({ where: { id, status: "drafted" }, data: { status: "skipped" } });
  revalidatePath("/outreach");
}

const OUTCOMES = ["sent", "unsent", "replied", "referred", "opted_out", "bounced"] as const;
type Outcome = (typeof OUTCOMES)[number];

/**
 * What happened to an email you sent yourself. "sent" starts the follow-up
 * clock; an answer (reply, "no", bounce) closes the whole conversation with that
 * person, and "no" / bounce put the address on the do-not-contact list.
 * "referred" is a reply to a referral ask that said yes: the job records who
 * referred you, and application forms use it.
 */
export async function markOutreachAction(form: FormData): Promise<void> {
  await requireUser();
  const id = Number(form.get("outreachId"));
  const outcome = String(form.get("outcome")) as Outcome;
  if (!Number.isInteger(id) || !OUTCOMES.includes(outcome)) return;
  const row = await prisma.outreach.findUnique({ where: { id } });
  if (!row) return;

  if (outcome === "sent") {
    await prisma.outreach.updateMany({ where: { id, status: "drafted" }, data: { status: "sent", sentAt: new Date() } });
  } else if (outcome === "unsent") {
    // Tapped "Mark as sent" by mistake (only before a follow-up exists).
    await prisma.outreach.updateMany({ where: { id, status: "sent", followups: 0 }, data: { status: "drafted", sentAt: null, followupDue: null } });
  } else {
    const now = new Date();
    const status = outcome === "referred" ? "replied" : outcome;
    const referrer = outcome === "referred" && row.jobId ? await prisma.person.findUnique({ where: { id: row.personId }, select: { name: true } }) : null;
    await prisma.$transaction([
      prisma.outreach.updateMany({
        where: { personId: row.personId, status: "sent" },
        data: { status, followupDue: null, ...(outcome === "bounced" ? {} : { repliedAt: now }) },
      }),
      ...(referrer ? [prisma.job.update({ where: { id: row.jobId! }, data: { referredBy: referrer.name } })] : []),
      prisma.outreach.updateMany({ where: { personId: row.personId, status: "drafted", kind: "followup" }, data: { status: "skipped", reviewNote: "they already answered" } }),
      // Someone answered a referral ask: the rest of that job's wave isn't needed.
      ...((outcome === "replied" || outcome === "referred") && row.purpose === "referral" && row.jobId
        ? [prisma.outreach.updateMany({ where: { jobId: row.jobId, purpose: "referral", status: "drafted" }, data: { status: "skipped", reviewNote: "someone already answered about this job" } })]
        : []),
      ...(outcome === "replied" || outcome === "referred"
        ? []
        : [prisma.suppression.upsert({ where: { email: row.toEmail }, create: { email: row.toEmail, reason: outcome }, update: { reason: outcome } })]),
      ...(outcome === "bounced" ? [prisma.emailAddr.updateMany({ where: { address: row.toEmail }, data: { verification: "bounced" } })] : []),
    ]);
  }
  revalidatePath("/outreach");
  revalidatePath("/shortlist");
  revalidatePath("/");
}

/** "Referred by": who referred you for a job (empty clears it). Application forms use it from the next apply run. */
export async function setReferredByAction(form: FormData): Promise<void> {
  await requireUser();
  const id = Number(form.get("jobId"));
  if (!Number.isInteger(id)) return;
  const name = String(form.get("referredBy") ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  await prisma.job.update({ where: { id }, data: { referredBy: name || null } });
  // You have a referral: asks for this job you haven't sent yet are no longer needed.
  if (name) {
    await prisma.outreach.updateMany({ where: { jobId: id, purpose: "referral", status: "drafted" }, data: { status: "skipped", reviewNote: "you already have a referral for this job" } });
    revalidatePath("/outreach");
  }
  revalidatePath("/shortlist");
  revalidatePath(`/jobs/${id}/apply`);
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

/** Starts the worker for one job; a GitHub problem comes back as a message instead of breaking the page. */
async function startForJob(command: "tailor" | "apply", form: FormData, started: string): Promise<ActionResult> {
  await requireUser();
  const id = Number(form.get("jobId"));
  if (!Number.isInteger(id)) return { ok: false, message: "Unknown job." };
  try {
    await startWorker(command, id);
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
  return { ok: true, message: started };
}

/** Starts the worker to tailor a resume for one job (takes a few minutes on GitHub). */
export async function tailorJobAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  return startForJob("tailor", form, "Tailoring started. The resume shows up here in a few minutes.");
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
  revalidatePath("/jobs/[id]/apply", "page");
  revalidatePath("/shortlist");
  revalidatePath("/");
  return { ok: true, message: "Saved. Reusable answers were added to your answer bank." };
}

/** Starts the worker to fill (and, if auto-apply is on and everything passes, submit) one application. */
export async function applyNowAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  return startForJob("apply", form, "Submitting started. Refresh in a few minutes to see the result.");
}

/** "Ignore": the radar stops tracking the company, its board isn't fetched, its jobs leave the shortlist on the next ranking. */
export async function ignoreCompanyAction(form: FormData): Promise<void> {
  await requireUser();
  const id = Number(form.get("companyId"));
  if (!Number.isInteger(id)) return;
  await prisma.company.update({ where: { id }, data: { blocked: true } });
  revalidatePath("/radar");
}
