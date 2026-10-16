import type { RawJob } from "@/sources/types";

const INTERNSHIP = /\bintern(ship)?\b/i;
const CONTRACT = /\b(contract(or)?|freelance|1099|c2c)\b/i;

/**
 * Internship / contract, from the title and the source's own tags (Lever
 * "commitment", Ashby "employmentType", ...). Unstated usually means full-time.
 */
export function detectEngagement(job: Pick<RawJob, "title" | "tags">): "internship" | "contractor" | undefined {
  const text = [job.title, ...(job.tags ?? [])].join(" | ");
  if (INTERNSHIP.test(text)) return "internship";
  if (CONTRACT.test(text)) return "contractor";
  return undefined;
}
