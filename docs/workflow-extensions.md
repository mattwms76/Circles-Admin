# Operator workflow extensions

<!-- Author: Grok -->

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

Features 1, 3, 4, 6, 9 and 11 store data in `circles_admin` through the prepared migration `drizzle/migrations/0014_admin_workflow_extensions.sql`.

- The migration is **prepared, not applied.** The app never runs it. The database owner applies it, and no database has had it applied.
- Every table has row-level security forced, grants limited to the operations the services use, and policies keyed to the signed-in operator and role. Notes and appeal reviews are append-only by trigger, even for the owner.
- Until it is applied, the live console shows these panels as unavailable rather than empty. The demo workspace keeps everything in the browser.
- To rehearse it against a disposable local PostgreSQL cluster (no configured database is touched): `pnpm check:db:workflow`. It applies the real base migration, applies 0014 twice, and asserts role gates, spoofing, append-only behaviour, uniqueness, grants and the announcements reader.

### Note identities

A note on a **report** is stored against the moderation case id, because the Reports page reads moderation cases in the live workspace. Report and moderation-case ids are therefore one id space in the notes table; a note is always addressed by the id the dialog shows.

## Scheduled digests

The console never schedules anything itself, so several replicas cannot send duplicates. To send a digest on a schedule, call the endpoint from an external scheduler with an authenticated owner or admin session:

`POST /api/admin/workflow/digest` with the usual `x-circles-admin: 1` header and a JSON body of `{}`.

The response says whether a webhook was configured and returns the text that was (or would be) sent. With no webhook configured nothing is sent and the preview is returned.

## Not done here

- The migration is not applied to any real database.
- The mobile app does not yet read announcements.
- Digests need an external scheduler to run on a timetable.
- Appeal reviews are advisory and do not change the appeal.
- Reassigning a reviewer's case is done with the existing handoff controls, not a new endpoint.
