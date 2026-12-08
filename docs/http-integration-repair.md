**Author:** Grok.

# HTTP integration repair — 2026-10-27

## Scope and non-changes

This repair is limited to:

- `server/_core/http-security.ts`
- `server/_core/rate-limit.ts`
- `server/_core/http-security.test.ts`
- `server/_core/oauth.ts`

It does not modify `server/admin/routes.ts`, `server/_core/index.ts`, database schema or SQL, dependencies, Git state, live providers, or services. Existing Cloud Preview compatibility is preserved: the production CSP still uses `frame-ancestors *` and does not add `X-Frame-Options`.

## CSP UI compatibility

The production policy now has:

```text
style-src 'self' https://fonts.googleapis.com
style-src-attr 'unsafe-inline'
script-src 'self' 'nonce-…'
script-src-attr 'none'
```

`style-src-attr 'unsafe-inline'` is deliberately the narrow exception required for React-rendered `style="…"` attributes used by the current UI and dynamic components (including Recharts/Radix-adjacent composition). It does **not** add `unsafe-inline` to `style-src`, so injected `<style>` elements remain restricted to same-origin external styles or a future explicitly reviewed nonce/hash policy. Scripts remain protected by same-origin plus per-response nonce; inline script attributes, `unsafe-inline`, and `unsafe-eval` remain absent.

The focused production-header test renders actual React static markup containing `style="background-color:#123456"`, serves it under the production policy, and asserts both the emitted attribute and the exact `style-src-attr 'unsafe-inline'` directive. It also asserts the absence of script `unsafe-inline`, `unsafe-eval`, and style-element `unsafe-inline`.

Risk: allowing style attributes lets any successfully injected HTML apply CSS declarations. It does not authorize script execution. Continue to treat UI-derived CSS values as untrusted and do not widen this directive to `style-src 'unsafe-inline'` without a separately reviewed need.

## Auth admission work lease

`withAuthAdmissionWork<T>(res, task)` is exported from `server/_core/rate-limit.ts`.

```ts
await withAuthAdmissionWork(res, async () => {
  // Entire provider / verification / token chain.
  return await providerOperation();
});
```

Contract:

1. Call it directly around the complete admission-bound asynchronous chain, before an `await` that could leave provider work untracked.
2. The gate increments the active budget before the handler. The helper marks that response lease as active synchronously before `task` starts.
3. `finish`, `close`, `error`, and `aborted` release a lease only when no helper work has started. Therefore, a socket disconnect cannot free concurrent-admission capacity while the provider request continues independently.
4. The helper releases the lease exactly once in `finally` when its task resolves or rejects, including after a disconnected client. Routes not mounted behind the gate execute normally; the helper is a no-op wrapper there.
5. A malformed/header/CSRF rejection that calls no helper still releases normally from its completed/closed response lifecycle.

The OAuth callback wraps its entire provider exchange, identity lookup, and session-token creation chain with this helper while preserving existing state, redirect, token, and SSRF guards.

### Route-owned Supabase work

For the route-owned `/api/admin/supabase/session` handler, wrap the full independently running Supabase verification/exchange chain in the same helper, for example:

```ts
await withAuthAdmissionWork(res, async () => {
  return await supabaseVerificationAndSessionWork();
});
```

Do not wrap only response serialization, and do not release by polling or timer while the provider promise remains unresolved.

## Validation evidence

No provider calls or credentials were used. The deferred provider task in the integration test is local-only.

- `pnpm exec vitest run server/_core/http-security.test.ts server/admin/oauth-security.test.ts`
  - Passed: 2 files, 20 tests.
  - Includes real local HTTP client abort after a deferred task starts; a second request receives `429` until the deferred task resolves **and** until it rejects. In both cases the active lease reaches zero after settlement despite the closed response.
  - Includes malformed/no-work `400` rejection release, accepted-socket peer handling (no X-Forwarded-For trust), peer-map bound, OAuth state/redirect guards, and Cloud Preview CSP compatibility.
- `pnpm exec tsc --noEmit`
  - Passed.
- `pnpm exec prettier --check server/_core/http-security.ts server/_core/rate-limit.ts server/_core/oauth.ts server/_core/http-security.test.ts docs/http-integration-repair.md`
  - Passed after formatting.
- `git diff --check -- server/_core/http-security.ts server/_core/rate-limit.ts server/_core/oauth.ts server/_core/http-security.test.ts docs/http-integration-repair.md`
  - Passed.
