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
import { probeCompany } from "@/sources/ats";
import { mapLimit } from "@/sources/http";
import { renderAndUpload } from "@/resume/render";
import { toRenderCv } from "@/resume/rendercv";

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
  .command("nightly")
  .description("the scheduled run (fetch → rank → tailor → apply → outreach → digest, built up phase by phase)")
  .action(async () => {
    const stats = await runFetch();
    if (stats.every((s) => s.error && s.kept === 0)) process.exitCode = 1;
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
    const doc = toRenderCv(await getProfile(), await getMasterResume());
    const { key, yaml } = await renderAndUpload(doc, "resumes/base/resume.pdf");
    await prisma.resume.create({ data: { pdfKey: key, renderYaml: yaml } });
    console.log(`✔ uploaded ${key}`);
    console.log(`  link (valid 1 hour): ${await signedUrl(key)}`);
  });

program
  .command("automation")
  .description("show or change the auto-apply / auto-email switches (same as the toggles in the app)")
  .option("--apply <on|off>", "turn auto-apply on or off")
  .option("--email <on|off>", "turn auto-email on or off")
  .action(async (opts: { apply?: string; email?: string }) => {
    const toBool = (v?: string) => (v === undefined ? undefined : v === "on");
    const patch = { autoApply: toBool(opts.apply), autoEmail: toBool(opts.email) };
    const state = Object.values(patch).some((v) => v !== undefined)
      ? await setAutomation(Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)))
      : await getAutomation();
    console.log(`auto-apply: ${state.autoApply ? "ON" : "off"}   auto-email: ${state.autoEmail ? "ON" : "off"}`);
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
  .finally(() => prisma.$disconnect());
