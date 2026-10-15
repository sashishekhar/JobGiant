import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

// Neon URLs use sslmode=require. node-postgres treats that as verify-full today
// but will weaken it to plain libpq semantics in pg v9, so pin the strict mode.
function withStrictSsl(url: string): string {
  const u = new URL(url);
  if (u.searchParams.get("sslmode") === "require") u.searchParams.set("sslmode", "verify-full");
  return u.toString();
}

function createClient() {
  // App queries go through Neon's pooler; migrations use the direct DATABASE_URL.
  const url = process.env.DATABASE_URL_POOLED ?? process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL_POOLED is not set. Add it to .env locally, or to the GitHub/Vercel secrets.");
  }
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: withStrictSsl(url) }) });
}

// One client per process (and per Next.js dev server across hot reloads).
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };
export const prisma = globalForPrisma.prisma ?? createClient();
if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

/** "2026-10" — key for the monthly Budget row. */
export function currentMonth(d = new Date()): string {
  return d.toISOString().slice(0, 7);
}
