import "@/lib/env";
import fs from "node:fs";
import path from "node:path";
import { Command } from "commander";
import YAML from "yaml";
import { loadYaml } from "@/lib/config";
import { prisma } from "@/lib/db";
import { CONFIG_DIR } from "@/lib/paths";
import { getAutomation, getMasterResume, getProfile, saveSetting, setAutomation, SETTINGS, type SettingName } from "@/lib/settings";
import { signedUrl } from "@/lib/storage";
import { runDoctor } from "@/doctor";
import { runFetch } from "@/pipeline/fetch";
import { buildDigest, sendDigest } from "@/notify/digest";
import { recentChats } from "@/notify/telegram";
import { runRadar } from "@/radar";
import { runRank } from "@/rank";
import { probeCompany } from "@/sources/ats";
import { mapLimit } from "@/sources/http";
import { renderAndUpload } from "@/resume/render";
import { MAX_COMPACT_LEVEL, toRenderCv } from "@/resume/rendercv";
import { runTailor } from "@/resume/run";
import { runApply } from "@/apply/run";
import { runOutreach } from "@/outreach/run";
import { claudeAuthFailure } from "@/llm/claude";
import { lateScheduledDuplicate, recordNightlyStart } from "@/lib/nightly";

// Entry point: `npm run jg -- <command>`. GitHub Actions runs the same commands.
const program = new Command().name("jg").description("JobGiant — job hunting on autopilot");

program
  .command("doctor")
  .description("check that tools, config, database and storage are set up correctly")
  .option("--llm", "also make one real Claude call")
  .action(async (opts: { llm?: boolean }) => {
    const ok = await runDoctor({ liveLlm: Boolean(opts.llm) });
    process.exitCode = ok ? 0 : 1;
  });

program
  .command("fetch")
  .description("pull jobs from every source, filter out clear mismatches, store the rest")
  .action(async () => {
    const stats = await runFetch();
    if (stats.every((s) => s.error && s.kept === 0)) process.exitCode = 1;
  });

program
  .command("radar")
  .description("find funded / hiring startups (funding news, YC, Hacker News) and their job boards")
  .action(async () => {
    await runRadar();
  });

program
  .command("rank")
  .description("score every open job, have Claude review the best new ones, update the shortlist")
  .option("--dry-run", "show what would change (no Claude reviews, nothing saved)")
  .action(async (opts: { dryRun?: boolean }) => {
    const res = await runRank({ dryRun: opts.dryRun });
    if (!opts.dryRun) return;
    const order = ["shortlisted", "tailored", "new", "skipped"];
    const moves = res.moves.sort((a, b) => order.indexOf(a.to) - order.indexOf(b.to) || a.company.localeCompare(b.company));
    for (const m of moves) {
      console.log(`${m.from} → ${m.to}  #${m.id} ${m.company} · ${m.title.slice(0, 60)}  [${m.eligibility}; fit ${m.fit ?? "-"}; ${m.salary}]`);
    }
  });

program
  .command("tailor")
  .description("tailor resumes for shortlisted jobs without one (or one job with --job)")
  .option("--job <id>", "tailor this job, whatever its status")
  .option("--limit <n>", "at most this many jobs")
  .action(async (opts: { job?: string; limit?: string }) => {
    const jobId = opts.job ? Number(opts.job) : undefined;
    if (opts.job && !Number.isInteger(jobId)) throw new Error("--job must be a job id (a number)");
    await runTailor({ jobId, limit: opts.limit ? Number(opts.limit) : undefined });
  });

program
  .command("apply")
  .description("prepare apply kits for tailored jobs; submit them only if auto-apply is on and every rule passes")
  .option("--job <id>", "only this job")
  .option("--dry-run", "fill the form and screenshot it, never submit")
  .action(async (opts: { job?: string; dryRun?: boolean }) => {
    const jobId = opts.job ? Number(opts.job) : undefined;
    if (opts.job && !Number.isInteger(jobId)) throw new Error("--job must be a job id (a number)");
    await runApply({ jobId, dryRun: opts.dryRun });
  });

program
  .command("outreach")
  .description("hiring-manager emails: write follow-ups, find contacts, draft new emails (you send them yourself)")
  .option("--limit <n>", "at most this many new first emails")
  .action(async (opts: { limit?: string }) => {
    await runOutreach({ limit: opts.limit ? Number(opts.limit) : undefined });
  });

program
  .command("digest")
  .description("send the digest now, by email and/or Telegram (or print it with --print)")
  .option("--print", "print instead of sending")
  .action(async (opts: { print?: boolean }) => {
    if (opts.print) {
      const d = await buildDigest();
      console.log(`Subject: ${d.subject}\n\n${d.text}`);
    } else if (!(await sendDigest())) {
      console.log("No digest channel is set up: add RESEND_API_KEY and DIGEST_EMAIL (see README), or Telegram.");
    }
  });

program
  .command("telegram:setup")
  .description("find your TELEGRAM_CHAT_ID: create a bot with @BotFather, send it any message, then run this")
  .action(async () => {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) {
      console.log("Set TELEGRAM_BOT_TOKEN in .env first (from @BotFather → /newbot).");
      return;
    }
    const chats = await recentChats(token);
    if (!chats.length) console.log("No messages yet. Open your bot in Telegram, send it 'hi', then run this again.");
    for (const c of chats) console.log(`TELEGRAM_CHAT_ID=${c.id}   (${c.name})`);
  });

program
  .command("nightly")
  .description("the scheduled run: radar → fetch → rank → tailor → apply → outreach → digest")
  .action(async () => {
    // GitHub's own (late) schedule is a fallback for the on-time start from Vercel Cron.
    const duplicate = await lateScheduledDuplicate();
    if (duplicate) {
      console.log(`Skipping GitHub's scheduled run: ${duplicate}`);
      return;
    }
    await recordNightlyStart();
    // Radar first, so job boards it finds are fetched tonight. A radar failure never blocks the rest.
    await runRadar().catch((err: Error) => console.warn(`radar failed: ${err.message}`));
    const fetchStats = await runFetch();
    if (fetchStats.every((s) => s.error && s.kept === 0)) {
      process.exitCode = 1;
      return;
    }
    const rankStats = await runRank();
    await runTailor();
    await runApply();
    // Outreach failing (Hunter, Claude) never blocks the digest.
    const outreachStats = await runOutreach().catch((err: Error) => {
      console.warn(`outreach failed: ${err.message}`);
      return undefined;
    });
    await sendDigest({ fetch: fetchStats, rank: rankStats, outreach: outreachStats }).catch((err: Error) => console.warn(`digest failed: ${err.message}`));
  });

program
  .command("settings:push")
  .description("validate config/profile.yaml + config/resume/master.yaml and save them to the database")
  .action(async () => {
    for (const name of Object.keys(SETTINGS) as SettingName[]) {
      const { file, schema } = SETTINGS[name];
      await saveSetting(name, loadYaml(file, schema));
      console.log(`✔ ${name} saved from config/${file}`);
    }
  });

program
  .command("settings:pull")
  .description("write the profile + master resume saved in the database to local YAML files")
  .option("--force", "overwrite existing local files")
  .action(async (opts: { force?: boolean }) => {
    const values = { profile: await getProfile(), resume: await getMasterResume() };
    for (const name of Object.keys(SETTINGS) as SettingName[]) {
      const file = path.join(CONFIG_DIR, SETTINGS[name].file);
      if (fs.existsSync(file) && !opts.force) {
        console.log(`- skipped config/${SETTINGS[name].file} (exists; use --force to overwrite)`);
        continue;
      }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, YAML.stringify(values[name], { lineWidth: 0 }));
      console.log(`✔ ${name} written to config/${SETTINGS[name].file}`);
    }
  });

program
  .command("resume:base")
  .description("render the untailored resume from your saved settings and upload it")
  .action(async () => {
    const [profile, master] = await Promise.all([getProfile(), getMasterResume()]);
    const build = (level: number) => toRenderCv(profile, master, { compact: level });
    const { key, yaml, pages, level } = await renderAndUpload(build, MAX_COMPACT_LEVEL, "resumes/base/resume.pdf");
    await prisma.resume.create({ data: { pdfKey: key, renderYaml: yaml } });
    console.log(`✔ uploaded ${key} (${pages} page${pages > 1 ? "s — still too long, trim the experience bank" : ""}, compaction level ${level})`);
    console.log(`  link (valid 1 hour): ${await signedUrl(key)}`);
  });

program
  .command("automation")
  .description("show or change the auto-apply switch (same as the toggle in the app)")
  .option("--apply <on|off>", "turn auto-apply on or off")
  .action(async (opts: { apply?: string }) => {
    const state = opts.apply ? await setAutomation({ autoApply: opts.apply === "on" }) : await getAutomation();
    console.log(`auto-apply: ${state.autoApply ? "ON" : "off"}`);
  });

program
  .command("companies:probe")
  .description("find public Greenhouse/Lever/Ashby boards for company names (comma-separated or a .txt file, one per line)")
  .argument("<names>", 'e.g. "Supabase, PostHog" or companies.txt')
  .action(async (names: string) => {
    const list = (fs.existsSync(names) ? fs.readFileSync(names, "utf8").split(/\r?\n/) : names.split(","))
      .map((n) => n.trim())
      .filter((n) => n && !n.startsWith("#"));
    const found: string[] = [];
    await mapLimit(list, 3, async (name) => {
      const hits = await probeCompany(name);
      const best = hits.sort((a, b) => b.total - a.total)[0];
      console.log(
        best
          ? `✔ ${name.padEnd(28)} ${best.type}:${best.token} — ${best.total} jobs, ${best.indiaOrRemote} India/remote`
          : `- ${name.padEnd(28)} no public board found`,
      );
      if (best) found.push(`  - { name: ${JSON.stringify(name)}, ats: { type: ${best.type}, token: ${best.token} }, pay_tier: T3 }`);
    });
    if (found.length) console.log(`\n# companies.yaml entries:\n${found.join("\n")}`);
  });

program
  .parseAsync()
  .catch((err: Error) => {
    console.error(`✘ ${err.message}`);
    process.exitCode = 1;
  })
  .then(() => {
    // Steps carry on when Claude fails, but a broken login must not look like a good night:
    // the GitHub run turns red (the app shows a banner too).
    const authFailure = claudeAuthFailure();
    if (authFailure) {
      console.error(`✘ Claude's login is failing: ${authFailure.slice(0, 200)}\n  Run \`claude setup-token\` and update the CLAUDE_CODE_OAUTH_TOKEN secret.`);
      process.exitCode = 1;
    }
  })
  .finally(() => prisma.$disconnect());
