import { redirect } from "next/navigation";
import { auth, signIn } from "@/auth";
import { buttonClass, GitHubMark, LogoMark, Notice } from "@/components/ui";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if ((await auth())?.user) redirect("/");
  const { error } = await searchParams;

  return (
    <main className="flex min-h-dvh items-center justify-center bg-[radial-gradient(ellipse_at_top,var(--blue-soft),transparent_60%)] p-6">
      <div className="w-full max-w-sm rounded-3xl border border-line bg-surface p-8 text-center shadow-card">
        <LogoMark className="mx-auto size-16 rounded-2xl text-2xl" />
        <h1 className="mt-5 text-2xl font-extrabold tracking-tight">JobGiant</h1>
        <p className="mt-1 text-sm text-ink-3">Job hunting on autopilot</p>
        {error && (
          <Notice tone="red" className="mt-6 text-left">
            {error === "AccessDenied" ? "This GitHub account isn't allowed." : "Sign-in failed. Try again."}
          </Notice>
        )}
        <form
          action={async () => {
            "use server";
            await signIn("github", { redirectTo: "/" });
          }}
          className="mt-6"
        >
          <button className={buttonClass("dark", "lg", "w-full")}>
            <GitHubMark />
            Sign in with GitHub
          </button>
        </form>
      </div>
    </main>
  );
}
