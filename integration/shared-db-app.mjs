// Author: Grok
// OFFLINE ONLY. Bundle the actual app API + SDK; replace only its provider-pinned
// PostgreSQL connection factory with the runner-owned loopback fixture config.
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import path from "node:path";

const [app, output] = process.argv.slice(2);
if (!app || !output || process.env.INTEROP_FIXTURE !== "1") {
  throw new Error("Use the opt-in disposable shared database runner");
}
await build({
  stdin: {
    contents: `
      import { writeFileSync } from 'node:fs';
      import { createApiServer } from './server/_core/index.ts';
      import { sdk } from './server/_core/sdk.ts';
      import { closePostgresPool } from './server/db.ts';
      const token = await sdk.createSessionToken('interop-reporter', { userId: 3 });
      writeFileSync(process.env.INTEROP_APP_TOKEN_FILE, token, { mode: 0o600 });
      const {server} = createApiServer();
      server.listen(Number(process.env.PORT), '127.0.0.1');
      process.on('SIGTERM', () => server.close(() => void closePostgresPool().then(() => process.exit(0))));
    `,
    resolveDir: app,
    sourcefile: "shared-db-app-bootstrap.ts",
    loader: "ts",
  },
  outfile: output,
  tsconfig: path.join(app, "tsconfig.json"),
  bundle: true,
  platform: "node",
  format: "esm",
  packages: "external",
  plugins: [
    {
      name: "offline-connection-only",
      setup(builder) {
        builder.onLoad(
          { filter: /\/server\/_core\/postgres-config\.mjs$/ },
          args => {
            const source = readFileSync(args.path, "utf8");
            const anchor = "export function getPostgresConnectionOptions(";
            if (source.split(anchor).length !== 2)
              throw new Error("Connection seam drifted");
            return {
              contents:
                source.replace(anchor, "function providerConnectionOptions(") +
                `
            export function getPostgresConnectionOptions() {
              if (process.env.INTEROP_FIXTURE !== '1') throw new Error('Not a fixture');
              return { host: '127.0.0.1', port: Number(process.env.INTEROP_PG_PORT),
                database: 'postgres', user: 'circles_app_login',
                password: process.env.INTEROP_DB_PASSWORD, max: 4,
                connectionTimeoutMillis: 5000, statement_timeout: 8000 };
            }
          `,
              loader: "js",
            };
          }
        );
      },
    },
  ],
});
