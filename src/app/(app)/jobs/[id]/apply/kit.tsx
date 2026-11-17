"use client";

import { useActionState } from "react";
import type { FilledAnswer } from "@/apply/types";
import { buttonClass } from "@/components/ui/button";
import { inputClass, selectClass, textareaClass } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { approveAnswersAction } from "../../../actions";
import { ActionMessage } from "../../../forms";

/** Questions waiting on you, pre-filled with the proposed answer. */
export function ReviewForm({ applicationId, answers, options }: { applicationId: number; answers: FilledAnswer[]; options: Record<string, string[]> }) {
  const [state, action, pending] = useActionState(approveAnswersAction, null);
  return (
    <form action={action} className="space-y-5">
      <input type="hidden" name="applicationId" value={applicationId} />
      {answers.map((a) => {
        const opts = options[a.key];
        const current = a.value;
        const id = `q-${a.key}`;
        return (
          <div key={a.key} className="space-y-1.5">
            <label htmlFor={opts && a.kind === "multiselect" ? undefined : id} className="block text-sm font-semibold">
              {a.label}
              {a.required && <span className="text-red-ink"> *</span>}
            </label>
            {a.note && (
              <div className="flex items-center gap-1 text-xs font-medium text-amber-ink">
                <Icon name="sparkles" className="size-3.5" />
                {a.note}
              </div>
            )}
            {opts && a.kind === "multiselect" ? (
              <fieldset className="space-y-1.5 rounded-xl border border-line bg-surface-2 p-3" aria-label={a.label}>
                <input type="hidden" name={`multi:${a.key}`} value="1" />
                {opts.map((o) => (
                  <label key={o} className="flex items-center gap-2.5 text-sm">
                    <input type="checkbox" name={`a:${a.key}`} value={o} defaultChecked={[current].flat().includes(o)} className="size-4 accent-[var(--primary)]" />
                    {o}
                  </label>
                ))}
              </fieldset>
            ) : opts ? (
              <select id={id} name={`a:${a.key}`} defaultValue={typeof current === "string" ? current : ""} className={selectClass}>
                <option value="">Choose…</option>
                {opts.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            ) : a.kind === "textarea" || String(current ?? "").length > 80 ? (
              <textarea id={id} name={`a:${a.key}`} defaultValue={String(current ?? "")} rows={6} className={textareaClass} />
            ) : (
              <input id={id} name={`a:${a.key}`} defaultValue={String(current ?? "")} className={inputClass} />
            )}
          </div>
        );
      })}
      <button disabled={pending} className={buttonClass("primary", "lg", "w-full")}>
        <Icon name="check" />
        {pending ? "Saving…" : "Approve these answers"}
      </button>
      <ActionMessage state={state} />
    </form>
  );
}
