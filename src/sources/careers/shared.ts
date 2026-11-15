import type { RawJob } from "../types";

/** What one careers site returned. complete = every page and posting was read, so missing ones are really gone. */
export interface SiteResult {
  jobs: RawJob[];
  complete: boolean;
}

/** The title rules from filters.yaml, so only postings that could fit are opened. */
export type TitleFilter = (title: string) => boolean;

/** A location that is, or may be, in India: worth opening the posting to check. */
export const INDIA_HINT =
  /\b(india|ind|bengaluru|bangalore|hyderabad|pune|mumbai|delhi|gurugram|gurgaon|noida|chennai|kolkata|ahmedabad|remote|\d+ locations)\b/i;
