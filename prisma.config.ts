import fs from "node:fs";
import { defineConfig } from "prisma/config";

// The Prisma CLI doesn't read .env on its own. Locally we load it; in GitHub
// Actions and on Vercel the variables come from secrets.
if (fs.existsSync(".env")) process.loadEnvFile(".env");

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    // Migrations need the direct (non-pooled) connection.
    url: process.env.DATABASE_URL,
  },
});
