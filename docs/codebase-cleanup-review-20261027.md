**Author:** Grok.

# Circles Admin cleanup — integration review

**Verdict: PASS — no blocker found.** Reviewed read-only against `cb7d6d56f10fc55a996e82715fd3304b4bfab947`; no source, SQL, account, provider, service, Git, deployment, or external-source operation was performed by this review.

## Confirmed findings

- **Deleted code is unreachable from retained entrypoints.** The browser starts only at `client/src/main.tsx:2-6`; its retained shell lazy-loads the three admin workspaces and login at `client/src/App.tsx:41-50`, then mounts the complete admin route set at `client/src/App.tsx:466-501`. The server starts and mounts only retained request-body, public-config, OAuth, REST, and Vite/static paths at `server/_core/index.ts:2-52`. A final TypeScript AST sweep resolved every static relative, `@/`, and `@shared/` import. The only deleted-helper literal still in executable text is `scripts/generate-app-parity-manifest.mjs:204`, where `storageProxy.ts` is intentionally inventory data for the separately pinned external app, not a local import.

- **No required direct package was removed.** Static JS/TS imports all resolve to a retained declaration in `package.json:17-64`. CSS still deliberately imports `tailwindcss` and `tw-animate-css` at `client/src/index.css:2-3`; retained dialog transitions use that CSS at `client/src/components/ui/dialog.tsx:75-144`. The Vite Tailwind/React/platform plugins remain imported and applied in `vite.config.ts:2-8` and `vite.config.ts:175-183`. The deliberately implicit/type/tooling dependencies remain appropriate: `mysql2`/Drizzle dialect support, `pnpm@10.18.0`, types packages, jsdom/Vitest directives, and the `express>body-parser:1.20.9` override in `pnpm-workspace.yaml:5-10` are retained.

- **Formatting and compiler safeguards are integrated safely.** `package.json:6-15` exposes scoped `format` and `format:check`; `scripts/format-source.mjs:15-61` selects Git-known/non-ignored files, skips deleted files and environment-path components, and invokes Prettier without a shell. Protected material is excluded at `.prettierignore:37-46`, including generated platform output, captured manifests, schema evidence, SQL, and certificates. Its seven focused cases cover selection, deleted/ignored files, symlinks, environment files, literal arguments, mode validation, and SQL/manifest protection at `server/admin/cleanup-tooling.test.ts:32-89`. `tsconfig.json:23-24` enables both unused-symbol guards.

- **No meaningful test coverage was removed.** No baseline test file was deleted. The only pre-existing test edited, `server/platform.test.ts`, is formatting-only; the seven cleanup-tooling tests are additive. Existing auth/logout, REST-route, security, privacy, session, and admin UI test paths remain present (for example, protected logout remains at `server/admin/routes.ts:387-408`).

- **Security, app-role, privacy, and SQL boundaries remain intact.** There is no diff in tracked SQL, migrations, fixtures, integration SQL, `server/admin/**`, `server/db.ts`, `server/routers.ts`, or frozen shared mapping data. The sole SDK behavior-adjacent diff is removal of an unused import; the session/provider issuance and exact provisioned-operator checks remain at `server/_core/sdk.ts:241-351`. REST authorization and bounded admin handlers are unchanged at `server/admin/routes.ts:98-422`. `drizzle/schema.ts` is formatting-only.

  The protected artifacts are byte-identical to the baseline, including the required installed security SQL hash:
  - `integration/circles-admin-security-install.sql`: `db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5`
  - `shared/app-capabilities.generated.json`: `d93efb58b44324deb30be09af70da1de711315b0550fc2eb61952f2d1221caa4` (84 capabilities)
  - `shared/app-parity-mappings.json`: `f74136113bff4c7f9551f664f8efa4b76751e21fb3ee334000e062207454fc02`
  - `docs/supabase-schema-snapshot.json`, all six `drizzle/migrations/0001`–`0006` files, and all reviewed `integration/` contract/grant files also compare byte-identically.

- **Template/provenance edits are accurate and non-functional.** `template.json:15-22` now points to the actual REST admin entry artifacts instead of deleted tRPC/Home placeholders. `client/public/circles-admin-routes.json` is formatting-only. Documentation diffs are formatting plus the explicit cleanup scope; they do not alter database, role, privacy, or activation claims.

## Recorded verification evidence

I did not rerun the full checks. The completed credential-stripped evidence at `checks/results.json` records exit code `0` for TypeScript, Vitest, build, PostgreSQL rehearsal, runtime-boundary, executor-sealing, and whitespace stages. `checks/tests.log` records **46 test files / 347 tests passed**; `format-after.log` records `format:check` passing. The build log’s Vite notice concerning the non-module `/api/platform/config.js` script is not introduced by this cleanup: `client/index.html:23` is unchanged, the plugin still emits the asset, and the recorded build completed successfully.

**Blocker status: none.**
