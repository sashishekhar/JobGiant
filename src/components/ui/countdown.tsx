"use client";

import { useEffect, useState } from "react";

const pad = (n: number) => String(n).padStart(2, "0");

/** "4d 03h 45m 17s" until `to`, ticking every second; `done` once it has passed. */
export function Countdown({ to, done = "now" }: { to: string; done?: string }) {
  const target = new Date(to).getTime();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  // Before hydration, render nothing time-dependent so server and client markup match.
  if (now === null) return <span className="font-mono tabular-nums">…</span>;
  const left = Math.max(0, Math.floor((target - now) / 1000));
  if (!left) return <span className="font-mono">{done}</span>;
  const d = Math.floor(left / 86400);
  const h = Math.floor((left % 86400) / 3600);
  const m = Math.floor((left % 3600) / 60);
  return (
    <span className="font-mono font-semibold tabular-nums">
      {d > 0 && `${d}d `}
      {pad(h)}h {pad(m)}m {pad(left % 60)}s
    </span>
  );
}
