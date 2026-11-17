"use client";

import { useState } from "react";
import { Icon } from "./icons";
import { cx } from "./tone";

/** Copies text to the clipboard; shows a tick for a moment. */
export function CopyButton({ text, label = "Copy", className }: { text: string; label?: string; className?: string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setState("done");
        } catch {
          setState("failed"); // e.g. clipboard blocked on plain http
        }
        setTimeout(() => setState("idle"), 1400);
      }}
      className={cx(
        "inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border px-2 text-[11px] font-semibold transition",
        state === "done" ? "border-green-line bg-green-soft text-green-ink" : "border-line bg-surface text-ink-2 hover:bg-surface-2",
        className,
      )}
    >
      <Icon name={state === "done" ? "check" : "copy"} className="size-3.5" />
      {state === "done" ? "Copied" : state === "failed" ? "Couldn't copy" : label}
    </button>
  );
}
