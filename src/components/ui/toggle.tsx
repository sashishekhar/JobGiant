import { cx } from "./tone";

/** A switch drawn as a submit button (the surrounding <form> flips the setting). */
export function ToggleButton({ on, label }: { on: boolean; label: string }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label={`Turn ${label} ${on ? "off" : "on"}`}
      className={cx("relative h-7 w-12 shrink-0 rounded-full transition", on ? "bg-primary" : "bg-line-strong")}
    >
      <span className={cx("absolute top-1 size-5 rounded-full bg-white shadow transition-all", on ? "left-6" : "left-1")} />
    </button>
  );
}
