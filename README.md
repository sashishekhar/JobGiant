# JobGiant

Personal job-hunting automation that runs in the cloud. Every night it:

1. **Aggregates** SDE roles and engineering internships from public ATS job boards (Greenhouse, Lever, Ashby), remote job boards, Indeed / Naukri (open-source JobSpy) and LinkedIn / Wellfound / Hirist / Internshala (Apify actors, within a monthly budget — LinkedIn and Glassdoor block GitHub's servers for JobSpy).
2. **Filters** them hard: India-based, remote-from-India, or sponsored abroad; ₹20 LPA+ base (or a stipend floor for internships); fresher-friendly full-time roles and engineering internships; no service companies.
3. **Tailors** a one-page resume per job from an experience bank (select + rephrase only, never invent), rendered with [RenderCV](https://github.com/rendercv/rendercv).
4. **Applies** automatically on supported ATS forms, within daily caps; everything else lands in a manual queue.
5. **Reaches out** to hiring managers and founders at matching startups with short, personal emails, written as Gmail drafts and sent on weekday mornings only while auto-email is on.

Auto-apply and auto-email each have an on/off switch in the app (`npm run jg -- automation` on the CLI); finding jobs and contacts always runs.

## Architecture

```
GitHub Actions (worker) ──► Neon Postgres (data) + Neon Object Storage (PDFs, screenshots)
  nightly cron + on-demand        ▲
                                  │
Next.js PWA on Vercel ────────────┘   (dashboard, installable on a phone)
```

- **Worker:** `.github/workflows/worker.yml` runs `npm run jg -- nightly` at 22:30 IST: radar → fetch → rank → tailor → apply → outreach → digest. Any command can also be started by hand from the Actions tab.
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
npm run jg -- tailor [--job id]  # tailored resumes for shortlisted jobs (or one job)
npm run jg -- apply [--job id] [--dry-run]  # apply kits / auto-apply for tailored jobs
npm run jg -- outreach [--sync-only] [--limit n]  # sync Gmail, follow-ups, find contacts, draft new emails
npm run jg -- gmail:auth        # connect Gmail once (saves GMAIL_REFRESH_TOKEN to .env)
npm run jg -- digest [--print]  # send (or print) the Telegram digest
npm run jg -- telegram:setup    # find your TELEGRAM_CHAT_ID after messaging your bot
npm run jg -- automation        # show / set the auto-apply and auto-email switches (--apply on|off --email on|off)
npm run jg -- companies:probe "Name, Other"   # find a company's public ATS board
npm run jg -- resume:base       # render the untailored resume, upload it, print a link
npm run dev                     # run the app locally (needs the app env vars)
npm run db:migrate -- --name x  # after editing prisma/schema.prisma
npm run typecheck
npm test                        # parsers (against recorded API responses) + filter rules
```

## Cloud setup

**GitHub Actions secrets (worker):** `DATABASE_URL`, `DATABASE_URL_POOLED`, `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, `S3_BUCKET`, `CLAUDE_CODE_OAUTH_TOKEN`, `APIFY_TOKEN`, and optionally `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `APP_URL`, `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`, `HUNTER_API_KEY`

**Vercel env vars (app):** the same database and storage variables, plus `AUTH_SECRET`, `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET`, `ALLOWED_GITHUB_LOGIN`, `GITHUB_REPO`, `GITHUB_DISPATCH_TOKEN` (see `.env.example`). Optionally the three `GMAIL_*` variables, so the auto-email switch and the approve / skip buttons act on Gmail instantly instead of via the worker.

The app is a PWA: open it on a phone and use "Add to Home screen".

### Outreach (Gmail + Hunter)

JobGiant never sends mail itself. It writes Gmail drafts; a small Apps Script in your own Google account sends the ones JobGiant queued, one every 10 minutes on weekday mornings (10:00–12:30 IST, at most 15 a day). Drafts are only queued while auto-email is on and the draft passed every check (verified address, lint); the rest wait under **Outreach → Needs you**.

1. **Google Cloud** ([console.cloud.google.com](https://console.cloud.google.com)): create a project → enable the **Gmail API** → OAuth consent screen (External, add yourself as a test user, then *Publish app* so the token doesn't expire after 7 days) → Credentials → *OAuth client ID* → **Desktop app**. Put the client ID and secret in `.env` as `GMAIL_CLIENT_ID` / `GMAIL_CLIENT_SECRET`.
2. `npm run jg -- gmail:auth` → sign in → `GMAIL_REFRESH_TOKEN` is written to `.env`. Add all three as GitHub secrets.
3. **Hunter** ([hunter.io](https://hunter.io), free plan): API key → `HUNTER_API_KEY` in `.env` and GitHub secrets. Without it, only hiring addresses that companies published themselves are used.
4. **Sender:** [script.google.com](https://script.google.com) → New project → paste `apps-script/sender.gs` → run `setup` once and allow access.
5. `npm run jg -- doctor` should show Gmail and Hunter as ✔.

Each night the worker syncs Gmail (sent, replied, bounced, "no thanks" → never contacted again), writes one follow-up in the same thread a week after an unanswered email, checks new radar companies are worth emailing (software product, can hire in India or remotely), finds one contact per company (engineering leader → founder → recruiter), and drafts the email from your real projects. Every number in a draft must come from your resume or the company facts.

## Configuration

| Where | What it holds |
|---|---|
| `config/filters.yaml` (repo) | salary floor, title rules, location tiers, caps, outreach pacing |
| `config/companies.yaml` (repo) | seed companies, pay tiers, service-company blocklist |
| `config/sources.yaml` (repo) | JobSpy searches (Indeed, Naukri) and Apify runs (LinkedIn, Wellfound, Hirist, Internshala) with schedules and a monthly budget |
| `Setting` "profile" (database) | contact info, links, answers for application forms — template: `config/profile.example.yaml` |
| `Setting` "resume" (database) | experience bank the tailored resumes are built from — template: `config/resume/master.example.yaml` |

## Project layout

```
src/
  cli.ts            entry point (npm run jg -- <command>)
  doctor.ts         setup checks
  lib/              paths, env, config, db, settings, object storage, logging
  llm/claude.ts     LLM gateway: schema-validated output, caching, quota handling
  sources/          job sources: ats/ (Greenhouse, Lever, Ashby) and boards/ (Himalayas, RemoteOK, Remotive, Jobicy, WWR, JobSpy, Apify)
  pipeline/         fetch → pre-filter → store; engagement tagging (internship / contract)
  radar/            startup discovery (news, YC, HN), website + job-board detection, scoring
  rank/             location tiers, salary normalization (FX, CTC, stipends), signals, skills, Claude review, scoring
  apply/            ATS form readers, answer engine, Claude drafts, Chromium filler, apply orchestration
  outreach/         Gmail drafts + labels, Hunter contacts, company triage, email drafting + lint, sync / follow-ups
  notify/           Telegram digest
  resume/           experience bank, tailoring (proposal → validation → one-page render), RenderCV conversion
  app/              Next.js PWA: dashboard, settings editor, file links, login
  auth.ts           GitHub sign-in limited to one account
prisma/             schema + migrations
config/             filters, companies, sources, profile + resume templates
scripts/            jobspy_fetch.py (run by the JobSpy source)
apps-script/        sender.gs: sends queued Gmail drafts on weekday mornings
.github/workflows/  the worker
```

## Roadmap

- [x] Foundation: config, database, LLM gateway, resume rendering
- [x] Cloud: Neon Postgres + Object Storage, GitHub Actions worker
- [x] Installable PWA dashboard: login, worker runs, settings editor, resume link
- [x] Job aggregation: 58 company ATS boards + 5 remote job boards, nightly
- [x] Indeed / Naukri (JobSpy) and LinkedIn / Wellfound / Hirist / Internshala (Apify)
- [ ] More sources: HN "Who is hiring", big-tech new-grad pages
- [x] Ranking: location tiers, salary/stipend floors, experience, enrollment and batch checks, duplicates, Claude fit review, shortlist + Telegram digest
- [x] Resume tailoring: Claude selects/rephrases from the experience bank, every line validated against its source (no new numbers or technologies), one-page fit, before/after view
- [x] Auto-apply for Greenhouse, Lever and Ashby: questions read from each ATS, answered from rules + your approved answer bank (legal questions always need you, Claude drafts need approval), form filled in Chromium with a screenshot; submitted only when the auto-apply switch is on and every rule passes, otherwise an apply kit
- [ ] More ATSs (Workable, SmartRecruiters)
- [x] Startup radar: funding news (Inc42, Entrackr, YourStory, StartupTalky, TechCrunch, Crunchbase News), YC companies hiring in India / fully remote, Hacker News "Who is hiring?" posts open to India; websites and job boards detected, fetchable boards join the nightly fetch
- [x] Hiring-manager outreach: radar companies checked by Claude, contacts from published hiring emails + Hunter, drafts linted for invented numbers and clichés, Gmail drafts sent by Apps Script on weekday mornings while auto-email is on, reply / bounce / opt-out tracking, one follow-up
