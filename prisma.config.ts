import { defineConfig } from "prisma/config";

// SQLite file lives in data/ (gitignored). src/lib/db.ts uses the same path at runtime.
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: "file:./data/jobgiant.db",
  },
});
