import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { REFERRAL_QUESTION } from "@/outreach/referral";
import { answerKey } from "./answers";
import type { FilledAnswer } from "./types";

// Kept apart from run.ts so the web app can save answers without loading the browser code.

/** Saves your answers for an application; reusable (non-legal) ones go into your answer bank. */
export async function approveAnswers(applicationId: number, values: Record<string, string | string[]>): Promise<void> {
  const app = await prisma.application.findUniqueOrThrow({ where: { id: applicationId }, include: { job: { include: { company: true } } } });
  const answers = (app.answers ?? []) as unknown as FilledAnswer[];
  const updated = answers.map((a) => {
    if (!(a.key in values)) return a;
    const v = values[a.key]!;
    const empty = Array.isArray(v) ? v.length === 0 : !v.trim();
    if (empty) return a;
    return { ...a, value: v, source: "approved" as const, needsReview: false, note: undefined };
  });
  for (const a of updated) {
    if (a.source !== "approved" || !(a.key in values) || /legal/.test(answers.find((x) => x.key === a.key)?.note ?? "")) continue;
    if (REFERRAL_QUESTION.test(a.label)) continue; // who referred you is about this job only
    const key = answerKey(a.label, app.job.company.name);
    await prisma.answer.upsert({ where: { key }, create: { key, label: a.label, value: a.value as Prisma.InputJsonValue }, update: { value: a.value as Prisma.InputJsonValue } });
  }
  const waiting = updated.filter((a) => a.needsReview || (a.required && a.value === null)).length;
  await prisma.application.update({
    where: { id: applicationId },
    data: {
      answers: updated as unknown as Prisma.InputJsonValue,
      needsReview: waiting > 0,
      status: waiting > 0 || (app.error ?? "").startsWith("needs you") ? "needs_review" : "prepared",
    },
  });
}
