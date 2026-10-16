"use client";

import { useActionState, useState } from "react";
import type { FilledAnswer } from "@/apply/types";
import { approveAnswersAction } from "../../../actions";

export function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1200);
      }}
      className="shrink-0 rounded border border-slate-700 px-2 py-0.5 text-[11px] text-slate-400 hover:bg-slate-800"
    >
      {done ? "copied" : "copy"}
    </button>
  );
}

/** Questions waiting on you, pre-filled with the proposed answer. */
export function ReviewForm({ applicationId, answers, options }: { applicationId: number; answers: FilledAnswer[]; options: Record<string, string[]> }) {
  const [state, action, pending] = useActionState(approveAnswersAction, null);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="applicationId" value={applicationId} />
      {answers.map((a) => {
        const opts = options[a.key];
        const current = a.value;
        return (
          <div key={a.key} className="space-y-1">
            <label className="block text-sm text-slate-200">
              {a.label}
              {a.required && <span className="text-red-400"> *</span>}
            </label>
            {a.note && <div className="text-[11px] text-amber-300">{a.note}</div>}
            {opts && a.kind === "multiselect" ? (
              <div className="space-y-1">
                <input type="hidden" name={`multi:${a.key}`} value="1" />
                {opts.map((o) => (
                  <label key={o} className="flex items-center gap-2 text-sm text-slate-300">
                    <input type="checkbox" name={`a:${a.key}`} value={o} defaultChecked={[current].flat().includes(o)} />
                    {o}
                  </label>
                ))}
              </div>
            ) : opts ? (
              <select name={`a:${a.key}`} defaultValue={typeof current === "string" ? current : ""} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm">
                <option value="">Choose…</option>
                {opts.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            ) : a.kind === "textarea" || String(current ?? "").length > 80 ? (
              <textarea name={`a:${a.key}`} defaultValue={String(current ?? "")} rows={6} className="w-full rounded-lg border border-slate-700 bg-slate-900 p-3 text-sm" />
            ) : (
              <input name={`a:${a.key}`} defaultValue={String(current ?? "")} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm" />
            )}
          </div>
        );
      })}
      <button disabled={pending} className="w-full rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium disabled:opacity-50 active:bg-blue-700">
        {pending ? "Saving…" : "Approve these answers"}
      </button>
      {state && <p className={`text-xs ${state.ok ? "text-emerald-300" : "text-red-300"}`}>{state.message}</p>}
    </form>
  );
}
