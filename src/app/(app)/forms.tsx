"use client";

import { useActionState } from "react";
import { runWorkerAction, saveSettingAction, type ActionResult } from "./actions";

function Result({ state }: { state: ActionResult | null }) {
  if (!state) return null;
  return (
    <pre
      className={`mt-2 whitespace-pre-wrap rounded-lg px-3 py-2 text-xs ${
        state.ok ? "bg-emerald-950 text-emerald-300" : "bg-red-950 text-red-300"
      }`}
    >
      {state.message}
    </pre>
  );
}

export function RunWorkerForm({ commands }: { commands: readonly string[] }) {
  const [state, action, pending] = useActionState(runWorkerAction, null);
  return (
    <form action={action}>
      <div className="flex gap-2">
        <select name="command" className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm">
          {commands.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <button
          disabled={pending}
          className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium disabled:opacity-50 active:bg-blue-700"
        >
          {pending ? "Starting…" : "Run"}
        </button>
      </div>
      <Result state={state} />
    </form>
  );
}

export function SettingsEditor({ name, title, initialYaml }: { name: string; title: string; initialYaml: string }) {
  const [state, action, pending] = useActionState(saveSettingAction, null);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="name" value={name} />
      <div className="flex items-center justify-between">
        <h2 className="font-medium">{title}</h2>
        <button
          disabled={pending}
          className="rounded-lg bg-blue-600 px-4 py-1.5 text-sm font-medium disabled:opacity-50 active:bg-blue-700"
        >
          {pending ? "Saving…" : "Save"}
        </button>
      </div>
      <textarea
        name="yaml"
        defaultValue={initialYaml}
        spellCheck={false}
        rows={22}
        className="w-full rounded-lg border border-slate-700 bg-slate-900 p-3 font-mono text-xs leading-relaxed"
      />
      <Result state={state} />
    </form>
  );
}
