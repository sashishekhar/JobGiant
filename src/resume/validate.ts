import { techIn } from "@/rank/skills";
import type { MasterResume } from "./master";

/**
 * Checks a tailoring proposal against the experience bank, line by line.
 * The rule: tailoring may select and rephrase, never add. A rephrased line
 * that brings in a number or a technology its source didn't have is reverted
 * to the original wording. Whatever survives is assembled into a resume with
 * the same shape as the master, so the normal renderer can draw it.
 */

export interface ProposedBullet {
  source_id: string;
  text: string;
}

export interface Proposal {
  summary: string;
  experience: { id: string; bullets: ProposedBullet[] }[];
  projects: { id: string; bullets: ProposedBullet[] }[];
  skills: { label: string; items: string[] }[];
  jd_keywords: string[];
  missing_keywords: string[];
}

export interface BulletDiff {
  sourceId: string;
  original: string;
  tailored: string; // what's on the resume
  reverted?: string; // why the proposal was replaced by the original
}

export interface TailorDiff {
  summary: { original: string; tailored: string; reverted?: string };
  experience: { id: string; title: string; bullets: BulletDiff[] }[];
  projects: { id: string; name: string; bullets: BulletDiff[] }[];
  skills: { label: string; items: string[] }[];
  droppedSkills: string[]; // proposed but not in your verified skills
  jdKeywords: string[];
  missingKeywords: string[];
}

const MAX_BULLET_CHARS = 300;
const MAX_SUMMARY_CHARS = 500;
const MAX_EXPERIENCE_BULLETS = 4;

/** Digits only: "130+" → "130", "15s" → "15", "1,200" → "1200". */
export function numbersIn(text: string): Set<string> {
  return new Set([...text.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => m[0].replace(/,/g, "")));
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Your verified skill names that appear in a text ("Clerk", "Upstash Redis", ...). */
function skillNamesIn(text: string, skillNames: string[]): Set<string> {
  return new Set(skillNames.filter((n) => new RegExp(`(^|[^a-z0-9])${escape(n.toLowerCase())}([^a-z0-9]|$)`).test(text.toLowerCase())));
}

/**
 * Why a rephrased line can't be used, or null if it's fine. `allowed` is the
 * text the claims may come from: the source bullet plus its project's stack/tags.
 */
export function checkRephrase(tailored: string, allowed: string, skillNames: string[], maxChars = MAX_BULLET_CHARS): string | null {
  if (!tailored.trim()) return "empty";
  if (tailored.length > maxChars) return "too long";
  const allowedNums = numbersIn(allowed);
  const newNum = [...numbersIn(tailored)].find((n) => !allowedNums.has(n));
  if (newNum) return `adds the number "${newNum}"`;
  const allowedTech = techIn(allowed);
  const newTech = [...techIn(tailored)].find((t) => !allowedTech.has(t));
  if (newTech) return `adds the technology "${newTech}"`;
  const allowedSkills = skillNamesIn(allowed, skillNames);
  const newSkill = [...skillNamesIn(tailored, skillNames)].find((s) => !allowedSkills.has(s));
  if (newSkill) return `adds "${newSkill}"`;
  return null;
}

function pickBullets(
  proposed: ProposedBullet[],
  source: { id: string; text: string; skills: string[] }[],
  context: string, // stack / tags the bullets may also mention
  limit: number,
  skillNames: string[],
): BulletDiff[] {
  const out: BulletDiff[] = [];
  const used = new Set<string>();
  for (const p of proposed) {
    const src = source.find((b) => b.id === p.source_id);
    if (!src || used.has(src.id)) continue; // unknown or repeated id: ignore
    used.add(src.id);
    const reason = checkRephrase(p.text, `${src.text}\n${src.skills.join(", ")}\n${context}`, skillNames);
    out.push({ sourceId: src.id, original: src.text, tailored: reason ? src.text : p.text.trim(), ...(reason ? { reverted: reason } : {}) });
    if (out.length >= limit) break;
  }
  // Nothing usable proposed: fall back to the bank's own first bullets.
  return out.length ? out : source.slice(0, limit).map((b) => ({ sourceId: b.id, original: b.text, tailored: b.text, reverted: "no valid proposal" }));
}

export interface Validated {
  resume: MasterResume; // same shape as the master, ready for toRenderCv
  diff: TailorDiff;
}

export function validateProposal(master: MasterResume, proposal: Proposal): Validated {
  const skillNames = master.skills.flatMap((g) => g.items);
  const bankText = JSON.stringify(master);
  const defaultSummary = master.summaries[0]!.text;

  // Summary: anything it claims must already be somewhere in the bank.
  const summaryReason = checkRephrase(proposal.summary, bankText, skillNames, MAX_SUMMARY_CHARS);
  const summary = summaryReason ? defaultSummary : proposal.summary.trim();

  // Projects: known, not drafts, at most max_projects, in the proposed order.
  const seen = new Set<string>();
  const projects = proposal.projects
    .map((p) => ({ p, src: master.projects.find((x) => x.id === p.id && !x.draft) }))
    .filter(({ src }) => src && !seen.has(src.id) && seen.add(src.id))
    .slice(0, master.layout.max_projects)
    .map(({ p, src }) => ({
      src: src!,
      bullets: pickBullets(p.bullets, src!.bullets, src!.stack.join(", "), master.layout.max_project_bullets, skillNames),
    }));
  const chosenProjects = projects.length
    ? projects
    : master.projects
        .filter((p) => !p.draft)
        .slice(0, master.layout.max_projects)
        .map((src) => ({ src, bullets: pickBullets([], src.bullets, "", master.layout.max_project_bullets, skillNames) }));

  // Experience: every role stays (dropping jobs would leave unexplained gaps); bullets tailored.
  const experience = master.experience.map((src) => {
    const p = proposal.experience.find((e) => e.id === src.id);
    return { src, bullets: pickBullets(p?.bullets ?? [], src.bullets, `${src.company} ${src.position}`, MAX_EXPERIENCE_BULLETS, skillNames) };
  });

  // Skills: only groups and items that exist in the bank, in the proposed order.
  const droppedSkills: string[] = [];
  const skills = proposal.skills
    .map((g) => {
      const bankGroup = master.skills.find((b) => b.label.toLowerCase() === g.label.toLowerCase());
      if (!bankGroup) {
        droppedSkills.push(...g.items);
        return null;
      }
      const items = g.items
        .map((i) => {
          const match = bankGroup.items.find((b) => b.toLowerCase() === i.toLowerCase());
          if (!match) droppedSkills.push(i);
          return match;
        })
        .filter((i): i is string => Boolean(i));
      return items.length ? { label: bankGroup.label, items: [...new Set(items)], note: bankGroup.note } : null;
    })
    .filter((g): g is NonNullable<typeof g> => g !== null);

  const resume: MasterResume = {
    ...master,
    summaries: [{ id: "tailored", text: summary }],
    experience: experience.map(({ src, bullets }) => ({
      ...src,
      bullets: bullets.map((b) => ({ id: b.sourceId, text: b.tailored, skills: [] })),
    })),
    projects: chosenProjects.map(({ src, bullets }) => ({
      ...src,
      draft: false,
      bullets: bullets.map((b) => ({ id: b.sourceId, text: b.tailored, skills: [] })),
    })),
    skills: skills.length ? skills : master.skills,
  };

  return {
    resume,
    diff: {
      summary: { original: defaultSummary, tailored: summary, ...(summaryReason ? { reverted: summaryReason } : {}) },
      experience: experience.map(({ src, bullets }) => ({ id: src.id, title: `${src.position}, ${src.company}`, bullets })),
      projects: chosenProjects.map(({ src, bullets }) => ({ id: src.id, name: src.name, bullets })),
      skills: resume.skills.map((g) => ({ label: g.label, items: g.items })),
      droppedSkills: [...new Set(droppedSkills)],
      jdKeywords: proposal.jd_keywords,
      missingKeywords: proposal.missing_keywords,
    },
  };
}

/** Share of the job's technologies that the resume text mentions (0..1). */
export function keywordCoverage(resumeText: string, jdText: string): number {
  const wanted = techIn(jdText);
  if (!wanted.size) return 1;
  const have = techIn(resumeText);
  return [...wanted].filter((t) => have.has(t)).length / wanted.size;
}
