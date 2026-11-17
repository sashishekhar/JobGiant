"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { buttonClass } from "@/components/ui/button";
import { inputClass, selectClass } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { cx } from "@/components/ui/tone";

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
      aria-label={f.options[0]?.[1] ?? f.name}
      defaultValue={values[f.name] ?? ""}
      className={cx(selectClass, values[f.name] && "border-blue-line bg-blue-soft font-semibold text-blue-ink")}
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
      className={cx("space-y-3 rounded-3xl border border-line bg-surface p-4 shadow-card transition", pending && "opacity-60")}
    >
      <div className="relative">
        <Icon name="search" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" />
        <input name="q" type="search" defaultValue={values.q ?? ""} placeholder="Search title or company" className={cx(inputClass, "pl-9")} />
      </div>
      <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">{main.map(select)}</div>
      <details open={moreActive > 0} className="group">
        <summary className="flex cursor-pointer items-center gap-1.5 text-sm font-semibold text-ink-2 hover:text-ink">
          <Icon name="filter" className="size-4" />
          More filters
          {moreActive > 0 && <span className="rounded-full bg-primary px-1.5 text-[11px] text-on-primary">{moreActive}</span>}
          <Icon name="chevronDown" className="size-4 transition group-open:rotate-180" />
        </summary>
        <div className="mt-3 grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">{more.map(select)}</div>
      </details>
      <div className="flex items-center gap-3">
        <button className={buttonClass("primary", "lg", "flex-1")} disabled={pending}>
          <Icon name="search" />
          {pending ? "Searching…" : "Search"}
        </button>
        {anyActive && (
          <Link href="/jobs" className={buttonClass("ghost", "lg")}>
            Clear
          </Link>
        )}
      </div>
    </form>
  );
}
