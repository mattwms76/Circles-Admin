**Author:** Grok.

# Operator guide

This guide is for people who use the console day to day. It describes what the console does today. It does not approve a deployment, install SQL or activate production; see [Production activation](production-activation.md) for that.

## Demo and live workspaces

- **Demo** is a sample workspace with made-up people and content. Nothing you do there reaches the Circles app, and it signs no one out.
- **Live** is a signed-in session against the real source. Pages that cannot read the source say so. An unavailable queue is never shown as an empty queue.
- Native writes (suspend, verification badge, circle pause, profile and circle text, pin and clear, membership changes, moderation resolve, stream force-end, post restore) stay off until the server reports its source-write contract as ready. If an action is disabled, the reason is shown beside it.

## Roles

| Role        | What it can do                                                                                |
| ----------- | --------------------------------------------------------------------------------------------- |
| `owner`     | Everything, including managing operators.                                                     |
| `admin`     | Everything except managing operators. This includes settings, user actions and circle status. |
| `moderator` | Moderation and content actions. Not settings, user actions, circle status or operators.       |
| `analyst`   | Read only. No actions.                                                                        |

The role rules live in `canAct` in `shared/admin.ts`; the server enforces them again on every action.

## Pages

| Page          | Use it to                                                                                         |
| ------------- | ------------------------------------------------------------------------------------------------- |
| Overview      | See platform safety reports and retained measurements for the community.                          |
| Users         | Look up members and, where your role allows, act on an account.                                   |
| Circles       | Review circles, their rules and status.                                                           |
| Content       | Review posts and 24 hour stories. Removal starts a 90 day hold.                                   |
| Reports       | Triage the moderation queue. Bulk actions are limited to reversible decisions.                    |
| Live streams  | See live streams and, where allowed, force one to end.                                            |
| Analytics     | Read retained measurements.                                                                       |
| Admin team    | Manage operators (owner only) and review operator sessions.                                       |
| Audit log     | Read the append-only record of admin actions and export it for a bounded period.                  |
| Settings      | Change feature settings and the report threshold, which the mobile app must read to enforce them. |
| Data & schema | Browse source projections and schema diagnostics.                                                 |

## Working the safety queue

1. Open **Overview** and choose the **Open** status.
2. Read the waiting-time summary. It covers only the page you are looking at, so page through the queue to see older reports. A warning appears when a report on the page has waited 3 days or longer.
3. Reporter identities are never loaded.
4. A report with no readable date is counted separately and never treated as new.

## Working faster

- **Notes** on a user, circle, post or report are shared with every operator and cannot be edited or deleted.
- **Saved reasons** appear above the reason box in decision dialogs. They only fill the box; you can edit the text before confirming.
- **Watchlist** flags are a prompt to look closer. Nothing is removed automatically.
- **Command palette**: press Ctrl or Cmd + / (or use the Command button) to go to a page. Typing `circle 42` jumps to that record.
- **My preferences** (sidebar) sets density, the default safety-queue status and the page the console opens on.
- Appeal and strike information is advisory: it informs a decision but does not change an appeal or an account.

See [Workflow extensions](workflow-extensions.md) for the full list and limits.

## Sessions

- Live sessions expire server-side; a Supabase-authenticated session lasts at most 30 minutes.
- After 30 minutes without a key press, pointer movement, scroll or touch, the console warns you for a minute and then signs you out. Any input during the warning keeps you signed in.
- Signing out clears the local workspace even if the server cannot confirm revocation. The console tells you when it could not.

## What is recorded

- Every admin action is appended to the audit log. Exporting the audit log is itself audited.
- Changes to operators and settings also emit a structured alert line, and optionally a webhook, so the deployment's log pipeline can route them.
- Saved views never grant access. A view you cannot load with your current role stays unavailable.
