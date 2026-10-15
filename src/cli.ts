import "@/lib/env";
import path from "node:path";
import { Command } from "commander";
import { loadProfile } from "@/lib/config";
import { prisma } from "@/lib/db";
import { RESUMES_DIR } from "@/lib/paths";
import { runDoctor } from "@/doctor";
import { loadMasterResume } from "@/resume/master";
import { renderPdf } from "@/resume/render";
import { toRenderCv } from "@/resume/rendercv";

// Entry point: `npm run jg -- <command>`. Each phase adds its commands here.
const program = new Command().name("jg").description("JobGiant — job hunting on autopilot");

program
  .command("doctor")
  .description("check that tools, config and database are set up correctly")
  .option("--llm", "also make one real Claude call")
  .action(async (opts: { llm?: boolean }) => {
    const ok = await runDoctor({ liveLlm: Boolean(opts.llm) });
    process.exitCode = ok ? 0 : 1;
  });

program
  .command("resume:base")
  .description("render your untailored resume from config/resume/master.yaml")
  .action(async () => {
    const doc = toRenderCv(loadProfile(), loadMasterResume());
    const { pdfPath } = await renderPdf(doc, path.join(RESUMES_DIR, "base"), "resume");
    console.log(`✔ ${pdfPath}`);
  });

program
  .parseAsync()
  .catch((err: Error) => {
    console.error(`✘ ${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
