import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { z } from "zod";
import { CONFIG_DIR } from "./paths";

// ---------- config/profile.yaml : who you are + how to answer application forms ----------

export const ProfileSchema = z.object({
  name: z.string().min(1),
  email: z.email(),
  phone: z.string().min(8),
  location: z.string().min(1), // used on application forms
  resume_location: z.string().optional(), // resume header; defaults to location
  links: z
    .object({
      linkedin: z.url(),
      github: z.url(),
      leetcode: z.url().nullish(),
      portfolio: z.url().nullish(),
    })
    .catchall(z.url().nullish()),
  education: z.object({
    degree: z.string(),
    branch: z.string(),
    college: z.string(),
    graduation: z.string().nullish(), // "2026-06"; null = still studying / not set
  }),
  // Answers reused on every application form. Anything not listed here is a
  // "new question" → Claude drafts it, you approve it once, it gets added here.
  answers: z
    .object({
      years_of_experience: z.number().min(0),
      notice_period: z.string(),
      current_ctc: z.string(),
      expected_ctc_inr_lpa: z.number().positive(),
      expected_ctc_text: z.string(),
      authorized_to_work_in_india: z.boolean(),
      requires_sponsorship_outside_india: z.boolean(),
      willing_to_relocate: z.string(),
      how_did_you_hear: z.string(),
      eeo_preference: z.string(),
    })
    .catchall(z.union([z.string(), z.number(), z.boolean()])),
});

// ---------- config/filters.yaml : what counts as a "good job" ----------

const FiltersSchema = z.object({
  salary: z.object({
    min_base_inr_lpa: z.number().positive(), // hybrid / onsite
    min_base_remote_inr_lpa: z.number().positive(),
    contractor_markup: z.number().min(1),
    ctc_to_base_ratio: z.number().gt(0).lte(1),
    intern_min_stipend_inr_month: z.number().positive(),
    max_range_spread: z.number().gt(1),
  }),
  roles: z.object({
    my_yoe: z.number().min(0),
    max_required_yoe: z.number().min(0),
    stretch_required_yoe: z.number().min(0),
    include_internships: z.boolean(),
    include_titles: z.array(z.string()).min(1), // regexes, case-insensitive
    exclude_titles: z.array(z.string()),
  }),
  location: z.object({
    allowed_tiers: z.array(z.enum(["A", "B", "C", "D"])).min(1),
    preferred: z.enum(["remote", "any"]),
    office_roles_require_tier: z.array(z.enum(["T1", "T2", "T3"])),
    india_cities: z.union([z.literal("any"), z.array(z.string())]),
  }),
  freshness_days: z.number().int().positive(),
  fit: z.object({
    min_fit_for_auto_apply: z.number().min(1).max(10),
    min_fit_t1: z.number().min(1).max(10),
    unlisted_pay_min_fit: z.number().min(0).max(10).default(0), // 0 = jobs without listed pay never reach the shortlist
    weights: z.record(z.string(), z.number()),
  }),
  ranking: z.object({
    reviews_per_night: z.number().int().min(0),
    reviews_per_company: z.number().int().min(1).default(5),
    review_batch_size: z.number().int().min(1).max(10),
    review_model: z.enum(["sonnet", "opus", "haiku"]),
  }),
  tailoring: z.object({
    per_night: z.number().int().min(0),
    model: z.enum(["sonnet", "opus", "haiku"]),
    effort: z.enum(["low", "medium", "high"]),
  }),
  caps: z.object({
    applications_per_day: z.number().int().min(0),
    per_company_per_30d: z.number().int().min(0),
    claude_calls_per_night: z.number().int().positive(),
    apify_usd_per_month: z.number().min(0),
  }),
  outreach: z.object({
    drafts_per_night: z.number().int().min(0),
    hunter_lookups_per_night: z.number().int().min(0),
    triage_per_night: z.number().int().min(0),
    min_radar_score: z.number().min(0),
    followup_after_days: z.number().int().positive(),
    recontact_after_days: z.number().int().positive(),
    referrals: z.object({
      enabled: z.boolean(),
      pay_tiers: z.array(z.enum(["T1", "T2", "T3"])),
      min_team_size: z.number().int().positive(),
      hold_days: z.number().int().min(0),
      first_wave: z.number().int().min(1).default(3), // people asked at once about a job
      next_wave: z.number().int().min(1).default(2), // more people when nobody answered...
      next_wave_after_days: z.number().int().min(1).default(5), // ...this long after you sent the last ask
      max_asks_per_job: z.number().int().min(1).default(5),
    }),
  }),
  schedule: z.object({
    nightly_time: z.string().regex(/^\d{2}:\d{2}$/),
  }),
});

// ---------- config/companies.yaml : seed list, pay tiers, blocklist ----------

const CompanySeedSchema = z.object({
  name: z.string(),
  domain: z.string().optional(),
  ats: z
    .object({
      type: z.enum(["greenhouse", "lever", "ashby", "workable", "smartrecruiters", "recruitee", "custom"]),
      token: z.string().optional(),
      url: z.url().optional(),
    })
    .optional(),
  pay_tier: z.enum(["T1", "T2", "T3"]),
  verified: z.boolean().default(false), // you confirmed the pay band yourself
  notes: z.string().optional(),
});

const NameList = z.array(z.string()).default([]);

const CompaniesSchema = z.object({
  companies: z.array(CompanySeedSchema).default([]),
  // Tiers for well-known companies that reach us through job sites rather than the seed list
  pay_tiers: z.object({ T1: NameList, T2: NameList, T3: NameList }).default({ T1: [], T2: [], T3: [] }),
  blocklist: z.object({
    service_companies: z.array(z.string()),
    agency_names: z.array(z.string()).default([]), // regexes on the company name
    agency_phrases: z.array(z.string()),
  }),
});

// ---------- config/sources.yaml : searches for sites without a public API ----------

const ApifyRunSchema = z.object({
  name: z.string(),
  actor: z.string(), // "username~actor-name"
  parser: z.enum(["india_feed", "linkedin"]),
  every_days: z.number().int().min(1),
  keywords: z.array(z.string().min(2)).optional(),
  input: z.record(z.string(), z.unknown()),
});

export const CAREER_SITE_TYPES = ["workday", "amazon", "google", "atlassian"] as const;

const CareerSiteSchema = z
  .object({
    company: z.string().min(1), // as named in companies.yaml pay_tiers
    type: z.enum(CAREER_SITE_TYPES),
    url: z.url().optional(), // workday: the careers site, e.g. https://paypal.wd1.myworkdayjobs.com/jobs
    searches: z.array(z.string().min(2)).optional(), // default: software engineer / developer searches
  })
  .refine((s) => s.type !== "workday" || s.url, { message: "workday sites need a url" });

const SourcesSchema = z.object({
  careers: z.array(CareerSiteSchema).default([]),
  radar: z.object({
    enrich_per_night: z.number().int().min(0),
    yc: z.boolean(),
    hn: z.boolean(),
  }),
  apify: z.object({
    monthly_budget_usd: z.number().min(0),
    runs: z.array(ApifyRunSchema),
  }),
  jobspy: z.object({
    sites: z.array(z.enum(["linkedin", "indeed", "naukri", "glassdoor"])).min(1),
    location: z.string(),
    hours_old: z.number().int().positive(),
    results_per_search: z.number().int().positive().max(100),
    linkedin_fetch_description: z.boolean(),
    linkedin_pause_seconds: z.number().min(0),
    searches: z
      .array(
        z.object({
          term: z.string().min(2),
          remote: z.boolean().optional(),
          job_type: z.enum(["fulltime", "internship", "contract"]).optional(),
          sites: z.array(z.enum(["linkedin", "indeed", "naukri", "glassdoor"])).optional(),
        }),
      )
      .min(1),
  }),
});

export type Profile = z.infer<typeof ProfileSchema>;
export type Sources = z.infer<typeof SourcesSchema>;
export type CareerSite = z.infer<typeof CareerSiteSchema>;
export type Filters = z.infer<typeof FiltersSchema>;
export type Companies = z.infer<typeof CompaniesSchema>;
export type CompanySeed = z.infer<typeof CompanySeedSchema>;

export class ConfigError extends Error {}

/** Read a YAML file from config/ and validate it; throws ConfigError with a readable message. */
export function loadYaml<T extends z.ZodType>(relPath: string, schema: T): z.infer<T> {
  const file = path.join(CONFIG_DIR, relPath);
  if (!fs.existsSync(file)) {
    const example = relPath.replace(/\.yaml$/, ".example.yaml");
    throw new ConfigError(`Missing config/${relPath} — copy config/${example} and fill it in.`);
  }
  const parsed = schema.safeParse(YAML.parse(fs.readFileSync(file, "utf8")));
  if (!parsed.success) {
    throw new ConfigError(`config/${relPath} is invalid:\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

export const loadFilters = () => loadYaml("filters.yaml", FiltersSchema);
export const loadCompanies = () => loadYaml("companies.yaml", CompaniesSchema);
export const loadSources = () => loadYaml("sources.yaml", SourcesSchema);
