import { z } from "zod";

/**
 * The master resume — your "experience bank" (saved in the database as the
 * "resume" setting; config/resume/master.yaml is the local editable copy).
 *
 * It holds everything true about you that could go on a resume (more than fits
 * on one page). The tailoring step (Phase 3) picks and rephrases from here per
 * job; it can never add facts or skills that aren't in this file.
 */

const BulletSchema = z.object({
  id: z.string(),
  text: z.string().min(1),
  skills: z.array(z.string()).default([]), // must be names from `skills` below
});

const SkillGroupSchema = z.object({
  label: z.string(),
  items: z.array(z.string()).min(1),
  note: z.string().optional(), // rendered in brackets after the items
});

const ExperienceSchema = z.object({
  id: z.string(),
  company: z.string(),
  position: z.string(),
  location: z.string().optional(),
  start: z.string(), // "2024-01"
  end: z.string(), // "2025-06" | "present"
  bullets: z.array(BulletSchema).min(1),
});

const ProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  tagline: z.string().optional(),
  live: z.url().nullish(),
  repo: z.url().nullish(),
  stack: z.array(z.string()).default([]),
  bullets: z.array(BulletSchema).default([]),
  // draft: true = details not filled in yet; never rendered or used for tailoring
  draft: z.boolean().default(false),
});

const EducationSchema = z.object({
  institution: z.string(),
  area: z.string(),
  degree: z.string().optional(),
  dates: z.string(), // free text: "2022 – 2026", "March 2022"
  score: z.string().optional(), // "CGPA: 7.6"
});

// Limits every generated resume must respect (base and tailored).
const LayoutSchema = z.object({
  max_projects: z.number().int().min(1).max(6).default(3),
  max_project_bullets: z.number().int().min(1).max(8).default(3), // base resume; tailoring picks its own
});

export const MasterResumeSchema = z.object({
  layout: LayoutSchema.default({ max_projects: 3, max_project_bullets: 3 }),
  summaries: z.array(z.object({ id: z.string(), text: z.string() })).min(1),
  skills: z.array(SkillGroupSchema).min(1),
  experience: z.array(ExperienceSchema).default([]),
  projects: z.array(ProjectSchema).default([]),
  accomplishments: z.array(BulletSchema).default([]),
  education: z.array(EducationSchema).min(1),
});

export type MasterResume = z.infer<typeof MasterResumeSchema>;

/** The only skills allowed to appear on any generated resume. */
export function verifiedSkills(master: MasterResume): Set<string> {
  return new Set(master.skills.flatMap((g) => g.items));
}

/** Skill names used in projects/bullets that aren't in the verified list — usually a typo or a missing skill. */
export function unverifiedSkillRefs(master: MasterResume): string[] {
  const verified = verifiedSkills(master);
  const refs = [
    ...master.projects.flatMap((p) => p.stack),
    ...master.experience.flatMap((e) => e.bullets.flatMap((b) => b.skills)),
    ...master.projects.flatMap((p) => p.bullets.flatMap((b) => b.skills)),
  ];
  return [...new Set(refs.filter((s) => !verified.has(s)))];
}
