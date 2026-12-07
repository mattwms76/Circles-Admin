# Security and advisor follow-ups, 7 December 2026

<!-- Author: Grok -->

Outcome of the Supabase advisor review and database check for the Circles project (`vvclcsqletcxzoaayqzq`). Each item says what was done and what still needs a person.

## 1. Leaked-password protection: needs a person

Supabase Auth currently has leaked-password protection off, and the project has an email-and-password account, so it applies. It is an Auth project setting and cannot be changed with SQL or with the tools this change had access to.

To turn it on: Supabase dashboard, Authentication, Sign In / Providers (Password settings), enable "Prevent use of leaked passwords". It checks new and changed passwords against HaveIBeenPwned and does not affect existing sessions.

## 2. `invite_preview`: confirmed

`public.invite_preview(invite_token text)` is an invoker wrapper around `private.invite_preview`, a `SECURITY DEFINER` function with an empty `search_path`. Anonymous callers can run it, which is what an invite link needs.

What it returns, only when the token exists and has not expired:

| Field         | Value                                                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `name`        | The circle name for a public circle or when the host enabled `preview_name`; otherwise the fixed text "A private circle". |
| `description` | The description for a public circle; otherwise the fixed text "Membership requires host approval."                        |
| `private`     | Whether the circle is private.                                                                                            |
| `expiresAt`   | When the invite expires.                                                                                                  |

It returns no circle id, member, owner or invite metadata. Tokens are two random UUIDs joined (about 244 bits), the invite is the primary key, and lifetime is capped at 30 days, so guessing a token is not practical. A wrong or expired token returns nothing. No change was needed. Throttling anonymous calls is a Supabase API-gateway concern, not something this schema can enforce.

## 3. First owner: needs a decision, not a script

`circles_admin.operators` is empty, so nobody can use the live console. Provisioning is deliberately one-shot: `provision_initial_owner` can run once, only from the schema-owner login, and a second call is permanently refused even after an owner is revoked. Because it cannot be undone, nobody should pick the person for you.

You need to decide four things:

1. The operator UUID (any new UUID).
2. The owner's display name and email.
3. The owner's existing app account: the `openId` of their row in `circles_app.users` (1 to 64 characters). The function refuses an `openId` that does not exist.
4. That no owner should already exist (the function also checks).

Then, as the schema-owner login (the same login that applied the migrations):

```sql
SELECT circles_admin.provision_initial_owner(
  'REPLACE-WITH-NEW-UUID'::uuid,
  'Display Name',
  'owner@example.com',
  'REPLACE-WITH-EXISTING-circles_app.users.openId'
);
```

Check afterwards: `SELECT id, name, role, status FROM circles_admin.operators;` should show one active owner. The owner then signs in through the console; there is no first-login-becomes-admin path. Other operators are added from the Admin team page by that owner. See the [production activation](production-activation.md) and [deployment runbook](admin-deployment-runbook.md) for the surrounding approvals.

## 4. `auth_rls_initplan`: fixed

All eight warnings were policies on the new workflow tables from 0014 (not older policies). They read the bound operator with `current_setting()` for every row. Migration `0015_admin_workflow_advisor_followups.sql` wraps the call in a scalar subquery so it is evaluated once per statement. The value is fixed for a transaction, so the meaning of each policy is unchanged. The local rehearsal still passes every role, spoofing and append-only check, and now also fails if a workflow policy evaluates `current_setting()` per row.

Applied to the Circles project and re-checked: the advisor no longer reports `auth_rls_initplan`.

## Other advisor items

| Item                                                                    | State                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Five unindexed foreign keys on the workflow tables                      | Fixed by 0015 (an index on each operator reference column).                                                                                                                                                                                                                                                                              |
| `circles_app.messageReactions` foreign key on `userId` without an index | Not changed. That table belongs to the mobile app's schema, which has its own migrations and pinned contract. Suggested for the app repository: `CREATE INDEX message_reactions_user_idx ON circles_app."messageReactions" ("userId");`                                                                                                  |
| `circles_app.userBlockCutoffs` has no primary key                       | Not changed, for the same reason. It already has a unique index on (`blockerId`, `blockedId`) over non-null columns, so the app repository can promote it with `ALTER TABLE circles_app."userBlockCutoffs" ADD PRIMARY KEY USING INDEX user_block_cutoffs_pair_unique;`                                                                  |
| 108 unused indexes                                                      | Not dropped. "Unused" only means no scans since statistics were last reset, on a project with little traffic. Dropping indexes now could slow real queries later. Review with `scripts/review-unused-indexes.py` after a representative period. The count rose from 103 because the five new foreign-key indexes have not been used yet. |
| `circles_retention.holds` has RLS and no policies                       | Intentional: client roles can read nothing.                                                                                                                                                                                                                                                                                              |
