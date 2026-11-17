"use client";

import { buttonClass } from "@/components/ui/button";
import { Icon } from "@/components/ui/icons";

/** Shown inside the app shell when a page fails to load, with a way to retry. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="flex min-h-[50dvh] flex-col items-center justify-center px-6 py-16 text-center">
      <span className="flex size-14 items-center justify-center rounded-2xl bg-red-soft text-red-ink ring-1 ring-red-line">
        <Icon name="alert" className="size-6" />
      </span>
      <h1 className="mt-4 text-xl font-extrabold tracking-tight">This page didn&apos;t load</h1>
      <p className="mt-1 max-w-sm text-sm text-ink-3">
        Something went wrong on the server. It&apos;s usually temporary (for example, the database waking up).
        {error.digest && <span className="mt-1 block font-mono text-xs">Ref {error.digest}</span>}
      </p>
      <button onClick={reset} className={buttonClass("primary", "md", "mt-5")}>
        Try again
      </button>
    </main>
  );
}
