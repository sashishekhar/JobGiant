import Link from "next/link";
import { notFound } from "next/navigation";
import type { FilledAnswer, FormQuestion } from "@/apply/types";
import { prisma } from "@/lib/db";
import { getAutomation } from "@/lib/settings";
import { applyNowAction, markAppliedAction } from "../../../actions";
import { CopyButton } from "../../../copy-button";
import { ReviewForm } from "./kit";

export const dynamic = "force-dynamic";

const STATUS: Record<string, { label: string; cls: string; help: string }> = {
  prepared: { label: "Ready", cls: "bg-emerald-900 text-emerald-200", help: "Every answer is set. It's submitted automatically when auto-apply is on, or apply yourself with the details below." },
  needs_review: { label: "Needs you", cls: "bg-amber-900 text-amber-200", help: "Some answers need your approval before this can be submitted." },
  submitted: { label: "Submitted", cls: "bg-blue-900 text-blue-200", help: "Applied automatically." },
  blocked: { label: "Blocked", cls: "bg-red-900 text-red-200", help: "The form showed a CAPTCHA. Open it and submit yourself — everything you need is below." },
  failed: { label: "Failed", cls: "bg-red-900 text-red-200", help: "Something went wrong filling or submitting. Apply yourself with the details below." },
};

export default async function ApplyKitPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [job, automation] = await Promise.all([
    prisma.job.findUnique({
      where: { id },
      include: {
        company: { select: { name: true } },
        resumes: { orderBy: { createdAt: "desc" }, take: 1 },
        applications: { orderBy: { updatedAt: "desc" }, take: 1 },
      },
    }),
    getAutomation(),
  ]);
  const app = job?.applications[0];
  if (!job || !app) notFound();

  const answers = (app.answers ?? []) as unknown as FilledAnswer[];
  const questions = (app.questions ?? []) as unknown as FormQuestion[];
  const options = Object.fromEntries(questions.filter((q) => q.options).map((q) => [q.key, q.options!]));
  const waiting = answers.filter((a) => a.needsReview || (a.required && a.value === null));
  const filled = answers.filter((a) => a.value !== null && !a.needsReview);
  const status = STATUS[app.status] ?? STATUS.failed!;
  const resume = job.resumes[0];

  return (
    <main className="space-y-5">
      <div>
        <Link href="/shortlist" className="text-xs text-slate-500 hover:text-slate-300">
          ← Shortlist
        </Link>
        <h1 className="mt-1 text-lg font-semibold leading-snug">{job.title}</h1>
        <div className="text-sm text-slate-400">
          {job.company.name}
          {app.ats && <span className="ml-2 text-xs text-slate-500">via {app.ats}</span>}
        </div>
      </div>

      <div className="rounded-xl border border-slate-800 p-3">
        <span className={`rounded-full px-2 py-0.5 text-xs ${status.cls}`}>{status.label}</span>
        <p className="mt-2 text-sm text-slate-300">{status.help}</p>
        {app.error && <p className="mt-1 text-xs text-amber-300">{app.error}</p>}
        {app.submittedAt && <p className="mt-1 text-xs text-slate-500">submitted {app.submittedAt.toISOString().slice(0, 16).replace("T", " ")} UTC</p>}
      </div>

      <div className="flex flex-wrap gap-2">
        {app.applyUrl && (
          <a href={app.applyUrl} target="_blank" className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium active:bg-blue-700">
            Open form
          </a>
        )}
        {resume && (
          <a href={`/api/files?key=${encodeURIComponent(resume.pdfKey)}`} target="_blank" className="rounded-lg border border-slate-700 px-3 py-2 text-sm hover:bg-slate-800">
            Tailored resume
          </a>
        )}
        {app.status !== "submitted" && (
          <form action={markAppliedAction}>
            <input type="hidden" name="jobId" value={job.id} />
            <button className="rounded-lg border border-slate-700 px-3 py-2 text-sm hover:bg-slate-800">I applied</button>
          </form>
        )}
        {automation.autoApply && app.status === "prepared" && app.ats && (
          <form action={applyNowAction}>
            <input type="hidden" name="jobId" value={job.id} />
            <button className="rounded-lg border border-emerald-700 px-3 py-2 text-sm text-emerald-300 hover:bg-emerald-950">Submit now</button>
          </form>
        )}
      </div>

      {waiting.length > 0 && (
        <section className="space-y-2 rounded-xl border border-amber-900/60 p-3">
          <h2 className="font-medium">Needs your answer ({waiting.length})</h2>
          <p className="text-xs text-slate-500">
            Drafts are proposals — edit freely. Legal questions (agreements, NDAs, consents) are asked every time and never reused.
          </p>
          <ReviewForm applicationId={app.id} answers={waiting} options={options} />
        </section>
      )}

      {app.screenshotKey && (
        <section>
          <h2 className="mb-1 text-sm font-medium text-slate-300">The filled form {app.status === "submitted" ? "(after submitting)" : "(not submitted)"}</h2>
          <a href={`/api/files?key=${encodeURIComponent(app.screenshotKey)}`} target="_blank">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/files?key=${encodeURIComponent(app.screenshotKey)}`} alt="Screenshot of the filled application form" className="max-h-96 w-full rounded-lg border border-slate-800 object-cover object-top" />
          </a>
        </section>
      )}

      {filled.length > 0 && (
        <section>
          <h2 className="mb-1 text-sm font-medium text-slate-300">Answers (to copy if you apply yourself)</h2>
          <ul className="divide-y divide-slate-800 rounded-xl border border-slate-800">
            {filled.map((a) => {
              const text = a.value === "resume" ? "(your tailored resume)" : [a.value].flat().join(", ");
              return (
                <li key={a.key} className="flex items-start justify-between gap-3 p-2">
                  <div className="min-w-0">
                    <div className="text-[11px] text-slate-500">{a.label}</div>
                    <div className="break-words text-sm text-slate-200">{text}</div>
                  </div>
                  {a.value !== "resume" && <CopyButton text={text} />}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </main>
  );
}
