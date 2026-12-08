**Author:** Grok.

# Dated case: Circles audit on 27 October 2026

Use this as an example of reasoning, not live authority. Re-discover project IDs, source acceptance, exact approved migrations and current metadata before another run. Do not infer installation approval from this file.

## Source/database boundary

The separate console classified a selected 27-table/183-field mobile model. The installed admin bundle added eight forced-RLS control-plane tables plus 69 intentional source policies: 27 restrictive client-denial, 28 restricted-runtime readers, 13 sealed-executor permissive and one restrictive lock-only. The 27 original app-runtime policies remained, yielding 96 source policies. Complete field/constraint/index/enum/trigger/grant/policy comparisons—not count equality—established the observed matches.

Ordinary identity, consumer sessions/preferences/DMs and optional reader/handoff integrations were not console browsing or enrollment permissions. The ordinary server runtime intentionally used all-row policies with API actor/resource isolation; the audit did not replace that with guessed direct JWT RLS.

## Trigger-helper interpretation

`touch_updated_at()` was an invoker BEFORE UPDATE helper setting `NEW.updated_at := now()`. `reject_audit_mutation()` was an invoker statement trigger raising an exception for audit mutations. Both lacked a local path and had denied direct runtime/API EXECUTE. Runtime CREATE was denied on inspected application/public/private schemas. A narrow fixed `pg_catalog` path was a sensible hygiene proposal, not proof of definer escalation; the applied bundle remained immutable.

Private admin `auth_subjects`/`supabase_sessions` had ENABLE/FORCE RLS and zero caller policies/ACLs. Fixed postgres-owned helpers with an explicit path supplied permitted runtime behavior. Adding permissive policies to clear the no-policy advisor would have weakened that design.

## Twelve exact duplicate policy combinations

Ten tables—users, profiles, circles, memberships, posts, comments, reports, reactions, streams and liveViewers—had two runtime SELECT policies with `USING true`: `circles_admin_read_*` and `circles_admin_parity_read_*`. Retaining the reviewed parity-read family was a canonical-name candidate.

Audit SELECT had both `circles_admin_parity_audit_read` and `circles_admin_runtime_audit_select`, both true. Audit INSERT had both parity-append and runtime-insert names with the same EXISTS check for the inserted actor ID's active operator and matching declared role. Retaining the later runtime-audit family was a candidate.

The INSERT predicate verified the row's referenced active operator/declared role, not the logged-in caller by itself. Server session/current-actor binding stayed a separate required boundary. Preserve separate native-executor audit policies, restrictive anonymous denial, lock-only policies and audit immutability.

The review found no application literal dependency requiring a classifier/fixture change for those twelve removals, but legacy grant scripts could reintroduce them. A separately approved successor migration and deployment-order guard would be needed. Historical 69-addition/96-total receipts remain true for the earlier installation; a future comparator must recognize its explicit approved successor rather than rewrite history.

No speedup was measured. Ten true SELECT duplicates may cost little; duplicate EXISTS INSERT expressions are a better investigation target, not a proven doubled runtime cost.

## Advisor and data-cleanup interpretation

Nine unindexed child-side FKs, 98 unused-index notices, a publish receipt without PRIMARY KEY but with composite UNIQUE, twelve overlapping combinations and eleven source NOT VALID constraints were recorded. None was automatically repaired.

Parallel public/private models were not presumed abandoned; approximate tuple counts could not identify test/demo accounts or historical invalid rows. All content reads, deletion, DDL, grants, account/provider actions, maintenance and deployment remained out of scope.

## Tooling lessons

Anchor the actual newline-delimited untrusted-data block; introductory text can mention the same tag. Match constraint pretty-print mode; its additional parentheses are not drift. Normalize enum/role arrays safely; keep ordered enum values and quoted literal whitespace. Preserve each successful raw envelope and fix offline parsers without reissuing queries solely for output recovery.
