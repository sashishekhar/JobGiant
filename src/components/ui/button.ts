import { cx } from "./tone";

/**
 * Button styles as a class string, so <button>, <a> and <Link> share one look.
 *   primary — the main action (blue)      accent — "go apply" actions (orange)
 *   secondary — outlined                  ghost — quiet text button
 *   success / danger — outcome actions      dark — high-contrast (sign in)
 */
export type ButtonVariant = "primary" | "accent" | "secondary" | "ghost" | "success" | "danger" | "dark";
export type ButtonSize = "sm" | "md" | "lg";

const VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-primary text-on-primary shadow-sm hover:bg-primary-hover",
  accent: "bg-accent text-white shadow-sm shadow-orange-500/20 hover:bg-accent-hover",
  secondary: "border border-line-strong bg-surface text-ink hover:bg-surface-2",
  ghost: "text-ink-2 hover:bg-surface-2 hover:text-ink",
  success: "bg-green-soft text-green-ink border border-green-line hover:brightness-95",
  danger: "text-red-ink hover:bg-red-soft",
  dark: "bg-ink text-surface shadow-sm hover:opacity-90",
};

const SIZE: Record<ButtonSize, string> = {
  sm: "h-8 gap-1.5 rounded-lg px-2.5 text-xs",
  md: "h-10 gap-2 rounded-xl px-3.5 text-sm",
  lg: "h-12 gap-2 rounded-2xl px-5 text-[15px]",
};

export function buttonClass(variant: ButtonVariant = "secondary", size: ButtonSize = "md", extra?: string): string {
  return cx(
    "inline-flex shrink-0 items-center justify-center font-semibold whitespace-nowrap transition active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50",
    VARIANT[variant],
    SIZE[size],
    extra,
  );
}
