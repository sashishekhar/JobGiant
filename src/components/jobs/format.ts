import { techIn } from "@/rank/skills";
import type { Tone } from "@/components/ui/tone";

/** Display helpers shared by the job pages. Pure functions, safe on server and client. */

export const IST_DAY = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });
export const IST_DATETIME = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

/** "today", "yesterday", "5d ago", "3w ago", or a date for older. */
export function ago(date: Date | null | undefined, now = Date.now()): string | null {
  if (!date) return null;
  const days = Math.floor((now - date.getTime()) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 14) return `${days}d ago`;
  if (days < 60) return `${Math.floor(days / 7)}w ago`;
  return IST_DAY.format(date);
}

const lpa = (inr: number) => {
  const l = inr / 100_000;
  return `₹${l >= 10 ? Math.round(l) : Number(l.toFixed(1))} LPA`;
};

interface SalaryFields {
  salaryMin: number | null;
  salaryMax: number | null;
  currency: string | null;
  salaryRaw: string | null;
  baseInrEst?: number | null;
  stipendInrMonth?: number | null;
  engagement?: string | null;
}

/** Pay as posted ("$120k – $150k"), else from min/max, else null. */
export function salaryText(job: SalaryFields): string | null {
  if (job.salaryRaw) return job.salaryRaw;
  if (!job.salaryMin && !job.salaryMax) return null;
  const fmt = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
  const range = [job.salaryMin, job.salaryMax].filter((n): n is number => Boolean(n)).map(fmt).join("–");
  return `${job.currency ?? ""} ${range}`.trim();
}

/** The one pay figure to headline: a stipend per month for internships, else annual base in LPA. */
export function payHeadline(job: SalaryFields): string | null {
  if (job.engagement === "internship" && job.stipendInrMonth) return `₹${Math.round(job.stipendInrMonth / 1000)}k/mo`;
  if (job.baseInrEst) return lpa(job.baseInrEst);
  return null;
}

export const TIER_LABEL: Record<string, string> = { A: "Remote", B: "Hybrid · India", C: "Office · India", D: "Abroad + visa", X: "Not open to India" };

export const SKIP_REASON: Record<string, string> = {
  location: "not open to India",
  location_unclear: "location unclear",
  office_role_company: "office role, not a T1/T2 company",
  office_role_pay: "office role, pay only meets the remote floor",
  salary_below_floor: "pay below floor",
  experience: "asks for too much experience",
  needs_enrollment: "needs current enrollment",
  graduation_year: "for another graduating batch",
  duplicate: "duplicate",
  blocked_company: "company ignored",
  agency: "recruitment agency or consultancy",
};

export const JOB_STATUS: Record<string, { label: string; tone: Tone }> = {
  shortlisted: { label: "Shortlisted", tone: "green" },
  tailored: { label: "Resume ready", tone: "green" },
  applied: { label: "Applied", tone: "blue" },
  manual: { label: "Apply by hand", tone: "amber" },
  dismissed: { label: "Dismissed", tone: "slate" },
  closed: { label: "Closed", tone: "slate" },
};

const TECH_LABEL: Record<string, string> = {
  javascript: "JavaScript", typescript: "TypeScript", react: "React", nextjs: "Next.js", node: "Node.js", express: "Express",
  html: "HTML", css: "CSS", tailwind: "Tailwind", sql: "SQL", postgres: "PostgreSQL", mysql: "MySQL", mongodb: "MongoDB",
  prisma: "Prisma", supabase: "Supabase", firebase: "Firebase", redis: "Redis", graphql: "GraphQL", rest: "REST APIs",
  git: "Git", docker: "Docker", kubernetes: "Kubernetes", aws: "AWS", gcp: "GCP", azure: "Azure", vercel: "Vercel",
  python: "Python", django: "Django", flask: "Flask", fastapi: "FastAPI", java: "Java", spring: "Spring", kotlin: "Kotlin",
  go: "Go", rust: "Rust", cpp: "C++", csharp: "C#/.NET", php: "PHP", ruby: "Ruby", angular: "Angular", vue: "Vue",
  react_native: "React Native", flutter: "Flutter", android: "Android", ios: "iOS", llm: "LLMs", ml: "Machine learning",
  dsa: "DSA", jwt: "Auth/OAuth",
};

/** Technologies named in a posting, as display labels (at most `max`). */
export function techChips(title: string, jd: string, max = 6): string[] {
  return [...techIn(`${title}\n${jd.slice(0, 6000)}`)].map((k) => TECH_LABEL[k] ?? k).slice(0, max);
}
