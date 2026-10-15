import fs from "node:fs";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@/generated/prisma/client";
import { DATA_DIR, DB_FILE } from "./paths";

fs.mkdirSync(DATA_DIR, { recursive: true });

// Prisma 7 talks to SQLite through a driver adapter (better-sqlite3).
// Absolute path so the DB is found regardless of the working directory.
const adapter = new PrismaBetterSqlite3({ url: `file:${DB_FILE}` });

export const prisma = new PrismaClient({ adapter });

/** "2026-10" — key for the monthly Budget row. */
export function currentMonth(d = new Date()): string {
  return d.toISOString().slice(0, 7);
}
