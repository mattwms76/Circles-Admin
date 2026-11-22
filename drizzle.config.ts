import { defineConfig } from "drizzle-kit";

/**
 * Legacy starter config. The runtime admin database is PostgreSQL under the
 * circles_admin schema and is NEVER managed through drizzle-kit (see
 * drizzle/schema.ts header). This config stays pointed at the legacy MySQL
 * starter schema it matches; if you ever convert the schema to pg-core,
 * update `dialect` in the same change.
 */
const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is required to run drizzle commands");
}

export default defineConfig({
  schema: "./drizzle/schema.ts",
  out: "./drizzle",
  dialect: "mysql",
  dbCredentials: {
    url: connectionString,
  },
});
