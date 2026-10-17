import Link from "next/link";
import { prisma } from "@/lib/db";
import { getAutomation, getProfile } from "@/lib/settings";
import { approveOutreachAction, skipOutreachAction } from "../actions";

export const dynamic = "force-dynamic";

const TABS = [
  ["review", "Needs you"],
  ["drafted", "Drafts"],
  ["queued", "Queued"],
  ["sent", "Sent"],
  ["replied", "Replies"],
  ["all", "All"],
] as const;
type Tab = (typeof TABS)[number][0];

const WHERE: Record<Tab, object> = {
  review: { status: "drafted", needsReview: true },
  drafted: { status: "drafted", needsReview: false },
  queued: { status: "queued" },
  sent: { status: "sent" },
  replied: { status: { in: ["replied", "opted_out", "bounced"] } },
  all: {},
};

const STATUS: Record<string, { text: string; cls: string }> = {
  drafted: { text: "draft", cls: "text-slate-400" },
  queued: { text: "queued to send", cls: "text-blue-300" },
  sent: { text: "sent", cls: "text-emerald-400" },
  replied: { text: "replied", cls: "text-emerald-300" },
  opted_out: { text: "said no", cls: "text-slate-400" },
  bounced: { text: "bounced", cls: "text-red-400" },
  skipped: { text: "skipped", cls: "text-slate-600" },
};
const DATE = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

export default async function OutreachPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab: raw } = await searchParams;
  const counts = await Promise.all(TABS.map(([t]) => prisma.outreach.count({ where: WHERE[t] })));
  const tab: Tab = TABS.some(([t]) => t === raw) ? (raw as Tab) : counts[0] ? "review" : "all";
  const [rows, automation, profile] = await Promise.all([
    prisma.outreach.findMany({
      where: WHERE[tab],
      orderBy: { updatedAt: "desc" },
      take: 100,
      include: { person: { include: { company: true, emails: true } }, job: { select: { title: true, url: true } } },
    }),
    getAutomation(),
    getProfile().catch(() => null),
  ]);
  const gmail = (path: string) => `https://mail.google.com/mail/?authuser=${encodeURIComponent(profile?.email ?? "")}#${path}`;

  return (
    <main className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold">Outreach</h1>
        <p className="text-xs text-slate-500">
          Emails to hiring managers and founders, written nightly as Gmail drafts. Auto-email is{" "}
          <Link href="/" className={automation.autoEmail ? "text-emerald-400 underline" : "text-slate-300 underline"}>
            {automation.autoEmail ? "on: approved drafts go out on weekday mornings" : "off: nothing is sent"}
          </Link>
          .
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
          const pending = o.status === "drafted" || o.status === "queued";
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
                    {o.kind === "followup" && <span className="ml-2 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-normal text-slate-400">follow-up</span>}
                  </div>
                  <div className="text-xs text-slate-400">
                    {o.person.name}
                    {o.person.role ? ` · ${o.person.role}` : ""} · {o.toEmail}
                    {addr?.verification === "verified" && <span className="text-emerald-400"> ✓</span>}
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
              {o.needsReview && o.reviewNote && <div className="mt-1 text-xs text-amber-400">Check: {o.reviewNote}</div>}

              <details className="mt-2">
                <summary className="cursor-pointer text-sm text-slate-200">{o.subject}</summary>
                <pre className="mt-2 whitespace-pre-wrap font-sans text-sm text-slate-300">{o.body}</pre>
              </details>

              <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
                {o.needsReview && pending && (
                  <form action={approveOutreachAction}>
                    <input type="hidden" name="outreachId" value={o.id} />
                    <button className="rounded bg-emerald-700 px-2 py-1 text-white hover:bg-emerald-600">Looks good</button>
                  </form>
                )}
                {pending && (
                  <form action={skipOutreachAction}>
                    <input type="hidden" name="outreachId" value={o.id} />
                    <button className="text-slate-500 hover:text-slate-200">Don&apos;t send</button>
                  </form>
                )}
                {o.gmailThreadId &&
                  (pending && o.gmailMessageId ? (
                    <a href={gmail(`drafts?compose=${o.gmailMessageId}`)} target="_blank" className="text-blue-300 underline">
                      Edit in Gmail
                    </a>
                  ) : (
                    <a href={gmail(`all/${o.gmailThreadId}`)} target="_blank" className="text-blue-300 underline">
                      Open in Gmail
                    </a>
                  ))}
                {!o.gmailThreadId && pending && <span className="text-slate-600">goes to Gmail once it&apos;s connected</span>}
                {o.followupDue && o.status === "sent" && <span className="text-slate-500">follow-up {DATE.format(o.followupDue)} if no reply</span>}
              </div>
            </li>
          );
        })}
      </ul>
    </main>
  );
}
