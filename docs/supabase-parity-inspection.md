**Author:** Grok.

# Circles Supabase inspection

## Read-only evidence — 24 October 2026

Authorized project **Circles**, reference `vvclcsqletcxzoaayqzq`, region `eu-west-1`, PostgreSQL 17. Inspection used only bounded catalog metadata queries: table/column types, defaults, constraints, enums, indexes, policies, trigger/function definitions and database-role capabilities. No production application rows were read or altered, and no schemas/permissions were changed.

| Schema          | Tables | Scope                                                            |
| --------------- | -----: | ---------------------------------------------------------------- |
| `circles_app`   |     27 | **Selected** current mobile integer/Circles Admin model          |
| `public`        |     54 | Unselected alternate UUID/Supabase Auth model                    |
| `private`       |      5 | Unselected supporting model                                      |
| `circles_admin` |      0 | Proposed separate administrator control plane, not yet installed |

The current mobile source explicitly selects `circles_app`, `circles_app_runtime` and this project reference in `server/_core/postgres-config.mjs`. The user selected that model only. This source evidence does not prove every deployed native client is running the inspected revision.

The saved metadata snapshot includes both bounded constraint pages and is marked complete. Its selected contract has 183 columns, eight enums, 95 table constraints and 70 indexes. Metadata describes protected fields without exposing their values. The inspected message-author authorization trigger/function is reproduced only in the disposable fixture.

A fresh final metadata check confirms **UTF8**, 27 source tables, zero administrator tables and a **non-superuser** inspecting principal. Supabase `postgres` has verified `CREATEROLE`, `INHERIT` and `BYPASSRLS` capabilities; the rehearsal uses a separate non-bootstrap role with that shape. Native function installation therefore does not rely on impossible superuser-only ownership operations.

The model choice is resolved. See `mobile-schema-parity.md` for implemented coverage and evidence. Runtime credentials, approved live migration/role provisioning, real operator/account verification and any optional mobile desired-state consumer remain open. Metadata connector access is not a running application connection.
