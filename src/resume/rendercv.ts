import type { Profile } from "@/lib/config";
import type { MasterResume } from "./master";

/**
 * Builds the YAML document RenderCV expects (https://docs.rendercv.com).
 * Contact details come from profile.yaml, content from master.yaml.
 * Section order and look follow your original "engineeringresumes" resume.
 */

export interface RenderOptions {
  summaryId?: string;
  /**
   * 0 = everything the layout allows. Each level trims a little more (never
   * rewording, only dropping the least valuable lines) until it fits one page.
   * Skill groups are dropped from the END of the list: in a tailored resume
   * they're ordered by relevance to the job, so the least relevant go first.
   *   1 no "Stack:" lines (Skills lists them)     2 drop the last skill group
   *   3 Education: degree only                   4 projects after the first get 2 bullets
   *   5 experience keeps 3 bullets               6 slightly smaller font
   *   7 drop another skill group                 8 every project gets 2 bullets
   * (Project bullets are the strongest evidence, so they're cut only after the extras.)
   */
  compact?: number;
}

export const MAX_COMPACT_LEVEL = 8;

function usernameFrom(url: string | null | undefined, pattern: RegExp): string | undefined {
  return url?.match(pattern)?.[1];
}

function projectLinks(p: MasterResume["projects"][number]): string | undefined {
  const parts = [p.live && `[Live](${p.live})`, p.repo && `[GitHub](${p.repo})`].filter(Boolean);
  return parts.length ? parts.join(" | ") : undefined;
}

export function toRenderCv(profile: Profile, master: MasterResume, opts: RenderOptions = {}) {
  const summary = master.summaries.find((s) => s.id === opts.summaryId) ?? master.summaries[0]!;
  const level = opts.compact ?? 0;
  const projectBullets = (index: number) =>
    level >= 8 || (level >= 4 && index > 0) ? Math.min(2, master.layout.max_project_bullets) : master.layout.max_project_bullets;
  const stackLines = level < 1; // the first thing to go: Skills already lists the technologies
  const skillGroupsToDrop = (level >= 2 ? 1 : 0) + (level >= 7 ? 1 : 0);
  const skills = master.skills.slice(0, Math.max(1, master.skills.length - skillGroupsToDrop));
  const education = level >= 3 ? master.education.slice(0, 1) : master.education;

  const social = [
    { network: "LinkedIn", username: usernameFrom(profile.links.linkedin, /linkedin\.com\/in\/([^/?#]+)/i) },
    { network: "GitHub", username: usernameFrom(profile.links.github, /github\.com\/([^/?#]+)/i) },
    { network: "Leetcode", username: usernameFrom(profile.links.leetcode, /leetcode\.com\/(?:u\/)?([^/?#]+)/i) },
  ].filter((s) => s.username);

  return {
    cv: {
      name: profile.name,
      location: profile.resume_location ?? profile.location,
      email: profile.email,
      phone: profile.phone,
      ...(profile.links.portfolio ? { website: profile.links.portfolio } : {}),
      social_networks: social,
      sections: {
        About: [summary.text],
        Experience: master.experience.map((e) => ({
          company: e.company,
          position: e.position,
          location: e.location,
          start_date: e.start,
          end_date: e.end,
          highlights: e.bullets.slice(0, level >= 5 ? 3 : undefined).map((b) => b.text),
        })),
        // Bank order is priority order; the layout caps how many make it onto the page.
        Projects: master.projects
          .filter((p) => !p.draft)
          .slice(0, master.layout.max_projects)
          .map((p, i) => ({
            name: p.tagline ? `${p.name} | ${p.tagline}` : p.name,
            ...(projectLinks(p) ? { date: projectLinks(p) } : {}),
            highlights: [
              ...p.bullets.slice(0, projectBullets(i)).map((b) => b.text),
              ...(stackLines && p.stack.length ? [`Stack: ${p.stack.join(", ")}`] : []),
            ],
          })),
        Skills: skills.map((g) => ({
          label: g.label,
          details: g.items.join(", ") + (g.note ? ` (${g.note})` : ""),
        })),
        ...(master.accomplishments.length
          ? { Accomplishments: master.accomplishments.map((a) => ({ bullet: a.text })) }
          : {}),
        Education: education.map((e) => ({
          institution: e.institution,
          // score on the same line as the degree saves a line per entry
          area: e.score ? `${e.area} | ${e.score}` : e.area,
          ...(e.degree ? { degree: e.degree } : {}),
          date: e.dates,
        })),
      },
    },
    design: level >= 6 ? { ...DESIGN, typography: { font_size: { body: "9.5pt" } } } : DESIGN,
    locale: { language: "english" },
    settings: { pdf_title: `${profile.name} - Resume` },
  };
}

// engineeringresumes theme, tightened so a fresher resume fits on one page.
// All options: https://docs.rendercv.com (or `rendercv new` → design section).
const DESIGN = {
  theme: "engineeringresumes",
  page: {
    top_margin: "0.5in",
    bottom_margin: "0.5in",
    left_margin: "0.6in",
    right_margin: "0.6in",
    show_top_note: false,
  },
  header: {
    space_below_name: "0.35cm",
    space_below_connections: "0.35cm",
    connections: {
      phone_number_format: "international",
      show_icons: true,
      display_urls_instead_of_usernames: false,
    },
  },
  section_titles: { space_above: "0.3cm", space_below: "0.2cm" },
  sections: { space_between_regular_entries: "0.22cm" },
  entries: { highlights: { space_above: "0.05cm", space_between_items: "0.03cm" } },
};
