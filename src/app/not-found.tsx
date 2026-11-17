import Link from "next/link";
import { buttonClass, Icon } from "@/components/ui";

export const metadata = { title: "Not found" };

export default function NotFound() {
  return (
    <main className="flex min-h-[60dvh] flex-col items-center justify-center px-6 py-16 text-center">
      <span className="flex size-14 items-center justify-center rounded-2xl bg-surface text-ink-3 shadow-card ring-1 ring-line">
        <Icon name="search" className="size-6" />
      </span>
      <h1 className="mt-4 text-xl font-extrabold tracking-tight">Nothing here</h1>
      <p className="mt-1 max-w-xs text-sm text-ink-3">This page doesn&apos;t exist, or the job it was about is gone.</p>
      <Link href="/" className={buttonClass("primary", "md", "mt-5")}>
        <Icon name="home" />
        Back home
      </Link>
    </main>
  );
}
