/**
 * The nightly digest by email, sent through Resend (resend.com) to your own inbox.
 *
 * This is a notification to you, not outreach: it only ever goes to DIGEST_EMAIL,
 * from Resend's servers. JobGiant still never emails anyone else in your name and
 * never touches your mailbox.
 *
 * Env: RESEND_API_KEY, DIGEST_EMAIL (where it goes), DIGEST_FROM (optional). Without
 * a domain of your own, Resend only delivers from its shared "onboarding@resend.dev"
 * to the address you signed up to Resend with, so use that address as DIGEST_EMAIL.
 */

const DEFAULT_FROM = "JobGiant <onboarding@resend.dev>";

export function emailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.DIGEST_EMAIL);
}

/** The digest's Telegram-style HTML lines as an email body (HTML + plain text). */
export function digestEmailBody(lines: string): { html: string; text: string } {
  const body = lines
    .split("\n")
    .map((l) => l.replace(/^( +)/, (s) => "&nbsp;".repeat(s.length)))
    .join("<br>\n");
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.55;color:#111">${body}</div>`;
  const text = lines
    .replace(/<a href="([^"]+)">([^<]*)<\/a>/g, "$2 ($1)")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
  return { html, text };
}

export async function sendEmail(msg: { subject: string; html: string; text: string }): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  const to = process.env.DIGEST_EMAIL;
  if (!key || !to) throw new Error("RESEND_API_KEY / DIGEST_EMAIL are not set.");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: process.env.DIGEST_FROM || DEFAULT_FROM, to: [to], subject: msg.subject, html: msg.html, text: msg.text }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 300)}`);
}
