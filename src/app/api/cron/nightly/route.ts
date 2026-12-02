import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { startWorker } from "@/lib/github";

/**
 * Starts the nightly run on time. Vercel Cron calls this daily (vercel.json) with
 * "Authorization: Bearer <CRON_SECRET>". GitHub's own schedule starts runs hours
 * late, so it's only a fallback now: a nightly it starts skips itself when this
 * one already ran (lib/nightly.ts).
 *
 * Env (Vercel): CRON_SECRET, plus GITHUB_REPO and GITHUB_DISPATCH_TOKEN (already used by "Run worker").
 */

export const dynamic = "force-dynamic";

function authorized(header: string | null, secret: string): boolean {
  const want = Buffer.from(`Bearer ${secret}`);
  const got = Buffer.from(header ?? "");
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not set in Vercel" }, { status: 500 });
  if (!authorized(req.headers.get("authorization"), secret)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    await startWorker("nightly");
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 502 });
  }
  return NextResponse.json({ started: "nightly", at: new Date().toISOString() });
}
