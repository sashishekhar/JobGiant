import type { Filters } from "@/lib/config";

/**
 * Referrals, for big companies. A cold email to a VP at a large company rarely
 * gets read; a referral from one of its engineers for a specific opening often
 * does. So for shortlisted jobs at big companies, outreach asks an engineer to
 * refer you instead of emailing a leader, and applying waits a few days so the
 * referral can go in first (at many companies it only counts if it comes before
 * your application). Startups keep the founder / engineering-lead email.
 */

export type ReferralConfig = Filters["outreach"]["referrals"];

// ---------- asking in waves ----------

/** Referral asks for one job so far. Discarded and bounced asks don't count. */
export interface AskState {
  asked: number; // drafted, sent or answered
  unsent: number; // drafts you haven't sent yet
  answered: boolean; // someone replied, or you recorded who referred you
  lastSentAt: Date | null;
}

export const NO_ASKS: AskState = { asked: 0, unsent: 0, answered: false, lastSentAt: null };

/**
 * How many more people to ask about a job tonight. Most cold asks go unanswered,
 * so one isn't enough, but five identical emails on one day look like spam and
 * waste four people's time once one says yes. So: a first wave (3), and only
 * when you've sent it and nobody has answered for a few days, a smaller one (2),
 * up to 5 people per job. An answer, or a referral you recorded, stops it.
 */
export function asksWanted(s: AskState, cfg: ReferralConfig, now = new Date()): number {
  if (s.answered || s.unsent > 0) return 0; // done, or the last wave isn't sent yet
  if (s.asked >= cfg.max_asks_per_job) return 0;
  if (s.asked > 0) {
    if (!s.lastSentAt || now.getTime() - s.lastSentAt.getTime() < cfg.next_wave_after_days * 86_400_000) return 0;
  }
  return Math.min(s.asked === 0 ? cfg.first_wave : cfg.next_wave, cfg.max_asks_per_job - s.asked);
}

/** Big enough that a referral beats a cold email to a leader. */
export function isReferralCompany(company: { payTier: string | null; teamSize: number | null }, cfg: ReferralConfig): boolean {
  if (!cfg.enabled) return false;
  if (company.payTier && (cfg.pay_tiers as string[]).includes(company.payTier)) return true;
  return (company.teamSize ?? 0) >= cfg.min_team_size;
}

const NOT_FOR_REFERRAL =
  /\b(chief|cto|ceo|coo|cfo|vp|vice president|svp|evp|director|head of|founder|co-?founder|president|partner|intern|trainee|recruit\w*|talent|sourcer|hr\b|human resources|people (partner|operations|ops)|sales|marketing|account (executive|manager)|customer success|legal|finance|design(er)?)\b/i;
const ENGINEER =
  /\b(engineer|engineering|developer|programmer|sde|swe|sdet|sre|member of (the )?technical staff|mts|architect|scientist|devops|data (engineer|scientist)|ml|machine learning)\b/i;
const LEAD = /\b(engineering manager|manager,? (software )?engineering|tech(nical)? lead|team lead|lead engineer|engineering lead)\b/i;

/**
 * Who to ask for a referral: 1 = an engineer (most likely to say yes, and they
 * can refer through the internal tool), 2 = an engineering manager / tech lead.
 * null = don't ask this person (leaders, recruiters, non-engineers, interns).
 */
export function referralRank(position: string | null | undefined): number | null {
  if (!position || NOT_FOR_REFERRAL.test(position)) return null;
  if (LEAD.test(position)) return 2;
  if (ENGINEER.test(position)) return 1;
  return null;
}

/** Application questions about referrals ("Who referred you?", "Were you referred by an employee?"). */
export const REFERRAL_QUESTION = /(refer(red|ral)|who referred|referrer)/i;
