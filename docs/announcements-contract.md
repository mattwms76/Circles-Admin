# Announcements contract for the mobile app

<!-- Author: Grok -->

The console can publish short announcements (for example a maintenance window). The console only **stores** them. Nothing is shown to Circles members until the mobile app reads them, and the mobile app does not read them yet. This document is the contract the app must follow.

## What the app calls

```sql
SELECT circles_admin.read_active_announcements();
```

- Defined in `drizzle/migrations/0014_admin_workflow_extensions.sql`; owned by the migration owner, `SECURITY DEFINER`, with a fixed `search_path`.
- Revoked from everyone and executable only by `circles_app_runtime` (the grant is skipped when that role does not exist yet).
- Returns one `jsonb` array of at most three objects, newest first. An empty array means there is nothing to show.

| Field      | Type                            | Meaning                                            |
| ---------- | ------------------------------- | -------------------------------------------------- |
| `id`       | uuid string                     | Stable identifier, usable to remember a dismissal. |
| `title`    | string (≤ 80)                   | One line, plain text.                              |
| `body`     | string (≤ 500)                  | Plain text. Render it as text; never as HTML.      |
| `severity` | `info`, `warning` or `critical` | Presentation hint only.                            |
| `startsAt` | ISO 8601 string                 | Already in effect when returned.                   |
| `endsAt`   | ISO 8601 string                 | Already in the future when returned.               |

Only announcements that have started, have not ended and have not been withdrawn are returned. The function exposes no author, no audit data and nothing about members.

## What the app must do

1. Call the function on launch and when returning to the foreground, not on a tight timer.
2. Treat any error, timeout or malformed value as "no announcements". A failed read must never block the app.
3. Render `title` and `body` as plain text.
4. Let the member dismiss an announcement locally by `id`. Dismissal is device-side only.

## Console side

- Only the `owner` role can publish or withdraw. Every active role can read the list.
- At most three announcements may be active or scheduled at once, each at most 90 days long, and the end must be in the future.
- Publishing and withdrawing are audited (`announcement.create`, `announcement.withdraw`). Announcements cannot be edited; withdraw and publish a new one.

## Status

Migration 0014 is applied to the Circles Supabase project, and `read_active_announcements()` is present there and currently returns `[]`. The mobile app has not been changed, so announcements published in a live console are stored but reach no one until the app makes this call.
