import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "./db";

/**
 * Is Claude's login working? Recorded by the LLM gateway (a login failure sets
 * it, the next successful call clears it) and shown as a banner in the app and
 * a line in the digest, so a revoked token can't fail quietly for days.
 */

const KEY = "claude_health";

export interface ClaudeHealth {
  failingSince: string | null; // ISO time of the first failure in the current streak
  message?: string;
}

export async function getClaudeHealth(): Promise<ClaudeHealth> {
  const row = await prisma.setting.findUnique({ where: { key: KEY } });
  const v = (row?.value ?? {}) as Partial<ClaudeHealth>;
  return { failingSince: v.failingSince ?? null, message: v.message };
}

export async function setClaudeHealth(failing: boolean, message?: string): Promise<void> {
  const current = await getClaudeHealth();
  if (!failing && !current.failingSince) return; // already fine: no write
  const value: ClaudeHealth = failing ? { failingSince: current.failingSince ?? new Date().toISOString(), message: message?.slice(0, 300) } : { failingSince: null };
  const json = value as unknown as Prisma.InputJsonValue;
  await prisma.setting.upsert({ where: { key: KEY }, create: { key: KEY, value: json }, update: { value: json } });
}
