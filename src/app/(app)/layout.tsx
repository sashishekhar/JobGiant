import Link from "next/link";
import { requireUser, signOut } from "@/auth";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireUser();

  return (
    <div className="mx-auto max-w-2xl px-4 pb-16">
      <header className="sticky top-0 z-10 -mx-4 mb-4 flex items-center gap-4 border-b border-slate-800 bg-slate-950/90 px-4 py-3 backdrop-blur">
        <Link href="/" className="font-semibold">
          JobGiant
        </Link>
        <nav className="flex min-w-0 gap-3 overflow-x-auto whitespace-nowrap text-sm text-slate-400">
          <Link href="/" className="hover:text-slate-100">
            Home
          </Link>
          <Link href="/shortlist" className="hover:text-slate-100">
            Shortlist
          </Link>
          <Link href="/jobs" className="hover:text-slate-100">
            Jobs
          </Link>
          <Link href="/radar" className="hover:text-slate-100">
            Radar
          </Link>
          <Link href="/outreach" className="hover:text-slate-100">
            Outreach
          </Link>
          <Link href="/settings" className="hover:text-slate-100">
            Settings
          </Link>
        </nav>
        <form
          className="ml-auto"
          action={async () => {
            "use server";
            await signOut({ redirectTo: "/login" });
          }}
        >
          <button className="text-sm text-slate-500 hover:text-slate-200">Sign out</button>
        </form>
      </header>
      {children}
    </div>
  );
}
