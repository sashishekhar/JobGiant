import { chromium, type Locator, type Page } from "playwright";
import type { AtsTarget, FilledAnswer } from "./types";

/**
 * Fills an application form in headless Chromium, per ATS. Never tries to get
 * past a CAPTCHA or hide that it's a browser: if a form challenges us, the
 * application goes to your manual queue.
 */

export interface FillResult {
  filled: string[]; // keys filled
  failed: { key: string; label: string; error: string }[];
  screenshot: Buffer;
}

export type SubmitOutcome =
  | { status: "submitted"; evidence: string }
  | { status: "blocked"; reason: string } // CAPTCHA challenge
  | { status: "failed"; reason: string };

/** Greenhouse's embed form loads directly; hosted boards often redirect to company sites that block browsers. */
export function fillUrl(t: AtsTarget): string {
  switch (t.type) {
    case "greenhouse":
      return `https://job-boards.greenhouse.io/embed/job_app?for=${encodeURIComponent(t.board)}&token=${t.postingId}`;
    case "lever":
      return `https://jobs.lever.co/${t.board}/${t.postingId}/apply`;
    case "ashby":
      return `https://jobs.ashbyhq.com/${t.board}/${t.postingId}/application`;
  }
}

const css = (s: string) => s.replace(/(["\\])/g, "\\$1");

/** Number fields only take digits: "7.6/10" → "7.6", "about 3 years" → "3". */
export function numberOnly(value: FilledAnswer["value"]): string {
  const n = String(value ?? "").match(/-?\d+(?:\.\d+)?/)?.[0];
  if (n === undefined) throw new Error(`not a number: "${String(value)}"`);
  return n;
}

async function pickFromCombobox(page: Page, input: Locator, text: string, name: string | RegExp = text) {
  await input.click();
  await input.fill(text.slice(0, 40));
  // Exact label first: typing "India" also lists "British Indian Ocean Territory".
  const exact = page.getByRole("option", { name, exact: true });
  const option = (await exact.count()) ? exact.first() : page.getByRole("option", { name }).first();
  await option.waitFor({ timeout: 8_000 });
  await option.click();
}

async function pickFirstSuggestion(page: Page, input: Locator, text: string) {
  await input.click();
  await input.pressSequentially(text, { delay: 40 });
  const option = page.getByRole("option").first();
  await option.waitFor({ timeout: 10_000 });
  await option.click();
}

// ---------- per-ATS field filling ----------

async function fillGreenhouse(page: Page, a: FilledAnswer, resumePath: string) {
  const id = a.key.replace(/\[\]$/, "");
  const value = a.value!;
  if (a.kind === "file") return page.locator(`input[type=file]#${css(id)}`).setInputFiles(resumePath);
  if (a.kind === "location") return pickFirstSuggestion(page, page.locator("#candidate-location"), String(value).split(",")[0]!);
  if (a.kind === "phone") {
    const country = page.locator("#country");
    if (await country.count()) await pickFromCombobox(page, country, "India", /^India\b(?! Ocean)/).catch(() => undefined);
    return page.locator("#phone").fill(String(value).replace(/^\+91\s*/, ""));
  }
  const input = page.locator(`#${css(id)}`);
  if (a.kind === "select" || a.kind === "boolean") return pickFromCombobox(page, input, String(value));
  if (a.kind === "multiselect") {
    // Usually a group of checkboxes: <fieldset id="question_123[]"> with one labelled box per option.
    const boxes = page.locator(`fieldset[id="${css(a.key)}"]`);
    if (await boxes.count()) {
      for (const v of [value].flat()) await boxes.getByLabel(v, { exact: true }).check();
      return;
    }
    for (const v of [value].flat()) await pickFromCombobox(page, input, v);
    return;
  }
  return input.fill(String(value));
}

async function fillLever(page: Page, a: FilledAnswer) {
  const value = a.value!;
  const field = page.locator(`[name="${css(a.key)}"]`);
  if (a.kind === "file") return; // uploaded first, see fillForm
  if (a.kind === "location") {
    try {
      return await pickFirstSuggestion(page, page.locator("#location-input"), String(value).split(",")[0]!);
    } catch (err) {
      await page.locator("#location-input").fill("");
      if (a.required) throw err;
      return; // optional: better empty than half-typed
    }
  }
  const tag = await field.first().evaluate((el) => `${el.tagName.toLowerCase()}:${(el as HTMLInputElement).type}`);
  if (tag.startsWith("select")) return void (await field.selectOption({ label: String(value) }));
  if (tag.endsWith(":radio") || tag.endsWith(":checkbox")) {
    for (const v of [value].flat()) await page.locator(`[name="${css(a.key)}"][value="${css(v)}"]`).check();
    return;
  }
  return field.fill(String(value));
}

async function fillAshby(page: Page, a: FilledAnswer, resumePath: string) {
  const value = a.value!;
  const byId = page.locator(`[id="${css(a.key)}"]`);
  if (a.kind === "file") return byId.setInputFiles(resumePath);
  // Choice fields: the whole question's container holds the option labels / Yes-No buttons
  // (not the nearest labelled ancestor: for radio groups that's just the first option).
  const entry = page.locator(`[data-field-path="${css(a.key)}"]`).first();
  const container = (await entry.count())
    ? entry
    : page.locator(`[name="${css(a.key)}"], [name$="_${css(a.key)}"], [id="${css(a.key)}"]`).first().locator("xpath=ancestor::*[.//label][1]");
  if (a.kind === "boolean") return container.getByRole("button", { name: String(value), exact: true }).click();
  if (a.kind === "select" || a.kind === "multiselect") {
    for (const v of [value].flat()) await container.getByText(v, { exact: true }).first().click();
    return;
  }
  if (a.kind === "location") return pickFirstSuggestion(page, byId, String(value).split(",")[0]!);
  return byId.fill(String(value));
}

// ---------- the whole form ----------

export async function withBrowser<T>(fn: (page: Page) => Promise<T>): Promise<T> {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 1800 }, locale: "en-IN", timezoneId: "Asia/Kolkata" });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    return await fn(page);
  } finally {
    await browser.close();
  }
}

export async function fillForm(page: Page, t: AtsTarget, answers: FilledAnswer[], resumePath: string): Promise<FillResult> {
  await page.goto(fillUrl(t), { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForLoadState("load").catch(() => undefined);
  await page.waitForTimeout(1500);

  const filled: string[] = [];
  const failed: FillResult["failed"] = [];
  const todo = answers.filter((a) => a.value !== null && !(Array.isArray(a.value) && !a.value.length));

  // Lever reads the uploaded resume and pre-fills fields from it, so upload first and fill after.
  if (t.type === "lever") {
    const resume = todo.find((a) => a.kind === "file");
    if (resume) {
      await page.locator("#resume-upload-input").setInputFiles(resumePath);
      await page.waitForTimeout(4000);
      filled.push(resume.key);
    }
  }

  // ...and clear whatever its resume parser put into fields we leave empty ("shashi, CHN" as a location).
  if (t.type === "lever") {
    for (const a of answers) {
      if (a.value !== null || !["text", "textarea", "location", "email", "phone"].includes(a.kind)) continue;
      await page.locator(`[name="${css(a.key)}"]`).fill("").catch(() => undefined);
    }
  }

  for (const answer of todo) {
    if (t.type === "lever" && answer.kind === "file") continue;
    try {
      const a = answer.kind === "number" ? { ...answer, value: numberOnly(answer.value) } : answer;
      if (t.type === "greenhouse") await fillGreenhouse(page, a, resumePath);
      else if (t.type === "lever") await fillLever(page, a);
      else await fillAshby(page, a, resumePath);
      filled.push(a.key);
    } catch (err) {
      failed.push({ key: answer.key, label: answer.label, error: (err as Error).message.split("\n")[0]!.slice(0, 200) });
    }
  }
  await page.waitForTimeout(800);
  const screenshot = await page.screenshot({ fullPage: true, type: "jpeg", quality: 60 });
  return { filled, failed, screenshot };
}

const SUCCESS = /thank you for (applying|your application)|thanks for applying|application (has been |was )?(submitted|received)|we['’]ve received your application/i;

// Any CAPTCHA provider's frame. Forms load several hidden ones up front (Lever: two hidden
// "Widget containing checkbox for hCaptcha security challenge" frames), so the puzzle is
// whichever one is visible and big enough to hold it.
const CAPTCHA_FRAME =
  "iframe[src*='hcaptcha.com'], iframe[src*='recaptcha'], iframe[src*='challenges.cloudflare.com'], iframe[title*='captcha' i], iframe[title*='challenge' i]";
export const CAPTCHA_REASON = "blocked by CAPTCHA: apply by hand";

/** A CAPTCHA puzzle is on screen. JobGiant never tries to solve one: the application goes to you. */
export async function captchaShowing(page: Page): Promise<boolean> {
  for (const frame of await page.locator(CAPTCHA_FRAME).all()) {
    if (!(await frame.isVisible().catch(() => false))) continue;
    const box = await frame.boundingBox().catch(() => null);
    if (box && box.width >= 150 && box.height >= 150) return true;
  }
  return false;
}

/** Clicks submit and reports what happened. Called only when auto-apply is on and every rule passes. */
export async function submitForm(page: Page, t: AtsTarget): Promise<SubmitOutcome> {
  // Visible buttons only: Lever puts a hidden hCaptcha submit button before the real one.
  const button =
    t.type === "lever"
      ? page.locator("#btn-submit:visible, button[type=submit]:visible").first()
      : page.getByRole("button", { name: /submit application/i }).or(page.locator("button[type=submit]:visible")).first();
  await button.click();

  for (let i = 0; i < 30; i++) {
    await page.waitForTimeout(1000);
    if (/\/thanks|confirmation|submitted/i.test(page.url())) return { status: "submitted", evidence: page.url() };
    const text = (await page.locator("body").innerText().catch(() => "")) ?? "";
    if (SUCCESS.test(text)) return { status: "submitted", evidence: text.match(SUCCESS)![0] };
    if (await captchaShowing(page)) return { status: "blocked", reason: CAPTCHA_REASON };
  }
  if (await captchaShowing(page)) return { status: "blocked", reason: CAPTCHA_REASON };
  const errors = await page
    .locator("[class*=error]:visible, [role=alert]:visible")
    .allInnerTexts()
    .catch(() => [] as string[]);
  return { status: "failed", reason: errors.filter(Boolean).join(" · ").slice(0, 300) || "no confirmation after 30 seconds" };
}
