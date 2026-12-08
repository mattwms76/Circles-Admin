# Operator workflow extensions

Twelve additions that make day-to-day review faster and more consistent. None of them gives the console new authority over the Circles source, and none removes content automatically.

## What each one does

| #   | Feature                 | Where                                           | Boundary                                                                                                                                                                                                                                                 |
| --- | ----------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Operator notes          | Detail dialog of a user, circle, post or report | Append-only, shared, max 1000 characters and 200 per record. Owner, admin and moderator write; every role reads. Each note is audited without copying its text.                                                                                          |
| 2   | Strikes and history     | User detail                                     | Advisory counts from existing safety reports and the audit log over 365 days. It never selects the reporter and never suspends anyone.                                                                                                                   |
| 3   | Appeals second review   | Removed post detail                             | A second operator records `restore`, `keep` or `need_info`. One review per operator per post; reviews cannot be edited. **Advisory:** the mobile `moderationAppeals` table is outside the console read contract, so a review does not change the appeal. |
| 4   | Canned reasons          | Reason box of decision dialogs                  | Fills the box only; the operator can edit it. Managed in Settings by owner and admin. Max 20 active per decision kind.                                                                                                                                   |
| 5   | Related-report grouping | Reports page and the platform safety queue      | A view over the loaded rows, grouped by target. Changes nothing.                                                                                                                                                                                         |
| 6   | Watchlist               | Detail dialogs and Settings                     | A flag asking a human to look. Whole-word matching, lower-cased terms, max 200. Never hides, removes or reports.                                                                                                                                         |
| 7   | Reviewer workload       | Admin team                                      | Counts of claimed review cases per reviewer against the open-claim limit. Moving a case uses the existing review handoff controls, which apply their own limits.                                                                                         |
| 8   | Digest                  | Settings                                        | Aggregate counts only, sent to the existing alert webhook on request. No identities, no content.                                                                                                                                                         |
| 9   | Announcements           | Settings                                        | Owner only. Stored for the mobile app to read; see the [announcements contract](announcements-contract.md).                                                                                                                                              |
| 10  | Command palette         | Top bar button or Ctrl/Cmd + /                  | Navigates only. It offers only pages and actions the role could already reach. `circle 42` style jumps accept a numeric id only.                                                                                                                         |
| 11  | Preferences             | Sidebar, My preferences                         | Density, default safety-queue status and landing page. Per operator; never changes permissions.                                                                                                                                                          |
| 12  | Onboarding checklist    | Overview                                        | Role-specific first steps, ticked as you visit pages. Dismissible and private.                                                                                                                                                                           |

## Storage and migration 0014

Features 1, 3, 4, 6, 9 and 11 store data in `circles_admin` through the prepared migrations `drizzle/migrations/0014_admin_workflow_extensions.sql` and, after it, `0015_admin_workflow_advisor_followups.sql`. The source-appeal status reader is `drizzle/migrations/0016_admin_appeal_status_reader.sql`.

- The app never runs the migration; the database owner applies it. It was applied to the Circles Supabase project (`vvclcsqletcxzoaayqzq`) on 7 December 2026 as `circles_admin_workflow_extensions_20261207`, followed by `circles_admin_workflow_trigger_search_path_20261207`, which pins the append-only trigger function's `search_path` (the same pin is now in the file). Migration `0015_admin_workflow_advisor_followups.sql` followed the same day: it evaluates the operator setting once per statement in the workflow policies and indexes the operator foreign keys, as the performance advisor asked. It was applied as `circles_admin_workflow_advisor_followups_20261207` and `circles_admin_workflow_policy_subselect_20261207` (the second re-applies the same file in the form the advisor recognises). Checked afterwards in that database: all six tables have row-level security enabled and forced, runtime grants are limited to what the services use (announcements allow only `UPDATE (withdrawn_at)`), the announcements reader is executable by `circles_app_runtime` and not by `PUBLIC`, `anon` or `authenticated`, it returns `[]`, and the security advisor reports nothing from these objects.
- Every table has row-level security forced, grants limited to the operations the services use, and policies keyed to the signed-in operator and role. Notes and appeal reviews are append-only by trigger, even for the owner.
- Where the tables are missing, the live console shows these panels as unavailable rather than empty. The demo workspace keeps everything in the browser.
- To rehearse it against a disposable local PostgreSQL cluster (no configured database is touched): `pnpm check:db:workflow`. It applies the real base migration, applies 0014 twice, and asserts role gates, spoofing, append-only behaviour, uniqueness, grants and the announcements reader.

### Note identities

A note on a **report** is stored against the moderation case id, because the Reports page reads moderation cases in the live workspace. Report and moderation-case ids are therefore one id space in the notes table; a note is always addressed by the id the dialog shows.

## Scheduled digests

The console never schedules anything itself, so several replicas cannot send duplicates. To send a digest on a schedule, call the endpoint from an external scheduler with an authenticated owner or admin session:

`POST /api/admin/workflow/digest` with the usual `x-circles-admin: 1` header and a JSON body of `{}`.

The response says whether a webhook was configured and returns the text that was (or would be) sent. With no webhook configured nothing is sent and the preview is returned.

## Not done here

- The migration is applied only to the Circles project above. Any other database still needs it applied by its owner, and the live console has not yet been exercised end to end against it (the project has no provisioned operators).
- Digests need an external scheduler to run on a timetable.
- Appeal reviews are advisory. The console reads only the source appeal's status (pending, upheld, overturned, or none) through `circles_admin.read_post_appeal_status` and does not decide the appeal. Migration `0016_admin_appeal_status_reader.sql` installs that reader. It was applied to the Circles Supabase project on 8 December 2026 as `circles_admin_appeal_status_reader_20261208`. Any other database still needs it applied by its owner; until then the console reports the status as unavailable rather than as "no appeal".
- Reassigning a reviewer's case is done with the existing handoff controls, not a new endpoint.
