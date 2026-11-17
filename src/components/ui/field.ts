/** Shared form-control styles. */
export const inputClass =
  "w-full min-w-0 rounded-xl border border-line-strong bg-surface px-3 py-2.5 text-sm text-ink placeholder:text-ink-3 outline-none transition focus:border-primary focus:ring-4 focus:ring-ring";

export const selectClass = `${inputClass} appearance-none bg-[length:16px] bg-[right_10px_center] bg-no-repeat pr-8 bg-[url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%238a94a6' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E")]`;

export const textareaClass = `${inputClass} leading-relaxed`;
