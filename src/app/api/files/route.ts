import { NextResponse, type NextRequest } from "next/server";
import { requireUser } from "@/auth";
import { signedUrl } from "@/lib/storage";

// Stable link for stored files: checks you're signed in, then redirects to a
// short-lived signed URL. Only known folders can be opened.
const ALLOWED_PREFIXES = ["resumes/", "screenshots/"];

export async function GET(req: NextRequest) {
  await requireUser();
  const key = req.nextUrl.searchParams.get("key") ?? "";
  if (!ALLOWED_PREFIXES.some((p) => key.startsWith(p)) || key.includes("..")) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  return NextResponse.redirect(await signedUrl(key, 300));
}
