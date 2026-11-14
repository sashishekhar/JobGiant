"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";

export type Option = [value: string, label: string];
export interface FilterField {
  name: string;
  options: Option[]; // the first option ("" value) doubles as the field's label
}

/** Search box + filter menus. Menus apply as soon as they change; empty filters stay out of the URL. */
export function JobFilters({ values, main, more }: { values: Record<string, string>; main: FilterField[]; more: FilterField[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const go = (form: HTMLFormElement) => {
    const params = new URLSearchParams();
    for (const [k, v] of new FormData(form)) if (typeof v === "string" && v.trim()) params.set(k, v.trim());
    const query = params.toString();
    startTransition(() => router.push(query ? `/jobs?${query}` : "/jobs"));
  };

  const moreActive = more.filter((f) => values[f.name]).length;
  const anyActive = moreActive > 0 || main.some((f) => values[f.name]) || Boolean(values.q);

  const select = (f: FilterField) => (
    <select
      key={f.name}
      name={f.name}
      defaultValue={values[f.name] ?? ""}
      className={`min-w-0 rounded-lg border bg-slate-900 px-2 py-2 text-sm ${values[f.name] ? "border-blue-600 text-blue-200" : "border-slate-700 text-slate-300"}`}
    >
      {f.options.map(([value, label]) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </select>
  );

  return (
    <form
      // Remount when the URL changes (e.g. "Clear"), so the menus show what's applied.
      key={JSON.stringify(values)}
      onSubmit={(e) => {
        e.preventDefault();
        go(e.currentTarget);
      }}
      onChange={(e) => {
        if ((e.target as HTMLElement).tagName === "SELECT") go(e.currentTarget);
      }}
      className={`space-y-2 ${pending ? "opacity-60" : ""}`}
    >
      <div className="flex gap-2">
        <input
          name="q"
          type="search"
          defaultValue={values.q ?? ""}
          placeholder="Search title or company"
          className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm"
        />
        <button className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-300 hover:bg-slate-800">Search</button>
      </div>
      <div className="grid grid-cols-2 gap-2">{main.map(select)}</div>
      <details open={moreActive > 0} className="rounded-lg border border-slate-800 px-3 py-2">
        <summary className="cursor-pointer text-sm text-slate-400">
          More filters{moreActive > 0 && <span className="ml-1 text-blue-300">({moreActive} on)</span>}
        </summary>
        <div className="mt-2 grid grid-cols-2 gap-2 pb-1">{more.map(select)}</div>
      </details>
      {anyActive && (
        <Link href="/jobs" className="inline-block text-xs text-slate-500 underline hover:text-slate-300">
          Clear filters
        </Link>
      )}
    </form>
  );
}
