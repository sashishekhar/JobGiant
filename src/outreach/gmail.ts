/**
 * Gmail over its REST API (no SDK): drafts, labels, threads.
 * Env: GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET (Google Cloud "Desktop app" OAuth
 * client) and GMAIL_REFRESH_TOKEN (from `npm run jg -- gmail:auth`).
 *
 * JobGiant never sends mail itself: it creates drafts. Drafts labelled
 * "JobGiant/queued" are sent by the Apps Script (apps-script/sender.gs) on
 * weekday mornings — and only queued when the auto-email switch is on.
 */

export const SCOPE = "https://www.googleapis.com/auth/gmail.modify";
export const LABELS = { root: "JobGiant", queued: "JobGiant/queued", sent: "JobGiant/sent" } as const;

const API = "https://gmail.googleapis.com/gmail/v1/users/me";

/** The draft or thread no longer exists (you deleted it in Gmail). */
export class NotFoundError extends Error {}

export function gmailConfigured(): boolean {
  return Boolean(process.env.GMAIL_CLIENT_ID && process.env.GMAIL_CLIENT_SECRET && process.env.GMAIL_REFRESH_TOKEN);
}

let cached: { token: string; expires: number } | undefined;

async function accessToken(): Promise<string> {
  if (cached && cached.expires > Date.now() + 60_000) return cached.token;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GMAIL_CLIENT_ID!,
      client_secret: process.env.GMAIL_CLIENT_SECRET!,
      refresh_token: process.env.GMAIL_REFRESH_TOKEN!,
      grant_type: "refresh_token",
    }),
  });
  const body = (await res.json()) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!body.access_token) throw new Error(`Gmail auth failed: ${body.error} ${body.error_description ?? ""}. Run \`npm run jg -- gmail:auth\` again.`);
  cached = { token: body.access_token, expires: Date.now() + (body.expires_in ?? 3600) * 1000 };
  return cached.token;
}

async function gmail<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json", ...init.headers },
  });
  if (res.status === 404) throw new NotFoundError(`Gmail ${path.split("?")[0]} not found`);
  if (!res.ok) throw new Error(`Gmail ${init.method ?? "GET"} ${path.split("?")[0]} → ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

// ---------- building the message ----------

const base64url = (s: string | Buffer) => Buffer.from(s).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** RFC 2047 encoding for headers with non-ASCII characters (₹, —, names). */
const encodeHeader = (v: string) => (/^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v).toString("base64")}?=`);

export interface Mail {
  to: string;
  subject: string;
  body: string; // plain text
  inReplyTo?: string; // Message-ID header of the message being answered (follow-ups)
}

export function buildRaw(m: Mail): string {
  const headers = [
    `To: ${m.to}`,
    `Subject: ${encodeHeader(m.subject)}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    ...(m.inReplyTo ? [`In-Reply-To: ${m.inReplyTo}`, `References: ${m.inReplyTo}`] : []),
  ];
  const body = Buffer.from(m.body.replace(/\r?\n/g, "\r\n")).toString("base64").replace(/(.{76})/g, "$1\r\n");
  return base64url(`${headers.join("\r\n")}\r\n\r\n${body}`);
}

// ---------- labels ----------

let labelIds: Record<string, string> | undefined;

export async function ensureLabels(): Promise<Record<string, string>> {
  if (labelIds) return labelIds;
  const { labels } = await gmail<{ labels: { id: string; name: string }[] }>("/labels");
  const ids: Record<string, string> = {};
  for (const name of Object.values(LABELS)) {
    const found = labels.find((l) => l.name === name);
    ids[name] = found
      ? found.id
      : (await gmail<{ id: string }>("/labels", { method: "POST", body: JSON.stringify({ name, labelListVisibility: "labelShow", messageListVisibility: "show" }) })).id;
  }
  labelIds = ids;
  return ids;
}

/**
 * Labels are set on the whole thread: Gmail gives a draft a new message id every
 * time it's edited, but the thread id stays the same.
 */
export async function labelThread(threadId: string, add: string[], remove: string[] = []): Promise<void> {
  const ids = await ensureLabels();
  await gmail(`/threads/${threadId}/modify`, {
    method: "POST",
    body: JSON.stringify({ addLabelIds: add.map((n) => ids[n]!), removeLabelIds: remove.map((n) => ids[n]!) }),
  });
}

// ---------- drafts & threads ----------

export interface Draft {
  draftId: string;
  messageId: string;
  threadId: string;
}

export async function createDraft(m: Mail, threadId?: string): Promise<Draft> {
  const d = await gmail<{ id: string; message: { id: string; threadId: string } }>("/drafts", {
    method: "POST",
    body: JSON.stringify({ message: { raw: buildRaw(m), ...(threadId ? { threadId } : {}) } }),
  });
  await labelThread(d.message.threadId, [LABELS.root]);
  return { draftId: d.id, messageId: d.message.id, threadId: d.message.threadId };
}

export async function deleteDraft(draftId: string): Promise<void> {
  await gmail(`/drafts/${draftId}`, { method: "DELETE" }).catch(() => undefined);
}

export interface ThreadMessage {
  id: string;
  labelIds: string[];
  internalDate: number;
  from: string;
  messageIdHeader?: string;
  snippet: string;
}

/** All messages in a thread; throws NotFoundError if it's gone (e.g. you deleted the draft). */
export async function getThread(threadId: string): Promise<ThreadMessage[]> {
  const t = await gmail<{
    messages: { id: string; labelIds?: string[]; internalDate: string; snippet: string; payload: { headers: { name: string; value: string }[] } }[];
  }>(`/threads/${threadId}?format=metadata&metadataHeaders=From&metadataHeaders=Message-ID`);
  return t.messages.map((m) => ({
    id: m.id,
    labelIds: m.labelIds ?? [],
    internalDate: Number(m.internalDate),
    from: m.payload.headers.find((h) => h.name.toLowerCase() === "from")?.value ?? "",
    messageIdHeader: m.payload.headers.find((h) => h.name.toLowerCase() === "message-id")?.value,
    snippet: m.snippet,
  }));
}

export async function myAddress(): Promise<string> {
  return (await gmail<{ emailAddress: string }>("/profile")).emailAddress;
}
