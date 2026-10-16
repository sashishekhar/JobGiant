/**
 * Telegram Bot API, used for the nightly digest and alerts.
 * Env: TELEGRAM_BOT_TOKEN (from @BotFather), TELEGRAM_CHAT_ID (your chat with the bot;
 * `npm run jg -- telegram:setup` finds it after you send the bot any message).
 */

const api = (token: string, method: string) => `https://api.telegram.org/bot${token}/${method}`;

export function telegramConfigured(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);
}

export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Sends HTML-formatted text, split into Telegram's 4096-character limit on line boundaries. */
export async function sendTelegram(html: string): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) throw new Error("TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID are not set.");

  const chunks: string[] = [];
  let current = "";
  for (const line of html.split("\n")) {
    if (current.length + line.length + 1 > 4000) {
      chunks.push(current);
      current = "";
    }
    current += (current ? "\n" : "") + line;
  }
  if (current) chunks.push(current);

  for (const text of chunks) {
    const res = await fetch(api(token, "sendMessage"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML", link_preview_options: { is_disabled: true } }),
    });
    if (!res.ok) throw new Error(`Telegram ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
}

/** Chats that have messaged the bot recently, so you can find your TELEGRAM_CHAT_ID. */
export async function recentChats(token: string): Promise<{ id: number; name: string }[]> {
  const res = await fetch(api(token, "getUpdates"));
  const body = (await res.json()) as {
    ok: boolean;
    result?: { message?: { chat: { id: number; first_name?: string; username?: string; title?: string } } }[];
  };
  if (!body.ok) throw new Error("Telegram rejected the token.");
  const chats = new Map<number, string>();
  for (const u of body.result ?? []) {
    const c = u.message?.chat;
    if (c) chats.set(c.id, c.title ?? c.username ?? c.first_name ?? String(c.id));
  }
  return [...chats].map(([id, name]) => ({ id, name }));
}
