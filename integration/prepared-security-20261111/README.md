# Security successors — auth/authority installed; Home pending

These files are exact review artifacts, not automatically applied migrations. Server startup, the historical installer and the Drizzle journal do not execute them. The earlier approved native/index SQL and the installed auth/authority SQL must not be replayed.

Circles target is `vvclcsqletcxzoaayqzq`, PostgreSQL 17. Auth-intent and unscoped-read authority were separately approved and installed on 11 November 2026 as migrations `20261111183956` and `20261111184034`. Home's one approved attempt was refused before DDL by its unchanged privileged-installer guard; no Home migration was installed. The normal catalog diagnostics principal cannot SET the sealed executor, so Home remains pending with no retry unless an existing authorized privileged path and fresh exact preconditions are verified. Stop after any refusal; do not remove guards or elevate roles.

| File                          | SHA-256                                                            |
| ----------------------------- | ------------------------------------------------------------------ |
| `auth-intent.sql`             | `8878a53e58f143241fca7793b5cd48e9bedff85d19dfe409b6a2aea9a14123e6` |
| `authority-unscoped-read.sql` | `bdfd5e6635e67559730d5142b21022dbc63f789db29243d4ca6fcd0f91b0db26` |
| `native-home-share-read.sql`  | `f7e58ae4e13b608038c5099efa1366088e3b26c7b3164c74fefb2b4c95e8e4c2` |

Auth's reviewed installer requires the existing `postgres` owner to have SUPERUSER or BYPASSRLS and preserves FORCE RLS without new policies or raw runtime table grants. It was tested with NOSUPERUSER BYPASSRLS. Authority requires the existing admin schema owner and sealed runtime. Home needs an already privileged migration principal to assign its helper to the sealed native executor. No role grant/elevation is proposed to bypass this requirement; these historical installer prerequisites are not replay instructions.

The inherited 12 November ~08:45 UTC bounded catalog replay reports schema/native-write/auth-intent/authority readiness true, zero parity issues and Home false. Missing auth/authority still fails closed if future runtime/schema drift occurs, but they are not currently recorded as uninstalled. Unsafe/missing Home enrichment is omitted without disabling unrelated native writes. Canceled intention tombstones are retained; no unattended cleanup or retention automation was added. Catalog readiness is not deployed/provider/account acceptance, and this continuation did not refresh live catalogs or invoke production helpers.

For effects, local proof, deployment prerequisites and recovery boundaries, see `../../docs/outstanding-security-remediation-20261111.md`. The current exact-d79b13a hosted OCI/rescan and remaining rollout gates are preserved in `../../docs/release-verification-20261112/README.md`. No SQL bytes were changed or reapplied, and no real accounts or production fixture rows were created for verification.
