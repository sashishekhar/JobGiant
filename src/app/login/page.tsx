import { redirect } from "next/navigation";
import { auth, signIn } from "@/auth";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if ((await auth())?.user) redirect("/");
  const { error } = await searchParams;

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center gap-6 p-6 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-slate-900 to-blue-900 text-2xl font-extrabold">
        JG
      </div>
      <div>
        <h1 className="text-2xl font-semibold">JobGiant</h1>
        <p className="mt-1 text-sm text-slate-400">Job hunting on autopilot</p>
      </div>
      {error && (
        <p className="rounded-lg bg-red-950 px-4 py-2 text-sm text-red-300">
          {error === "AccessDenied" ? "This GitHub account isn't allowed." : "Sign-in failed. Try again."}
        </p>
      )}
      <form
        action={async () => {
          "use server";
          await signIn("github", { redirectTo: "/" });
        }}
        className="w-full"
      >
        <button className="w-full rounded-xl bg-slate-100 px-4 py-3 font-medium text-slate-900 active:bg-slate-300">
          Sign in with GitHub
        </button>
      </form>
    </main>
  );
}
