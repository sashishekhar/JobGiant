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
   * rewording, only dropping the least valuable lines) until the resume fits
   * on one page:
   *   1 projects after the first get 2 bullets   2 drop the Coursework skills line
   *   3 drop Problem Solving (repeats the DSA accomplishment)   4 Education: degree only
   *   5 slightly smaller font   6 every project 2 bullets, experience 3 bullets
   */
  compact?: number;
}

export const MAX_COMPACT_LEVEL = 6;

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
    level >= 6 || (level >= 1 && index > 0) ? Math.min(2, master.layout.max_project_bullets) : master.layout.max_project_bullets;
  const skills = master.skills.filter(
    (g) => !(level >= 2 && /coursework/i.test(g.label)) && !(level >= 3 && /problem solving/i.test(g.label)),
  );
  const education = level >= 4 ? master.education.slice(0, 1) : master.education;

  const social = [
    { network: "LinkedIn", username: usernameFrom(profile.links.linkedin, /linkedin\.com\/in\/([^/?#]+)/i) },
    { network: "GitHub", username: usernameFrom(profile.links.github, /github\.com\/([^/?#]+)/i) },
    { network: "Leetcode", username: usernameFrom(profile.links.leetcode, /leetcode\.com\/(?:u\/)?([^/?#]+)/i) },
  ].filter((s) => s.username);

  return {
    cv: {
      name: profile.name,
      location: profile.location,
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
          highlights: e.bullets.slice(0, level >= 6 ? 3 : undefined).map((b) => b.text),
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
              ...(p.stack.length ? [`Stack: ${p.stack.join(", ")}`] : []),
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
    design: level >= 5 ? { ...DESIGN, typography: { font_size: { body: "9.5pt" } } } : DESIGN,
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
