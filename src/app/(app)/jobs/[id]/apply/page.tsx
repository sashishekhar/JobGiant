import { notFound } from "next/navigation";
import type { FilledAnswer, FormQuestion } from "@/apply/types";
import { IST_DATETIME } from "@/components/jobs/format";
import { Badge, buttonClass, Card, CardTitle, Icon, Notice, PageHeader, type IconName, type Tone } from "@/components/ui";
import { CopyButton } from "@/components/ui/copy-button";
import { prisma } from "@/lib/db";
import { getAutomation } from "@/lib/settings";
import { applyNowAction, markAppliedAction } from "../../../actions";
import { JobWorkerButton } from "../../../forms";
import { ReviewForm } from "./kit";

export const dynamic = "force-dynamic";
export const metadata = { title: "Apply kit" };

const STATUS: Record<string, { label: string; tone: Tone; icon: IconName; help: string }> = {
  prepared: {
    label: "Ready",
    tone: "green",
    icon: "checkCircle",
    help: "Every answer is set. It's submitted automatically when auto-apply is on, or apply yourself with the details below.",
  },
  needs_review: { label: "Needs you", tone: "amber", icon: "alert", help: "Some answers need your approval before this can be submitted." },
  submitted: { label: "Submitted", tone: "blue", icon: "send", help: "Applied automatically." },
  blocked: { label: "Blocked by CAPTCHA: apply by hand", tone: "red", icon: "alert", help: "The form showed a CAPTCHA, which JobGiant never tries to solve, so nothing was sent. Open the form and submit it yourself: everything you need is below." },
  failed: { label: "Failed", tone: "red", icon: "alert", help: "Something went wrong filling or submitting. Apply yourself with the details below." },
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
  const shot = app.screenshotKey ? `/api/files?key=${encodeURIComponent(app.screenshotKey)}` : null;

  return (
    <main className="space-y-5">
      <PageHeader
        back={{ href: "/shortlist", label: "Shortlist" }}
        title={job.title}
        subtitle={
          <span className="inline-flex items-center gap-1.5">
            <Icon name="building" className="size-4" />
            {job.company.name}
            {app.ats && <span className="text-ink-3">· via {app.ats}</span>}
          </span>
        }
      />

      <Notice
        tone={status.tone}
        icon={status.icon}
        title={
          <span className="flex items-center gap-2">
            Apply kit <Badge tone={status.tone}>{status.label}</Badge>
          </span>
        }
      >
        {status.help}
        {app.error && <span className="mt-1 block font-semibold">{app.error}</span>}
        {app.submittedAt && <span className="mt-1 block">Submitted {IST_DATETIME.format(app.submittedAt)}</span>}
        {job.referredBy && <span className="mt-1 block">Referred by {job.referredBy}: forms will say so.</span>}
      </Notice>

      <div className="flex flex-wrap gap-2">
        {app.applyUrl && (
          <a href={app.applyUrl} target="_blank" className={buttonClass("accent", "md")}>
            <Icon name="external" />
            Open form
          </a>
        )}
        {resume && (
          <a href={`/api/files?key=${encodeURIComponent(resume.pdfKey)}`} target="_blank" className={buttonClass("secondary", "md")}>
            <Icon name="file" />
            Tailored resume
          </a>
        )}
        {automation.autoApply && app.status === "prepared" && app.ats && (
          <JobWorkerButton action={applyNowAction} jobId={job.id} label="Submit now" pendingLabel="Starting…" icon="send" variant="primary" />
        )}
        {app.status !== "submitted" && (
          <form action={markAppliedAction}>
            <input type="hidden" name="jobId" value={job.id} />
            <button className={buttonClass("ghost", "md")}>
              <Icon name="check" />I applied
            </button>
          </form>
        )}
      </div>

      {waiting.length > 0 && (
        <Card>
          <CardTitle hint="Drafts are proposals — edit freely. Legal questions (agreements, NDAs, consents) are asked every time and never reused.">
            Needs your answer · {waiting.length}
          </CardTitle>
          <ReviewForm applicationId={app.id} answers={waiting} options={options} />
        </Card>
      )}

      {shot && (
        <Card>
          <CardTitle>The filled form {app.status === "submitted" ? "(after submitting)" : "(not submitted)"}</CardTitle>
          <a href={shot} target="_blank" className="block overflow-hidden rounded-2xl border border-line">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={shot} alt="Screenshot of the filled application form" className="max-h-96 w-full object-cover object-top" />
          </a>
        </Card>
      )}

      {filled.length > 0 && (
        <Card>
          <CardTitle hint="To copy if you apply yourself.">Answers</CardTitle>
          <ul className="divide-y divide-line">
            {filled.map((a) => {
              const text = a.value === "resume" ? "(your tailored resume)" : [a.value].flat().join(", ");
              return (
                <li key={a.key} className="flex items-start justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-ink-3">{a.label}</div>
                    <div className="text-sm break-words">{text}</div>
                  </div>
                  {a.value !== "resume" && <CopyButton text={text} />}
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </main>
  );
}
