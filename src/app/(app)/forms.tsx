"use client";

import { useActionState } from "react";
import { buttonClass, type ButtonVariant } from "@/components/ui/button";
import { selectClass, textareaClass } from "@/components/ui/field";
import { Icon, type IconName } from "@/components/ui/icons";
import { cx } from "@/components/ui/tone";
import { runWorkerAction, saveSettingAction, type ActionResult } from "./actions";

export function ActionMessage({ state }: { state: ActionResult | null }) {
  if (!state) return null;
  return (
    <p
      role="status"
      className={cx(
        "mt-3 flex items-start gap-2 rounded-xl border px-3 py-2 text-xs whitespace-pre-wrap",
        state.ok ? "border-green-line bg-green-soft text-green-ink" : "border-red-line bg-red-soft text-red-ink",
      )}
    >
      <Icon name={state.ok ? "checkCircle" : "alert"} className="mt-px size-3.5" />
      {state.message}
    </p>
  );
}

export function RunWorkerForm({ commands }: { commands: readonly string[] }) {
  const [state, action, pending] = useActionState(runWorkerAction, null);
  return (
    <form action={action}>
      <div className="flex gap-2">
        <select name="command" aria-label="Worker command" className={selectClass}>
          {commands.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <button disabled={pending} className={buttonClass("primary", "md", "h-auto")}>
          <Icon name="play" className="size-3.5" />
          {pending ? "Starting…" : "Run"}
        </button>
      </div>
      <ActionMessage state={state} />
    </form>
  );
}

export function SettingsEditor({ name, title, hint, initialYaml }: { name: string; title: string; hint?: string; initialYaml: string }) {
  const [state, action, pending] = useActionState(saveSettingAction, null);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="name" value={name} />
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-bold">{title}</h2>
          {hint && <p className="text-xs text-ink-3">{hint}</p>}
        </div>
        <button disabled={pending} className={buttonClass("primary", "md")}>
          {pending ? "Saving…" : "Save"}
        </button>
      </div>
      <textarea
        name="yaml"
        aria-label={title}
        defaultValue={initialYaml}
        placeholder="Nothing saved yet. Paste the YAML here (start from the template above), then Save."
        spellCheck={false}
        rows={20}
        className={cx(textareaClass, "bg-surface-2 font-mono text-xs")}
      />
      <ActionMessage state={state} />
    </form>
  );
}

/**
 * A button that starts the worker for one job (tailor, submit now) and says
 * what happened underneath, instead of failing silently or breaking the page.
 */
export function JobWorkerButton({
  action,
  jobId,
  label,
  pendingLabel,
  icon,
  variant = "secondary",
}: {
  action: (prev: ActionResult | null, form: FormData) => Promise<ActionResult>;
  jobId: number;
  label: string;
  pendingLabel: string;
  icon: IconName;
  variant?: ButtonVariant;
}) {
  const [state, run, pending] = useActionState(action, null);
  return (
    <form action={run} className="contents">
      <input type="hidden" name="jobId" value={jobId} />
      <button disabled={pending || state?.ok} className={buttonClass(variant, "md")}>
        <Icon name={state?.ok ? "check" : icon} />
        {pending ? pendingLabel : state?.ok ? "Started" : label}
      </button>
      {state && (
        <span className="basis-full">
          <ActionMessage state={state} />
        </span>
      )}
    </form>
  );
}
