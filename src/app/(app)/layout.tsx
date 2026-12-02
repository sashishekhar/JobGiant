import { requireUser } from "@/auth";
import { LIVE_KIT } from "@/apply/kits";
import { AppNav } from "@/components/nav/app-nav";
import { Notice } from "@/components/ui";
import { prisma } from "@/lib/db";
import { getClaudeHealth } from "@/lib/health";

const DAY = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireUser();
  // Badges on the tabs: things waiting on you. Never let them break the page.
  const [kits, drafts, claude] = await Promise.all([
    prisma.application.count({ where: { status: { in: ["needs_review", "blocked", "failed"] }, ...LIVE_KIT } }).catch(() => 0),
    prisma.outreach.count({ where: { status: "drafted" } }).catch(() => 0),
    getClaudeHealth().catch(() => ({ failingSince: null })),
  ]);

  return (
    <div className="min-h-dvh">
      <AppNav counts={{ shortlist: kits, outreach: drafts }} />
      <div className="mx-auto max-w-3xl px-4 pt-5 pb-[calc(6rem+env(safe-area-inset-bottom))] md:pb-16">
        {claude.failingSince && (
          // On every page: without Claude nothing new is reviewed, tailored or drafted.
          <Notice tone="red" title={`Claude has stopped working (since ${DAY.format(new Date(claude.failingSince))})`} className="mb-4">
            Its login was revoked or expired, so no jobs are reviewed, no resumes tailored and no emails drafted. On your PC run{" "}
            <code className="font-mono whitespace-nowrap">claude setup-token</code>, paste the token into the GitHub secret{" "}
            <code className="font-mono whitespace-nowrap">CLAUDE_CODE_OAUTH_TOKEN</code>, then run <code className="font-mono whitespace-nowrap">doctor --llm</code> from Home. This
            banner clears on the next working call.
          </Notice>
        )}
        {children}
      </div>
    </div>
  );
}
