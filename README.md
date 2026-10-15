# JobGiant

Personal job-hunting automation. Every night it:

1. **Aggregates** SDE roles from public ATS job boards (Greenhouse, Lever, Ashby, …), remote job boards, and Naukri/LinkedIn (via Apify).
2. **Filters** them hard: India-based, remote-from-India, or sponsored abroad; ₹20 LPA+ base; fresher-friendly; no service companies.
3. **Tailors** a one-page resume per job from an experience bank (select + rephrase only, never invent), rendered with [RenderCV](https://github.com/rendercv/rendercv).
4. **Applies** automatically on supported ATS forms, within daily caps; everything else lands in a manual queue.
5. **Reaches out** to hiring managers at matching startups with short, personal emails.

Status: foundation in place (config, database, LLM gateway, resume rendering). See the roadmap below.

## Stack

- **TypeScript** on Node 22, run with `tsx`
- **Prisma 7** (currently SQLite locally; moving to Neon Postgres)
- **zod** for validating config files and LLM output
- **Claude** as the LLM, called through the `claude` CLI in print mode with JSON-schema output, so it runs on a Claude subscription instead of a paid API key
- **RenderCV** (Python) for PDF resumes, installed in a project-local venv

## Setup

```bash
npm install                       # also generates the Prisma client
npx prisma db push                # create the local database

# RenderCV needs Python 3.12+; uv installs a project-local interpreter
python -m pip install --user uv
python -m uv venv --python 3.12 .venv
python -m uv pip install --python .venv/Scripts/python.exe "rendercv[full]"

cp config/profile.example.yaml config/profile.yaml          # fill in
cp config/resume/master.example.yaml config/resume/master.yaml  # fill in
cp .env.example .env
```

Requires the [Claude Code CLI](https://docs.claude.com/en/docs/claude-code) logged in with a Claude subscription. Do **not** set `ANTHROPIC_API_KEY`, or calls get billed to the API.

## Commands

```bash
npm run jg -- doctor          # check tools, config and DB
npm run jg -- doctor --llm    # ...and make one real LLM call
npm run jg -- resume:base     # render the untailored resume → data/resumes/base/resume.pdf
npm run typecheck
```

## Configuration

| File | What it holds | In git? |
|---|---|---|
| `config/filters.yaml` | salary floor, title rules, location tiers, caps | yes |
| `config/companies.yaml` | seed companies, pay tiers, blocklist | yes |
| `config/profile.yaml` | contact info, links, answers for application forms | no (template: `profile.example.yaml`) |
| `config/resume/master.yaml` | experience bank the tailored resumes are built from | no (template: `master.example.yaml`) |

## Project layout

```
src/
  cli.ts            entry point (npm run jg -- <command>)
  doctor.ts         setup checks
  lib/              paths, env, config loading, db, logging
  llm/claude.ts     LLM gateway: schema-validated output, caching, quota handling
  resume/           experience bank schema, RenderCV conversion, PDF rendering
prisma/             database schema
config/             filters, companies, profile + resume templates
```

## Roadmap

- [x] Foundation: config, database, LLM gateway, resume rendering
- [ ] Cloud: Neon Postgres, GitHub Actions worker, installable PWA dashboard on Vercel
- [ ] Job aggregation (ATS APIs, remote boards, Apify, career pages)
- [ ] Filtering and ranking + nightly Telegram digest
- [ ] Resume tailoring
- [ ] Auto-apply (Greenhouse, Lever, Ashby, Workable, SmartRecruiters)
- [ ] Startup radar (funding news, YC, HN)
- [ ] Hiring-manager outreach
