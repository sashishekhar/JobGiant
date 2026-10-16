import * as cheerio from "cheerio";
import { getJson, getText } from "@/sources/http";
import { formUrl } from "./targets";
import type { AtsTarget, FieldKind, FormQuestion } from "./types";

/**
 * Reads an application form's questions without a browser:
 *  - Greenhouse: the official job board API (?questions=true)
 *  - Lever: the server-rendered apply page (custom questions are JSON in it)
 *  - Ashby: the public endpoint its own job pages use to draw the form
 */

export interface FormSpec {
  questions: FormQuestion[];
  /** Parts we can't fill reliably yet; the application goes to your manual queue. */
  manualReasons: string[];
}

// ---------- Greenhouse ----------

interface GhField {
  name: string;
  type: string;
  values?: { label: string; value: number | string }[];
}
interface GhQuestion {
  label: string;
  required: boolean;
  fields: GhField[];
}
export interface GhForm {
  questions?: GhQuestion[];
  location_questions?: GhQuestion[];
  education?: string | null;
  demographic_questions?: unknown;
}

const GH_KIND: Record<string, FieldKind> = {
  input_text: "text",
  textarea: "textarea",
  input_file: "file",
  multi_value_single_select: "select",
  multi_value_multi_select: "multiselect",
};

export function parseGreenhouse(form: GhForm): FormSpec {
  const questions: FormQuestion[] = [];
  for (const q of form.questions ?? []) {
    // "Resume/CV" offers a file field and a paste-text field; the file is enough.
    const fields = q.fields.some((f) => f.type === "input_file") ? q.fields.filter((f) => f.type === "input_file") : q.fields;
    for (const f of fields) {
      const kind = GH_KIND[f.type];
      if (!kind) continue;
      questions.push({
        key: f.name,
        label: q.label.trim(),
        required: q.required,
        kind: f.name === "email" ? "email" : f.name === "phone" ? "phone" : kind,
        ...(f.values?.length ? { options: f.values.map((v) => v.label) } : {}),
      });
    }
  }
  for (const q of form.location_questions ?? []) {
    const f = q.fields.find((x) => x.type === "input_text");
    if (f) questions.push({ key: f.name, label: q.label, required: q.required, kind: "location" });
  }
  const manualReasons: string[] = [];
  if (form.education === "education_required") manualReasons.push("education section (school/degree pickers)");
  return { questions, manualReasons };
}

// ---------- Lever ----------

interface LeverCardField {
  type: string; // text | textarea | dropdown | multiple-choice | multiple-select
  text: string;
  required: boolean;
  options?: { text: string }[];
}

const LEVER_KIND: Record<string, FieldKind> = {
  text: "text",
  textarea: "textarea",
  dropdown: "select",
  "multiple-choice": "select",
  "multiple-select": "multiselect",
};

export function parseLever(html: string): FormSpec {
  const $ = cheerio.load(html);
  const questions: FormQuestion[] = [];

  // Standard fields (name, email, phone, resume, current company, links, ...)
  $("li.application-question").each((_, li) => {
    const row = $(li);
    if (row.hasClass("custom-question")) return; // handled from the card JSON below
    const input = row.find("input:not([type=hidden]), textarea, select").first();
    const name = input.attr("name");
    if (!name) return;
    const label = row.find(".application-label").first().text().replace(/[✱*]/g, "").replace(/\s+/g, " ").trim();
    const type = input.attr("type") ?? input.prop("tagName")?.toLowerCase();
    const kind: FieldKind =
      type === "file" ? "file" : type === "email" ? "email" : name === "phone" ? "phone" : type === "textarea" ? "textarea" : type === "select" ? "select" : name === "location" ? "location" : "text";
    const required = row.find(".required").length > 0 || input.attr("required") !== undefined || /✱/.test(row.find(".application-label").text());
    const options = kind === "select" ? input.find("option").map((_, o) => $(o).text().trim()).get().filter((t) => t && !/^select/i.test(t)) : undefined;
    questions.push({ key: name, label: label || name, required, kind, ...(options?.length ? { options } : {}) });
  });

  // Custom questions: each card carries its own definition as JSON.
  $("input[name$='[baseTemplate]']").each((_, el) => {
    const name = $(el).attr("name")!;
    const cardId = name.slice(0, -"[baseTemplate]".length);
    let card: { fields?: LeverCardField[] };
    try {
      card = JSON.parse($(el).attr("value") ?? "{}");
    } catch {
      return;
    }
    (card.fields ?? []).forEach((f, i) => {
      questions.push({
        key: `${cardId}[field${i}]`,
        label: f.text.trim(),
        required: f.required,
        kind: LEVER_KIND[f.type] ?? "text",
        ...(f.options?.length ? { options: f.options.map((o) => o.text) } : {}),
      });
    });
  });

  // EEO selects (gender, race, veteran ...) are optional on Lever; leave them to the defaults.
  return { questions, manualReasons: [] };
}

// ---------- Ashby ----------

interface AshbyField {
  path: string;
  title: string;
  type: string; // String | Email | Phone | File | Boolean | ValueSelect | MultiValueSelect | LongText | Number | Location | Date ...
  selectableValues?: { label: string; value: string }[];
}
export interface AshbyForm {
  data?: { jobPosting?: { applicationForm?: { sections: { fieldEntries: { field: AshbyField; isRequired: boolean }[] }[] } } };
}

const ASHBY_KIND: Record<string, FieldKind> = {
  String: "text",
  Email: "email",
  Phone: "phone",
  File: "file",
  Boolean: "boolean",
  ValueSelect: "select",
  MultiValueSelect: "multiselect",
  LongText: "textarea",
  Number: "number",
  Location: "location",
};

export function parseAshby(form: AshbyForm): FormSpec {
  const questions: FormQuestion[] = [];
  const manualReasons: string[] = [];
  for (const section of form.data?.jobPosting?.applicationForm?.sections ?? []) {
    for (const entry of section.fieldEntries) {
      const f = entry.field;
      if (!f?.path) continue;
      const kind = ASHBY_KIND[f.type];
      if (!kind) {
        if (entry.isRequired) manualReasons.push(`"${f.title}" (${f.type} field)`);
        continue;
      }
      questions.push({
        key: f.path,
        label: f.title.trim(),
        required: entry.isRequired,
        kind,
        ...(kind === "boolean" ? { options: ["Yes", "No"] } : f.selectableValues?.length ? { options: f.selectableValues.map((v) => v.label) } : {}),
      });
    }
  }
  return { questions, manualReasons };
}

const ASHBY_QUERY = `query ApiJobPosting($organizationHostedJobsPageName: String!, $jobPostingId: String!) {
  jobPosting(organizationHostedJobsPageName: $organizationHostedJobsPageName, jobPostingId: $jobPostingId) {
    id applicationForm { sections { fieldEntries { ... on FormFieldEntry { id field isRequired } } } }
  }
}`;

// ---------- fetch ----------

export async function readForm(t: AtsTarget): Promise<FormSpec> {
  switch (t.type) {
    case "greenhouse":
      return parseGreenhouse(await getJson(`https://boards-api.greenhouse.io/v1/boards/${t.board}/jobs/${t.postingId}?questions=true`));
    case "lever":
      return parseLever(await getText(formUrl(t)));
    case "ashby": {
      const res = await fetch("https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiJobPosting", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operationName: "ApiJobPosting",
          variables: { organizationHostedJobsPageName: t.board, jobPostingId: t.postingId },
          query: ASHBY_QUERY,
        }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) throw new Error(`Ashby form ${res.status}`);
      return parseAshby((await res.json()) as AshbyForm);
    }
  }
}
