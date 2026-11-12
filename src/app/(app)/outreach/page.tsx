import Link from "next/link";
import { prisma } from "@/lib/db";
import { getProfile } from "@/lib/settings";
import { discardOutreachAction, markOutreachAction } from "../actions";
import { CopyButton } from "../copy-button";

export const dynamic = "force-dynamic";

const TABS = [
  ["drafted", "To send"],
  ["sent", "Sent"],
  ["replied", "Answered"],
  ["all", "All"],
] as const;
type Tab = (typeof TABS)[number][0];

const WHERE: Record<Tab, object> = {
  drafted: { status: "drafted" },
  sent: { status: "sent" },
  replied: { status: { in: ["replied", "opted_out", "bounced"] } },
  all: {},
};

const STATUS: Record<string, { text: string; cls: string }> = {
  drafted: { text: "draft", cls: "text-slate-400" },
  sent: { text: "sent", cls: "text-emerald-400" },
  replied: { text: "replied", cls: "text-emerald-300" },
  opted_out: { text: "said no", cls: "text-slate-400" },
  bounced: { text: "bounced", cls: "text-red-400" },
  skipped: { text: "discarded", cls: "text-slate-600" },
};
const DATE = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

function Mark({ id, outcome, label, primary }: { id: number; outcome: string; label: string; primary?: boolean }) {
  return (
    <form action={markOutreachAction}>
      <input type="hidden" name="outreachId" value={id} />
      <input type="hidden" name="outcome" value={outcome} />
      <button className={primary ? "rounded bg-emerald-700 px-2 py-1 text-white hover:bg-emerald-600" : "rounded border border-slate-700 px-2 py-1 text-slate-300 hover:bg-slate-800"}>
        {label}
      </button>
    </form>
  );
}

export default async function OutreachPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab: raw } = await searchParams;
  const counts = await Promise.all(TABS.map(([t]) => prisma.outreach.count({ where: WHERE[t] })));
  const tab: Tab = TABS.some(([t]) => t === raw) ? (raw as Tab) : counts[0] ? "drafted" : "all";
  const [rows, profile] = await Promise.all([
    prisma.outreach.findMany({
      where: WHERE[tab],
      orderBy: { updatedAt: "desc" },
      take: 100,
      include: { person: { include: { company: true, emails: true } }, job: { select: { title: true, url: true } } },
    }),
    getProfile().catch(() => null),
  ]);

  const enc = encodeURIComponent;
  const mailto = (o: { toEmail: string; subject: string; body: string }) => `mailto:${o.toEmail}?subject=${enc(o.subject)}&body=${enc(o.body)}`;
  const gmailCompose = (o: { toEmail: string; subject: string; body: string }) =>
    `https://mail.google.com/mail/?view=cm&fs=1${profile ? `&authuser=${enc(profile.email)}` : ""}&to=${enc(o.toEmail)}&su=${enc(o.subject)}&body=${enc(o.body)}`;

  return (
    <main className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold">Outreach</h1>
        <p className="text-xs text-slate-500">
          Emails to hiring managers and founders, and referral asks to engineers at big companies about one shortlisted job, written nightly. Nothing is sent for you: open one in your mail app, read and edit it, send it
          (weekday mornings get the most replies), then tap <span className="text-slate-300">Mark as sent</span>. A follow-up is drafted a week
          later unless you mark an answer.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {TABS.map(([t, label], i) => (
          <Link
            key={t}
            href={`/outreach?tab=${t}`}
            className={`rounded-full border px-3 py-1 text-xs ${t === tab ? "border-blue-500 bg-blue-950 text-blue-200" : "border-slate-700 text-slate-400"}`}
          >
            {label} <span className="opacity-60">{counts[i]}</span>
          </Link>
        ))}
      </div>

      {!rows.length && <p className="text-sm text-slate-500">Nothing here yet.</p>}

      <ul className="space-y-2">
        {rows.map((o) => {
          const addr = o.person.emails.find((e) => e.address === o.toEmail);
          const status = STATUS[o.status] ?? { text: o.status, cls: "text-slate-400" };
          const draft = o.status === "drafted";
          return (
            <li key={o.id} className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-medium">
                    {o.person.company.website ? (
                      <a href={o.person.company.website} target="_blank" className="hover:underline">
                        {o.person.company.name}
                      </a>
                    ) : (
                      o.person.company.name
                    )}
                    {o.purpose === "referral" && <span className="ml-2 rounded bg-violet-950 px-1.5 py-0.5 text-[10px] font-normal text-violet-300">referral ask</span>}
                    {o.kind === "followup" && <span className="ml-2 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-normal text-slate-400">follow-up</span>}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-400">
                    <span>
                      {o.person.name}
                      {o.person.role ? ` · ${o.person.role}` : ""}
                    </span>
                    <span className="break-all text-slate-300">
                      {o.toEmail}
                      {addr?.verification === "verified" && <span className="text-emerald-400"> ✓</span>}
                    </span>
                    {draft && <CopyButton text={o.toEmail} />}
                  </div>
                </div>
                <div className={`shrink-0 text-xs ${status.cls}`}>
                  {status.text}
                  {o.sentAt ? ` ${DATE.format(o.sentAt)}` : ""}
                </div>
              </div>

              {o.job && (
                <div className="mt-1 text-xs text-slate-500">
                  About:{" "}
                  <a href={o.job.url} target="_blank" className="underline">
                    {o.job.title}
                  </a>
                </div>
              )}
              {draft && o.needsReview && o.reviewNote && <div className="mt-1 text-xs text-amber-400">Check before sending: {o.reviewNote}</div>}

              <details className="mt-2" open={draft}>
                <summary className="cursor-pointer text-sm text-slate-200">
                  {o.subject} {draft && <CopyButton text={o.subject} />}
                </summary>
                <pre className="mt-2 whitespace-pre-wrap font-sans text-sm text-slate-300">{o.body}</pre>
                {draft && (
                  <div className="mt-1">
                    <CopyButton text={o.body} />
                  </div>
                )}
              </details>

              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                {draft && (
                  <>
                    <a href={mailto(o)} className="rounded bg-blue-700 px-2 py-1 text-white hover:bg-blue-600">
                      Open in mail app
                    </a>
                    <a href={gmailCompose(o)} target="_blank" className="rounded border border-slate-700 px-2 py-1 text-slate-300 hover:bg-slate-800">
                      Gmail on the web
                    </a>
                    <Mark id={o.id} outcome="sent" label="Mark as sent" primary />
                    <form action={discardOutreachAction}>
                      <input type="hidden" name="outreachId" value={o.id} />
                      <button className="px-1 text-slate-500 hover:text-slate-200">Discard</button>
                    </form>
                  </>
                )}
                {o.status === "sent" && (
                  <>
                    {o.purpose === "referral" && o.jobId && <Mark id={o.id} outcome="referred" label="They referred me" primary />}
                    <Mark id={o.id} outcome="replied" label="Got a reply" primary={o.purpose !== "referral"} />
                    <Mark id={o.id} outcome="opted_out" label="Said no" />
                    <Mark id={o.id} outcome="bounced" label="Bounced" />
                    {o.followups === 0 && o.kind === "initial" && <Mark id={o.id} outcome="unsent" label="Undo sent" />}
                    {o.followupDue && <span className="text-slate-500">follow-up drafted {DATE.format(o.followupDue)} if no answer</span>}
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </main>
  );
}
