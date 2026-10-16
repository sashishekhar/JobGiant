import { z } from "zod";
import { askClaude } from "@/llm/claude";
import type { MasterResume } from "./master";
import type { Proposal } from "./validate";

/**
 * Asks Claude to pick and rephrase bank content for one job. The answer is
 * only a proposal: validateProposal() checks every line before anything is
 * rendered. Only the experience bank is sent — no name, email or phone.
 */

export const TAILOR_PROMPT_VERSION = "tailor-v1";

const BulletSchema = z.object({ source_id: z.string(), text: z.string() });
const ProposalSchema = z.object({
  summary: z.string(),
  experience: z.array(z.object({ id: z.string(), bullets: z.array(BulletSchema) })),
  projects: z.array(z.object({ id: z.string(), bullets: z.array(BulletSchema) })),
  skills: z.array(z.object({ label: z.string(), items: z.array(z.string()) })),
  jd_keywords: z.array(z.string()),
  missing_keywords: z.array(z.string()),
}) satisfies z.ZodType<Proposal>;

function system(layout: MasterResume["layout"]): string {
  return `You tailor a one-page resume to a single job posting, answering only through the structured output.

Hard rules — breaking any of them gets the line thrown away:
- You may only SELECT and REPHRASE content from the candidate's experience bank. Every bullet you output
  must name the bank bullet it comes from (source_id) and say the same thing.
- Never add numbers, metrics, technologies, tools, employers, titles, dates, team sizes or outcomes that
  are not in that source bullet (or, for projects, in that project's stack).
- Rephrasing means: lead with the result, use the posting's vocabulary for things the candidate really
  did, tighten wording. Keep each bullet under 200 characters.

What to return:
- projects: at most ${layout.max_projects}, the most relevant to this job, most relevant first; at most
  ${layout.max_project_bullets} bullets each, best first.
- experience: every role in the bank, with its 2-4 most relevant bullets.
- skills: the bank's skill groups (same labels), most relevant first; you may drop items or whole groups
  that don't matter for this job, never add any.
- summary: 2-3 sentences, only facts present in the bank.
- jd_keywords: the 10-15 skills/technologies the posting cares about most.
- missing_keywords: those the bank doesn't support (do NOT add them anywhere else).`;
}

/** The bank as Claude sees it: ids and text, no contact details. */
function bankForPrompt(master: MasterResume) {
  return {
    summaries: master.summaries.map((s) => s.text),
    experience: master.experience.map((e) => ({
      id: e.id,
      role: `${e.position}, ${e.company} (${e.start} – ${e.end})`,
      bullets: e.bullets.map((b) => ({ id: b.id, text: b.text })),
    })),
    projects: master.projects
      .filter((p) => !p.draft)
      .map((p) => ({ id: p.id, name: p.name, tagline: p.tagline, stack: p.stack, bullets: p.bullets.map((b) => ({ id: b.id, text: b.text })) })),
    skills: master.skills.map((g) => ({ label: g.label, items: g.items })),
    accomplishments: master.accomplishments.map((a) => a.text),
  };
}

export interface TailorJob {
  title: string;
  company: string;
  description: string;
}

export async function proposeTailoring(
  master: MasterResume,
  job: TailorJob,
  opts: { model: "sonnet" | "opus" | "haiku"; effort: "low" | "medium" | "high" },
): Promise<Proposal> {
  return askClaude({
    task: "resume.tailor",
    promptVersion: TAILOR_PROMPT_VERSION,
    system: system(master.layout),
    input: [
      `# Job posting\nTitle: ${job.title}\nCompany: ${job.company}\n\n${job.description.slice(0, 7000)}`,
      `# Experience bank (JSON)\n${JSON.stringify(bankForPrompt(master), null, 1)}`,
    ].join("\n\n"),
    schema: ProposalSchema,
    model: opts.model,
    effort: opts.effort,
    timeoutMs: 8 * 60_000,
  });
}
