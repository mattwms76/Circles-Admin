**Author:** Grok.

# Supabase administrator security validation

Validated on 24 October 2026 against the standalone Circles Admin working source. No production credential, source record, Supabase account or browser/device sign-in was used for these checks.

| Check                             | Evidence                                | Boundary                                                                                                                                                                            |
| --------------------------------- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript                        | `pnpm check` passed                     | Source/type validation, not native/browser proof                                                                                                                                    |
| Unit, rendering and HTTP security | `pnpm test`: 18 files, 134 tests passed | Provider validation uses mocked trusted-endpoint responses; real MFA login remains unverified                                                                                       |
| Production artifact               | `pnpm build` passed                     | Compilation only; not publication                                                                                                                                                   |
| Original control plane            | 12 real PostgreSQL checks passed        | Synthetic isolated data, including immutable audit and retired stream overlay rejection                                                                                             |
| Native source parity              | 14 checks passed                        | Exact captured UTF-8 mobile fixture; lease-first force-end/heartbeat test verifies actual blocking, convergence and cleanup                                                         |
| Supabase-shaped Auth/RLS          | 11 checks passed                        | Explicit mapping, nullable normal provider expiry, AAL1/ban/deletion/unlinked denial, session/provider revocation, no downgrade, account deletion and original mobile-policy access |
| Optional mobile reader            | 3 checks passed                         | Exactly five keys, no raw table/API access, shared-row toggle serialization, malformed-state denial; prepared separately, not activated                                             |

The PostgreSQL 16 cluster has a private Unix socket and no TCP listener. Its non-superuser `postgres` owner matches the verified Supabase capabilities: CREATEROLE/BYPASSRLS with managed-auth schema usage that it **cannot delegate**. The `auth` schema is owned by a separate fixture `supabase_admin`. A separate Auth-owner connection simulates provider bans/logout/deletion; no real Auth accounts or JWT signing secret are available. API-role access is modeled with SET ROLE, not production role-login changes.

The exact four-source transaction bundle was used for the final rehearsal:

```sh
python3 scripts/build-security-bundle.py
REHEARSE_SECURITY_BUNDLE=1 REHEARSE_FEATURE_READER=1 bash scripts/rehearse-admin.sh
```

`docs/supabase-security-bundle.json` identifies the exact bundle/source hashes. The optional reader is installed only in the synthetic cluster after the security bundle; it is **not** part of the proposed live security migration.

Actual live metadata inspection confirms all 27 mobile tables already have RLS, `circles_admin` has zero tables, the installer can read/reference Auth metadata, and its auth schema USAGE is nongrantable. Live inspection selected metadata only, not production user records. Production migration approval, restricted database credentials, reviewed operator/Auth UUID mapping, actual TOTP/cookie sign-in and Supabase PostgreSQL 17/runtime verification remain pending.
