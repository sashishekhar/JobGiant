import { z } from "zod";
import { askClaude } from "@/llm/claude";
import type { FilledAnswer } from "./types";

/**
 * Claude drafts answers for required questions nothing else could fill
 * (essays, company-specific questions). Every draft needs your approval before
 * it can be submitted. Only skills/background are sent, no contact details.
 */

export const DRAFT_PROMPT_VERSION = "apply-draft-v1";

const DraftSchema = z.object({
  answers: z.array(z.object({ key: z.string(), answer: z.union([z.string(), z.array(z.string())]) })),
});

const SYSTEM = `You draft answers to job-application form questions for one candidate, answering only through the
structured output. Use only facts from the candidate profile; never invent experience, employers, dates, numbers
or skills. Essay answers: 80-150 words, first person, specific to this company and role, plain text, no headings.
Short questions: answer briefly. For questions with options, answer with one option label exactly as written
(several for multi-select). If an answer depends on something you don't know (a date, a personal preference),
write your best suggestion and put the uncertain part in [square brackets] so the candidate can fix it.`;

export async function draftAnswers(
  questions: FilledAnswer[],
  ctx: { candidate: string; title: string; company: string; description: string; options: Map<string, string[]> },
): Promise<Map<string, string | string[]>> {
  if (!questions.length) return new Map();
  const out = await askClaude({
    task: "apply.draft",
    promptVersion: DRAFT_PROMPT_VERSION,
    system: SYSTEM,
    input: [
      `# Candidate\n${ctx.candidate}`,
      `# Job\n${ctx.title} at ${ctx.company}\n\n${ctx.description.slice(0, 3500)}`,
      `# Questions to answer (JSON)\n${JSON.stringify(
        questions.map((q) => ({ key: q.key, question: q.label, type: q.kind, options: ctx.options.get(q.key) })),
        null,
        1,
      )}`,
    ].join("\n\n"),
    schema: DraftSchema,
    model: "sonnet",
    effort: "medium",
  });

  const drafts = new Map<string, string | string[]>();
  for (const a of out.answers) {
    const opts = ctx.options.get(a.key);
    // Choice answers must be real options; anything else is dropped and stays for you to answer.
    if (opts) {
      const picked = [a.answer].flat().filter((v) => opts.includes(v));
      if (!picked.length) continue;
      drafts.set(a.key, Array.isArray(a.answer) ? picked : picked[0]!);
    } else drafts.set(a.key, a.answer);
  }
  return drafts;
}
