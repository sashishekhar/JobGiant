import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { MasterResumeSchema } from "@/resume/master";
import { ConfigError, ProfileSchema } from "./config";
import { prisma } from "./db";

/**
 * Personal settings (profile + master resume) live in the `Setting` table, so
 * the cloud worker and the app can read them and nothing personal sits in git.
 * Locally you can still edit YAML and sync with `settings:push` / `settings:pull`.
 */

export const SETTINGS = {
  profile: { key: "profile", schema: ProfileSchema, file: "profile.yaml" },
  resume: { key: "resume", schema: MasterResumeSchema, file: "resume/master.yaml" },
} as const;

export type SettingName = keyof typeof SETTINGS;

async function getSetting<N extends SettingName>(name: N): Promise<z.infer<(typeof SETTINGS)[N]["schema"]>> {
  const { key, schema } = SETTINGS[name];
  const row = await prisma.setting.findUnique({ where: { key } });
  if (!row) {
    throw new ConfigError(`No ${name} saved yet. Run \`npm run jg -- settings:push\` or edit it in the app.`);
  }
  const parsed = schema.safeParse(row.value);
  if (!parsed.success) throw new ConfigError(`Saved ${name} is invalid:\n${z.prettifyError(parsed.error)}`);
  return parsed.data as z.infer<(typeof SETTINGS)[N]["schema"]>;
}

export const getProfile = () => getSetting("profile");
export const getMasterResume = () => getSetting("resume");

/** Validates, then saves. Throws ConfigError (with a readable message) if the value is invalid. */
export async function saveSetting(name: SettingName, value: unknown): Promise<void> {
  const { key, schema } = SETTINGS[name];
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ConfigError(`${name} is invalid:\n${z.prettifyError(parsed.error)}`);
  const json = parsed.data as Prisma.InputJsonValue;
  await prisma.setting.upsert({ where: { key }, create: { key, value: json }, update: { value: json } });
}
