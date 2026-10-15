import type { Profile } from "@/lib/config";
import type { MasterResume } from "./master";

/**
 * Builds the YAML document RenderCV expects (https://docs.rendercv.com).
 * Contact details come from profile.yaml, content from master.yaml.
 * Section order and look follow your original "engineeringresumes" resume.
 */

export interface RenderOptions {
  summaryId?: string;
}

function usernameFrom(url: string | null | undefined, pattern: RegExp): string | undefined {
  return url?.match(pattern)?.[1];
}

function projectLinks(p: MasterResume["projects"][number]): string | undefined {
  const parts = [p.live && `[Live](${p.live})`, p.repo && `[GitHub](${p.repo})`].filter(Boolean);
  return parts.length ? parts.join(" | ") : undefined;
}

export function toRenderCv(profile: Profile, master: MasterResume, opts: RenderOptions = {}) {
  const summary = master.summaries.find((s) => s.id === opts.summaryId) ?? master.summaries[0]!;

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
          highlights: e.bullets.map((b) => b.text),
        })),
        Projects: master.projects
          .filter((p) => !p.draft)
          .map((p) => ({
            name: p.tagline ? `${p.name} | ${p.tagline}` : p.name,
            ...(projectLinks(p) ? { date: projectLinks(p) } : {}),
            highlights: [...p.bullets.map((b) => b.text), ...(p.stack.length ? [`Stack: ${p.stack.join(", ")}`] : [])],
          })),
        Skills: master.skills.map((g) => ({
          label: g.label,
          details: g.items.join(", ") + (g.note ? ` (${g.note})` : ""),
        })),
        ...(master.accomplishments.length
          ? { Accomplishments: master.accomplishments.map((a) => ({ bullet: a.text })) }
          : {}),
        Education: master.education.map((e) => ({
          institution: e.institution,
          area: e.area,
          ...(e.degree ? { degree: e.degree } : {}),
          date: e.dates,
          ...(e.score ? { highlights: [e.score] } : {}),
        })),
      },
    },
    design: { theme: "engineeringresumes" },
    locale: { language: "english" },
    settings: { pdf_title: `${profile.name} - Resume` },
  };
}
