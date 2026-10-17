import { exec } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { ROOT } from "@/lib/paths";
import { SCOPE } from "./gmail";

/**
 * One-time Gmail sign-in on your PC (`npm run jg -- gmail:auth`): opens Google's
 * consent page, catches the redirect on 127.0.0.1, swaps the code for a refresh
 * token and writes it to .env as GMAIL_REFRESH_TOKEN. Copy that value into the
 * GitHub secret of the same name so the nightly worker can make drafts.
 */
export async function gmailAuth(): Promise<void> {
  const clientId = process.env.GMAIL_CLIENT_ID;
  const clientSecret = process.env.GMAIL_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error("Set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET in .env first (Google Cloud → Credentials → Desktop app).");

  const code = await new Promise<{ code: string; redirect: string }>((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const got = url.searchParams.get("code");
      const error = url.searchParams.get("error");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(got ? "<h2>JobGiant is connected to Gmail.</h2>You can close this tab." : `<h2>Not connected: ${error ?? "no code"}</h2>`);
      server.close();
      if (got) resolve({ code: got, redirect: `http://127.0.0.1:${(server.address() as { port: number }).port}` });
      else reject(new Error(`Google sign-in failed: ${error ?? "no code"}`));
    });
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as { port: number }).port;
      const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      auth.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: `http://127.0.0.1:${port}`,
        response_type: "code",
        scope: SCOPE,
        access_type: "offline",
        prompt: "consent", // always return a refresh token
      }).toString();
      console.log(`Opening Google sign-in. If no browser opens, visit:\n${auth}\n`);
      exec(process.platform === "win32" ? `start "" "${auth}"` : `open "${auth}"`);
    });
  });

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code: code.code, client_id: clientId, client_secret: clientSecret, redirect_uri: code.redirect, grant_type: "authorization_code" }),
  });
  const body = (await res.json()) as { refresh_token?: string; error?: string; error_description?: string };
  if (!body.refresh_token) throw new Error(`No refresh token: ${body.error} ${body.error_description ?? ""}`);

  const envPath = path.join(ROOT, ".env");
  const env = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : "";
  const line = `GMAIL_REFRESH_TOKEN=${body.refresh_token}`;
  fs.writeFileSync(envPath, /^GMAIL_REFRESH_TOKEN=.*$/m.test(env) ? env.replace(/^GMAIL_REFRESH_TOKEN=.*$/m, line) : `${env.trimEnd()}\n${line}\n`);
  console.log("✔ Saved GMAIL_REFRESH_TOKEN to .env. Add the same value as a GitHub secret named GMAIL_REFRESH_TOKEN.");
}
