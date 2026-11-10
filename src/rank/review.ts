import { z } from "zod";
import type { Profile } from "@/lib/config";
import { askClaude, ClaudeQuotaError } from "@/llm/claude";
import type { MasterResume } from "@/resume/master";

/**
 * The Claude review: for the top-ranked jobs, judge fit and fill in what rules
 * can't (India eligibility of a plain "Remote", salary when none is listed,
 * enrollment requirements, real experience asked). Batched to save quota.
 * Only skills and background are sent — never your name, email or phone.
 */

export const REVIEW_PROMPT_VERSION = "review-v1";

export const ReviewSchema = z.object({
  id: z.string(),
  fit: z.number().min(1).max(10),
  india_eligible: z.enum(["yes", "no", "unclear"]),
  workplace: z.enum(["remote", "hybrid", "onsite", "unclear"]),
  years_required: z.number().nullable(),
  requires_current_enrollment: z.boolean(),
  base_salary_inr_lpa_estimate: z.number().nullable(),
  stipend_inr_month_estimate: z.number().nullable(),
  estimate_confidence: z.enum(["low", "medium", "high"]),
  missing_must_haves: z.array(z.string()),
  red_flags: z.array(z.string()),
  why_you: z.string(),
  verdict: z.enum(["apply", "maybe", "skip"]),
});
export type Review = z.infer<typeof ReviewSchema>;

const BatchSchema = z.object({ reviews: z.array(ReviewSchema) });

export interface ReviewJob {
  id: string;
  title: string;
  company: string;
  location: string;
  engagement: string; // full-time | internship | contract
  salary: string; // what the posting says, or "not listed"
  description: string;
}

const SYSTEM = `You screen job postings for one candidate and answer only through the structured output.
Be strict and factual: judge from the posting, never invent details. Fit is 1-10, where 7+ means the candidate
has a realistic chance and should apply. Penalize hard requirements the candidate lacks (years of experience,
specific degrees, core technologies). For "india_eligible": "yes" if someone living in India can take the job
(based in India, or remote and open to India), "no" if it is limited to other countries, "unclear" if the
posting doesn't say. Salary estimates: annual BASE in INR lakhs for full-time roles (null for internships),
monthly stipend in INR for internships (null otherwise); give your honest confidence. "why_you": at most two
sentences, concrete, tied to the candidate's actual projects. Keep red_flags short (e.g. "US citizens only",
"5+ years required", "unpaid"). If the pay in the posting looks wrong (a typo, contradicted by the description, or
far above what the role really pays), add the red flag "implausible pay".`;

const PAY_DOUBT = /\b(implausib\w*|nonsensical|unrealistic|unreliable|contradict\w*|typo|suspicious|inconsistent|too good to be true)\b/i;
const PAY_WORD = /\b(pay|salary|stipend|compensation|ctc|lpa)\b|₹|\$/i;

/** The review's red flag saying the listed pay can't be trusted, if any (e.g. "Salary range implausible"). */
export function payDoubt(r: Pick<Review, "red_flags">): string | undefined {
  return r.red_flags.find((f) => PAY_DOUBT.test(f) && PAY_WORD.test(f));
}

export function candidateSummary(profile: Profile, master: MasterResume): string {
  const projects = master.projects
    .filter((p) => !p.draft)
    .map((p) => `- ${p.name}${p.tagline ? ` (${p.tagline})` : ""}: ${p.bullets.map((b) => b.text).join(" ")} Stack: ${p.stack.join(", ")}`)
    .join("\n");
  const experience = master.experience
    .map((e) => `- ${e.position}, ${e.company} (${e.start} – ${e.end}): ${e.bullets.map((b) => b.text).join(" ")}`)
    .join("\n");
  return [
    `Education: ${profile.education.degree} in ${profile.education.branch}, graduated ${profile.education.graduation ?? "recently"} (not currently enrolled).`,
    `Professional experience: ${profile.answers.years_of_experience} years full-time (fresher).`,
    `Freelance / indie work:\n${experience}`,
    `Projects:\n${projects}`,
    `Skills: ${master.skills.map((g) => `${g.label}: ${g.items.join(", ")}`).join("; ")}`,
    `Looking for: SDE-1 / new-grad / early-stage full-stack or frontend/backend roles, or engineering internships.`,
    `Lives in India; prefers remote, open to relocating anywhere in India; needs visa sponsorship to work abroad.`,
  ].join("\n");
}

function formatJobs(jobs: ReviewJob[]): string {
  return jobs
    .map(
      (j) =>
        `### Job ${j.id}\nTitle: ${j.title}\nCompany: ${j.company}\nLocation: ${j.location}\nType: ${j.engagement}\nSalary in posting: ${j.salary}\n\n${j.description.slice(0, 3500)}`,
    )
    .join("\n\n---\n\n");
}

/**
 * Reviews jobs in batches. Stops early (returning what it has) when the Claude
 * plan's usage limit is hit; the rest are reviewed on a later night.
 */
export async function reviewJobs(
  jobs: ReviewJob[],
  candidate: string,
  opts: { batchSize: number; model: "sonnet" | "opus" | "haiku" },
): Promise<{ reviews: Map<string, Review>; stoppedByQuota: boolean }> {
  const reviews = new Map<string, Review>();
  for (let i = 0; i < jobs.length; i += opts.batchSize) {
    const batch = jobs.slice(i, i + opts.batchSize);
    try {
      const out = await askClaude({
        task: "rank.review",
        promptVersion: REVIEW_PROMPT_VERSION,
        system: SYSTEM,
        input: `# Candidate\n${candidate}\n\n# Jobs to review (return one review per job, same ids)\n\n${formatJobs(batch)}`,
        schema: BatchSchema,
        model: opts.model,
        effort: "low",
        cache: false, // results are stored on each job instead (Job.review + reviewedHash)
      });
      for (const r of out.reviews) if (batch.some((j) => j.id === r.id)) reviews.set(r.id, r);
    } catch (err) {
      if (err instanceof ClaudeQuotaError) return { reviews, stoppedByQuota: true };
      console.warn(`review batch failed: ${(err as Error).message.slice(0, 200)}`);
    }
  }
  return { reviews, stoppedByQuota: false };
}
