import { discardOutreachAction, markOutreachAction } from "@/app/(app)/actions";
import { IST_DAY } from "@/components/jobs/format";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { buttonClass, type ButtonVariant } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CopyButton } from "@/components/ui/copy-button";
import { Icon, type IconName } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import type { Tone } from "@/components/ui/tone";
import type { Prisma } from "@/generated/prisma/client";

export const OUTREACH_INCLUDE = {
  person: { include: { company: true, emails: true } },
  job: { select: { title: true, url: true } },
} satisfies Prisma.OutreachInclude;

export type OutreachRow = Prisma.OutreachGetPayload<{ include: typeof OUTREACH_INCLUDE }>;

const STATUS: Record<string, { label: string; tone: Tone }> = {
  drafted: { label: "Draft", tone: "slate" },
  sent: { label: "Sent", tone: "blue" },
  replied: { label: "Replied", tone: "green" },
  opted_out: { label: "Said no", tone: "slate" },
  bounced: { label: "Bounced", tone: "red" },
  skipped: { label: "Discarded", tone: "slate" },
};

function Mark({ id, outcome, label, icon, variant = "secondary" }: { id: number; outcome: string; label: string; icon?: IconName; variant?: ButtonVariant }) {
  return (
    <form action={markOutreachAction}>
      <input type="hidden" name="outreachId" value={id} />
      <input type="hidden" name="outcome" value={outcome} />
      <button className={buttonClass(variant, "sm")}>
        {icon && <Icon name={icon} className="size-3.5" />}
        {label}
      </button>
    </form>
  );
}

const enc = encodeURIComponent;
const mailto = (o: OutreachRow) => `mailto:${o.toEmail}?subject=${enc(o.subject)}&body=${enc(o.body)}`;
const gmailCompose = (o: OutreachRow, account: string | null) =>
  `https://mail.google.com/mail/?view=cm&fs=1${account ? `&authuser=${enc(account)}` : ""}&to=${enc(o.toEmail)}&su=${enc(o.subject)}&body=${enc(o.body)}`;

/** One email: who it's to, the draft itself, and what you can do with it. */
export function OutreachCard({ o, account }: { o: OutreachRow; account: string | null }) {
  const addr = o.person.emails.find((e) => e.address === o.toEmail);
  const status = STATUS[o.status] ?? { label: o.status, tone: "slate" as Tone };
  const draft = o.status === "drafted";
  const referral = o.purpose === "referral";
  const company = o.person.company;

  return (
    <Card as="li" className="space-y-4">
      <div className="flex items-start gap-3">
        <Avatar name={company.name} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="truncate font-bold">
              {company.website ? (
                <a href={company.website} target="_blank" className="hover:underline">
                  {company.name}
                </a>
              ) : (
                company.name
              )}
            </div>
            <Badge tone={status.tone}>
              {status.label}
              {o.sentAt ? ` ${IST_DAY.format(o.sentAt)}` : ""}
            </Badge>
          </div>
          <div className="text-sm text-ink-2">
            {o.person.name}
            {o.person.role && <span className="text-ink-3"> · {o.person.role}</span>}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {referral && (
          <Badge tone="violet" icon="users">
            Referral ask
          </Badge>
        )}
        {o.kind === "followup" && (
          <Badge tone="slate" icon="clock">
            Follow-up
          </Badge>
        )}
        <span className="inline-flex min-w-0 items-center gap-1 rounded-full border border-line bg-surface-2 px-2 py-0.5 text-xs font-medium text-ink-2">
          <Icon name="mail" className="size-3" />
          <span className="truncate">{o.toEmail}</span>
          {addr?.verification === "verified" && <Icon name="checkCircle" className="size-3.5 text-green-ink" aria-label="verified" />}
        </span>
        {draft && <CopyButton text={o.toEmail} label="Copy address" />}
      </div>

      {o.job && (
        <a href={o.job.url} target="_blank" className="flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline">
          <Icon name="briefcase" className="size-4" />
          <span className="truncate">{o.job.title}</span>
        </a>
      )}

      {draft && o.needsReview && o.reviewNote && (
        <Notice tone="amber" title="Check before sending">
          {o.reviewNote}
        </Notice>
      )}

      <details className="group overflow-hidden rounded-2xl border border-line bg-surface-2" open={draft}>
        <summary className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2.5">
          <span className="min-w-0 truncate text-sm font-bold">{o.subject}</span>
          <Icon name="chevronDown" className="size-4 text-ink-3 transition group-open:rotate-180" />
        </summary>
        <div className="border-t border-line px-3 py-3">
          <pre className="font-sans text-sm leading-relaxed whitespace-pre-wrap text-ink-2 [overflow-wrap:anywhere]">{o.body}</pre>
          {draft && (
            <div className="mt-3 flex gap-2">
              <CopyButton text={o.subject} label="Copy subject" />
              <CopyButton text={o.body} label="Copy email" />
            </div>
          )}
        </div>
      </details>

      <div className="flex flex-wrap items-center gap-2">
        {draft && (
          <>
            <a href={mailto(o)} className={buttonClass("primary", "sm")}>
              <Icon name="send" className="size-3.5" />
              Open in mail app
            </a>
            <a href={gmailCompose(o, account)} target="_blank" className={buttonClass("secondary", "sm")}>
              Gmail on the web
            </a>
            <Mark id={o.id} outcome="sent" label="Mark as sent" icon="check" variant="success" />
            <form action={discardOutreachAction} className="ml-auto">
              <input type="hidden" name="outreachId" value={o.id} />
              <button className={buttonClass("danger", "sm")}>
                <Icon name="x" className="size-3.5" />
                Discard
              </button>
            </form>
          </>
        )}
        {o.status === "sent" && (
          <>
            {referral && o.jobId && <Mark id={o.id} outcome="referred" label="They referred me" icon="users" variant="primary" />}
            <Mark id={o.id} outcome="replied" label="Got a reply" icon="checkCircle" variant={referral ? "secondary" : "success"} />
            <Mark id={o.id} outcome="opted_out" label="Said no" />
            <Mark id={o.id} outcome="bounced" label="Bounced" />
            {o.followups === 0 && o.kind === "initial" && <Mark id={o.id} outcome="unsent" label="Undo sent" variant="ghost" />}
          </>
        )}
      </div>
      {o.status === "sent" && o.followupDue && (
        <p className="flex items-center gap-1.5 text-xs text-ink-3">
          <Icon name="clock" className="size-3.5" />
          Follow-up drafted {IST_DAY.format(o.followupDue)} if there&apos;s no answer
        </p>
      )}
    </Card>
  );
}
