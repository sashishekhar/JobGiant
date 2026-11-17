import { cx } from "./tone";

/** The JG mark (the same gradient as the app icon). */
export function LogoMark({ className }: { className?: string }) {
  return (
    <span
      className={cx("flex items-center justify-center rounded-xl bg-gradient-to-br from-[#2563eb] to-[#7c3aed] font-extrabold tracking-tight text-white shadow-sm", className ?? "size-9 text-sm")}
    >
      JG
    </span>
  );
}
