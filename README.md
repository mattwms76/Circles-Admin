# Circles Admin

A web console for the people who run [Circles](https://github.com/mattwms76/Circles): moderation, safety queues, platform oversight and an audit trail.

![Circles Admin Overview in the Demo workspace](docs/screenshots/overview.png)

<details>
<summary>More screenshots</summary>

![Reports queue](docs/screenshots/reports-queue.png)

![Community analytics](docs/screenshots/analytics.png)

![Audit log](docs/screenshots/audit-log.png)

</details>

_Screenshots show the Demo workspace, which uses made-up sample data in the browser. They contain no real member data and no connection to the Circles database._

There is no public deployment of Circles Admin. See [Getting started](#getting-started) to run it locally; the Demo workspace needs no credentials.

## What it is

Circles Admin is a standalone React and TypeScript console for the Circles mobile and web app. It runs on its own web origin with its own server, its own provisioned operator identities and multi-factor authentication. It keeps the coral-and-porcelain Circles brand, never signs in as a member, and does not change the mobile app's code.

It has two workspaces. **Demo** uses made-up, browser-local sample data and never reaches the Circles app. **Live** is a signed-in session against the real Circles database, and any page that cannot read the source says so rather than showing an empty list.

## Key features

The console has eleven pages: Overview, Users, Circles, Content, Reports, Live streams, Analytics, Admin team, Audit log, Settings, and Data & schema.

- **Safety and moderation.** A safety queue with waiting-time summaries, report triage, and keep or remove decisions on reported content. Removed content starts a 90-day hold.
- **Users and circles.** Look up members and circles, and, where the operator's role allows, act on them through a fixed set of reviewed operations, such as correcting a public profile, editing a circle's welcome text and rules, approving pending members, changing member or moderator roles, and forcing a live stream to end.
- **Roles.** Four operator roles: `owner` (everything, including managing operators), `admin`, `moderator` and `analyst` (read only). The server enforces the role on every action.
- **Audit log.** Every admin action is appended to an audit log that can be exported for a bounded period. Exporting it is itself audited.
- **Operator workflow tools.** Shared notes, saved reasons, watchlist flags, review handoffs, announcements, a command palette (Ctrl or Cmd + /) and saved views.
- **Sign-in and sessions.** Supabase email and password followed by authenticator (TOTP) verification. There is no self sign-up for operators. Sessions last at most 30 minutes, and the console signs out after 30 minutes of inactivity.

## Built with Grok

I (Matthew Williams) built Circles Admin mainly with Grok and Grok Build, with some work from Cursor Agent and from other tools the history still names, including Perplexity and Manus.

Most commits on `main` are authored by me, and many carry a `Co-authored-by: Grok` or `Co-authored-by: Grokbuild` trailer. Cursor Agent authored the other commits. Trailers also name Perplexity, Manus, Rhodie, Melody, Percy, Binx and dependabot, and some commits say they were generated with Skydive. A `.mailmap` file keeps my name consistent. Git history is the record; this section does not quote commit counts.

## How Grok was used

Grok Build agents wrote code via pull requests. I directed that work and reviewed it before it landed on `main`. Commits I authored often include `Co-authored-by: Grok` or `Co-authored-by: Grokbuild`. Pull requests on this repository were opened by me or by dependabot. Later commits on `main` are authored by Cursor Agent. Session notes are not in the repository (`.grok/` and `GROK.md` are gitignored).

### Work a reviewer can open

Grok for Builders asks for a public repository and links to the work. These are the public ones:

- Repository: https://github.com/mattwms76/Circles-Admin
- Project page, with Demo screenshots: https://mattwms76.github.io/Circles-Admin/
- Licence: all rights reserved, see [LICENSE](LICENSE). The source is published for viewing only. The Demo workspace runs with `pnpm dev` and needs no credentials.

There is no separate public session-log URL. `.grok/` and `GROK.md` stay gitignored. The pull requests on this repository are the build record.

## Tech stack

| Layer          | Technology                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------------- |
| Frontend       | React 19, TypeScript, Vite, Tailwind CSS 4, Wouter (routing), Recharts                                  |
| Server         | Node.js 22, Express                                                                                     |
| Database       | Supabase PostgreSQL, shared with the Circles app, through the dedicated `circles_admin_runtime` login   |
| Authentication | Supabase Auth (email and password) with TOTP multi-factor authentication                                |
| Tooling        | pnpm, Vitest, Python test suites, Prettier, Docker (non-root image), GitHub Actions security validation |

## Architecture

```
Circles app (iOS / Android / web)          Circles Admin console (web)
        │                                          │
        ▼                                          ▼
Circles API                              Admin Express server + React client
        │  circles_app_login                       │  circles_admin_runtime
        └──────────────┬───────────────────────────┘
                       ▼
        Supabase PostgreSQL
        circles_app schema    – members, circles, posts, reports, live streams
        circles_admin schema  – operators, audit log, settings, announcements
```

- The app and the console are separate deployments with separate application identities, signing secrets, database logins and approved origins.
- The console connects with its own restricted database login and never uses the app's login, the schema owner or a Supabase service-role key.
- The Circles app reads platform settings and announcements from the `circles_admin` schema through dedicated read-only database functions.
- Private member data, such as direct messages, session payloads and signalling, is not exposed to operators, or only as narrow aggregates.

## Getting started

Requirements: Node.js 22.23.4 or later and pinned pnpm 12.26.0, as declared in `package.json`. The container image is Node.js 22.23.4. Node.js 22.14.0 cannot launch that pnpm release.

```sh
git clone https://github.com/mattwms76/Circles-Admin.git
cd Circles-Admin
pnpm install --frozen-lockfile
pnpm dev
```

The frontend and the Express server share port 3000. For production, run `pnpm build` and then `pnpm start`. The Docker image honours `PORT`.

Live mode needs a configured `CIRCLES_ADMIN_DATABASE_URL` and a provisioned operator. Without them you can still explore the Demo workspace.

### Checks

```sh
pnpm check:all      # strict TypeScript for source, tests and scripts
pnpm test:all       # Vitest and Python regression suites
pnpm format:check
pnpm build
```

The GitHub Actions "Security validation" workflow runs source and container policy checks, and a separate job runs synthetic PostgreSQL 17 database contract tests.

## Project status

Circles Admin is in active development. The repository states that **the console is not operationally certified**: first-owner provisioning, a real MFA-backed admin session and deployment checks are still open, and some write actions stay disabled until the server reports the source-write contract as ready.

## Documentation

- [Documentation guide](docs/README.md)
- [Operator guide](docs/operator-guide.md): day-to-day use, roles and pages
- [App/admin parity](docs/app-admin-parity.md)
- [Deployment runbook](docs/admin-deployment-runbook.md)
- [Production activation](docs/production-activation.md)
- [Security policy](SECURITY.md)

## Licence

All rights reserved. The source is published for viewing only. See [LICENSE](LICENSE).
