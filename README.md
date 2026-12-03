# JobGiant

Personal job-hunting automation that runs in the cloud. Every night it:

1. **Aggregates** SDE roles and engineering internships from public ATS job boards (Greenhouse, Lever, Ashby), big companies' own careers sites (Google, Amazon, Atlassian, and Workday sites such as Salesforce, NVIDIA, Adobe and PayPal), remote job boards, Indeed / Naukri (open-source JobSpy) and LinkedIn / Wellfound / Hirist / Internshala (Apify actors, within a monthly budget — LinkedIn and Glassdoor block GitHub's servers for JobSpy). Postings close when a company takes them off its board; job-site listings close after 3 weeks unseen, or as soon as the company's own board drops the same posting.
2. **Filters** them hard: India-based, remote-from-India, or sponsored abroad; a base-pay floor that's lower for remote roles than for hybrid/onsite ones (₹12 / ₹15 LPA by default), or a stipend floor for internships; hybrid/onsite only at companies known to pay well; fresher-friendly full-time roles and engineering internships; no service companies. Salary ranges count at their middle; well-known companies get a pay tier from `config/companies.yaml`.
3. **Tailors** a one-page resume per job from an experience bank (select + rephrase only, never invent), rendered with [RenderCV](https://github.com/rendercv/rendercv).
4. **Applies** automatically on supported ATS forms, within daily caps; everything else lands in a manual queue. Jobs found on LinkedIn, Indeed and other job sites are applied to on the company's own Greenhouse / Lever / Ashby form when that board has the same posting (same title, same description, matching location).
5. **Drafts outreach** to hiring managers and founders at matching startups, and **referral asks** to engineers in India (nearest to the job first) at big companies (T1/T2 or 500+ people) about a specific shortlisted job, in waves: 3 people, then 2 more if nobody has answered 5 days after you sent them, up to 5; an answer or a referral you record stops the rest. All are short, personal emails waiting in the app for you to read, edit and send from your own mail. Applying to those big-company jobs waits a few days (`outreach.referrals.hold_days`) so the referral can go in first; once someone refers you, application forms name them.

Auto-apply has an on/off switch in the app (`npm run jg -- automation` on the CLI); finding jobs and contacts and drafting emails always run. Emails are never sent for you.

## Architecture

```
GitHub Actions (worker) ──► Neon Postgres (data) + Neon Object Storage (PDFs, screenshots)
  nightly cron + on-demand        ▲
                                  │
Next.js PWA on Vercel ────────────┘   (dashboard, installable on a phone)
```

- **Worker:** `.github/workflows/worker.yml` runs `npm run jg -- nightly`: radar → fetch → rank → tailor → apply → outreach → digest. Vercel Cron starts it at about 22:37 IST (`vercel.json` → `/api/cron/nightly`); GitHub's own schedule, which often starts hours late, is a fallback that skips itself when tonight's run already started. Any command can also be started by hand from the app or the Actions tab. If Claude's login stops working, runs turn red and the app shows a banner.
- **LLM:** Claude, called through the `claude` CLI in print mode with JSON-schema output. It runs on a Claude subscription (`CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token` in CI), not a paid API key.
- **Personal data** (profile, master resume) lives in the database (`Setting` table), never in the repo.

## Stack

TypeScript (Node 22, `tsx`) · Prisma 7 + Neon Postgres · Neon Object Storage (S3 API) · zod · RenderCV (Python) · GitHub Actions · Next.js 16 + Auth.js + Tailwind (PWA on Vercel)

## Local setup

```bash
npm install                       # also generates the Prisma client
cp .env.example .env              # fill in Neon DB + storage credentials
npm run db:deploy                 # apply migrations

# RenderCV needs Python 3.12+; uv installs a project-local interpreter
python -m pip install --user uv
python -m uv venv --python 3.12 .venv
python -m uv pip install --python .venv/Scripts/python.exe -r requirements.txt

# personal settings: edit locally, then save to the database
cp config/profile.example.yaml config/profile.yaml
cp config/resume/master.example.yaml config/resume/master.yaml
npm run jg -- settings:push
```

Local runs need the [Claude Code CLI](https://docs.claude.com/en/docs/claude-code) logged in with a Claude subscription. Do **not** set `ANTHROPIC_API_KEY`, or calls get billed to the API.

## Commands

```bash
npm run jg -- doctor            # check tools, config, database and storage
npm run jg -- doctor --llm      # ...and make one real LLM call
npm run jg -- nightly           # the scheduled run
npm run jg -- settings:push     # local YAML → database (validated)
npm run jg -- settings:pull     # database → local YAML (--force to overwrite)
npm run jg -- radar             # find funded / hiring startups and their job boards
npm run jg -- fetch             # pull all sources, pre-filter, store
npm run jg -- rank              # score jobs, Claude-review the best new ones, update the shortlist
npm run jg -- rank --dry-run    # what would change on the shortlist, without Claude or saving anything
npm run jg -- tailor [--job id]  # tailored resumes for shortlisted jobs (or one job)
npm run jg -- apply [--job id] [--dry-run]  # apply kits / auto-apply for tailored jobs
npm run jg -- outreach [--limit n]  # follow-ups, find contacts, draft new emails
npm run jg -- digest [--print]  # send (or print) the Telegram digest
npm run jg -- telegram:setup    # find your TELEGRAM_CHAT_ID after messaging your bot
npm run jg -- automation        # show / set the auto-apply switch (--apply on|off)
npm run jg -- companies:probe "Name, Other"   # find a company's public ATS board
npm run jg -- resume:base       # render the untailored resume, upload it, print a link
npm run dev                     # run the app locally (needs the app env vars)
npm run db:migrate -- --name x  # after editing prisma/schema.prisma
npm run typecheck
npm test                        # parsers (against recorded API responses) + filter rules
```

## Cloud setup

**GitHub Actions secrets (worker):** `DATABASE_URL`, `DATABASE_URL_POOLED`, `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, `S3_BUCKET`, `CLAUDE_CODE_OAUTH_TOKEN`, `APIFY_TOKEN`, and optionally `RESEND_API_KEY`, `DIGEST_EMAIL` (and `DIGEST_FROM`), `APP_URL`, `HUNTER_API_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`

**Vercel env vars (app):** the same database and storage variables, plus `AUTH_SECRET`, `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET`, `ALLOWED_GITHUB_LOGIN`, `GITHUB_REPO`, `GITHUB_DISPATCH_TOKEN`, and `CRON_SECRET` (any long random string; Vercel sends it when it starts the nightly run) (see `.env.example`).

The app is a PWA: open it on a phone and use "Add to Home screen".

### Nightly digest (email)

After each nightly run you get one email to yourself: new shortlisted jobs, emails and applications waiting on you, replies, and any problem (the subject line sums it up). It's sent through [Resend](https://resend.com) (free plan) from Resend's servers, so nothing touches your mailbox and nothing goes to anyone else. Create a Resend account, make an API key, and add the GitHub secrets `RESEND_API_KEY` and `DIGEST_EMAIL` (the address you signed up to Resend with: without a domain of your own, Resend only delivers there). Set `APP_URL` too, so the email links to the app. `npm run jg -- digest` sends one now; `--print` shows it without sending. Telegram still works as well if its two secrets are set.

### Outreach (Hunter)

JobGiant never sends mail and isn't connected to your mailbox. Drafts wait on the **Outreach** page, with a note on any to check first (unverified address, a draft that failed a check). Open one in your mail app (or Gmail on the web) with everything filled in, edit and send it, then tap **Mark as sent**; later tap **Got a reply**, **Said no** or **Bounced**. "No" and bounces are never contacted again.

Contacts come from hiring addresses companies published themselves and from **Hunter** ([hunter.io](https://hunter.io), free plan): put the API key in `.env` and the GitHub secrets as `HUNTER_API_KEY`; `npm run jg -- doctor` shows how many searches are left.

Each night the worker drafts one follow-up (quoting the first email) a week after an email you marked sent with no answer marked, checks new radar companies are worth emailing (software product, can hire in India or remotely), finds one contact per company (engineering leader → founder → recruiter), and drafts the email from your real projects. Every number in a draft must come from your resume or the company facts.

## Configuration

| Where | What it holds |
|---|---|
| `config/filters.yaml` (repo) | salary floor, title rules, location tiers, caps, outreach pacing |
| `config/companies.yaml` (repo) | seed companies, pay tiers, service-company blocklist |
| `config/sources.yaml` (repo) | big companies' careers sites, JobSpy searches (Indeed, Naukri) and Apify runs (LinkedIn, Wellfound, Hirist, Internshala) with schedules and a monthly budget |
| `Setting` "profile" (database) | contact info, links, answers for application forms — template: `config/profile.example.yaml` |
| `Setting` "resume" (database) | experience bank the tailored resumes are built from — template: `config/resume/master.example.yaml` |

## Project layout

```
src/
  cli.ts            entry point (npm run jg -- <command>)
  doctor.ts         setup checks
  lib/              paths, env, config, db, settings, object storage, logging
  llm/claude.ts     LLM gateway: schema-validated output, caching, quota handling
  sources/          job sources: ats/ (Greenhouse, Lever, Ashby), careers/ (Workday, Amazon, Google, Atlassian) and boards/ (Himalayas, RemoteOK, Remotive, Jobicy, WWR, JobSpy, Apify)
  pipeline/         fetch → pre-filter → store; engagement tagging (internship / contract)
  radar/            startup discovery (news, YC, HN), website + job-board detection, scoring
  rank/             location tiers, salary normalization (FX, CTC, stipends), company pay tiers, signals, skills, Claude review, scoring
  apply/            ATS form readers, answer engine, Claude drafts, Chromium filler, apply orchestration
  outreach/         Hunter contacts, company triage, email drafting + lint, follow-ups
  notify/           Telegram digest
  resume/           experience bank, tailoring (proposal → validation → one-page render), RenderCV conversion
  app/              Next.js PWA: dashboard, settings editor, file links, login
  auth.ts           GitHub sign-in limited to one account
prisma/             schema + migrations
config/             filters, companies, sources, profile + resume templates
scripts/            jobspy_fetch.py (run by the JobSpy source)
.github/workflows/  the worker
```

## Roadmap

- [x] Foundation: config, database, LLM gateway, resume rendering
- [x] Cloud: Neon Postgres + Object Storage, GitHub Actions worker
- [x] Installable PWA dashboard: login, worker runs, settings editor, resume link
- [x] Job aggregation: 58 company ATS boards + 5 remote job boards, nightly
- [x] Indeed / Naukri (JobSpy) and LinkedIn / Wellfound / Hirist / Internshala (Apify)
- [x] Big companies' own careers sites (Workday, Amazon, Google, Atlassian)
- [x] Ranking: location tiers, salary/stipend floors, experience, enrollment and batch checks, duplicates, Claude fit review, shortlist + Telegram digest
- [x] Resume tailoring: Claude selects/rephrases from the experience bank, every line validated against its source (no new numbers or technologies), one-page fit, before/after view
- [x] Auto-apply for Greenhouse, Lever and Ashby: questions read from each ATS, answered from rules + your approved answer bank (legal questions always need you, Claude drafts need approval), form filled in Chromium with a screenshot; submitted only when the auto-apply switch is on and every rule passes, otherwise an apply kit
- [ ] More ATSs (Workable, SmartRecruiters)
- [x] Startup radar: funding news (Inc42, Entrackr, YourStory, StartupTalky, TechCrunch, Crunchbase News), YC companies hiring in India / fully remote, Hacker News "Who is hiring?" posts open to India; websites and job boards detected, fetchable boards join the nightly fetch
- [x] Hiring-manager outreach: radar companies checked by Claude, contacts from published hiring emails + Hunter, drafts linted for invented numbers and clichés, drafts you send yourself from the app (mail app or Gmail compose), sent / reply / "no" / bounce tracking, one follow-up draft
- [x] Referrals at big companies: engineers found through Hunter, referral-ask drafts with the job link, applications held a few days for the referral, "Referred by" on the shortlist and "They referred me" on the outreach page, referral questions answered on forms
