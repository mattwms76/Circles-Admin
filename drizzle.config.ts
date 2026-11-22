import { defineConfig } from "drizzle-kit";

// The admin runtime is PostgreSQL-only (see server/db.ts: the MySQL-oriented
// DATABASE_URL is intentionally ignored). Drizzle tooling targets the same
// dedicated runtime DSN so generate/push commands run against the real schema
// shape instead of a stale MySQL starter.
const connectionString = process.env.CIRCLES_ADMIN_DATABASE_URL;
if (!connectionString) {
  throw new Error(
    "CIRCLES_ADMIN_DATABASE_URL is required to run drizzle commands"
  );
}

export default defineConfig({
  schema: "./drizzle/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: connectionString,
  },
});
