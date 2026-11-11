# Prepared security successors — not installed

These files are review artifacts, not automatically applied migrations. Server startup, the historical installer and the Drizzle journal do not execute them. The earlier approved native/index SQL remains unchanged and must not be replayed.

Target for a new exact-payload approval: Circles `vvclcsqletcxzoaayqzq`, PostgreSQL 17. Recommended order: `auth-intent.sql`, `authority-unscoped-read.sql`, `native-home-share-read.sql`, then fresh catalog/auth/authority/Home readiness and coordinated frontend/API release. Each file has its own guarded transaction; the set is not one all-or-nothing transaction. Stop after any refusal and investigate—do not remove guards or elevate roles.

| File                          | SHA-256                                                            |
| ----------------------------- | ------------------------------------------------------------------ |
| `auth-intent.sql`             | `8878a53e58f143241fca7793b5cd48e9bedff85d19dfe409b6a2aea9a14123e6` |
| `authority-unscoped-read.sql` | `bdfd5e6635e67559730d5142b21022dbc63f789db29243d4ca6fcd0f91b0db26` |
| `native-home-share-read.sql`  | `f7e58ae4e13b608038c5099efa1366088e3b26c7b3164c74fefb2b4c95e8e4c2` |

Auth requires the existing `postgres` owner to have SUPERUSER or BYPASSRLS and preserves FORCE RLS without new policies or raw runtime table grants. It was tested with NOSUPERUSER BYPASSRLS. Authority requires the existing admin schema owner and sealed runtime. Home needs an already privileged migration principal to assign its helper to the sealed native executor; the normal catalog diagnostics principal cannot SET that executor and is not superuser. No role grant/elevation is proposed to bypass this requirement.

New auth issuance and unscoped reads are fail-closed pending installation. Unsafe/missing Home enrichment is omitted without disabling unrelated native writes. Canceled intention tombstones are retained; no unattended cleanup or retention automation was added.

For effects, local proof, deployment prerequisites and recovery boundaries, see `../../docs/outstanding-security-remediation-20261111.md` and the consolidated review-bundle receipts. No real accounts or production fixture rows were created for verification.
