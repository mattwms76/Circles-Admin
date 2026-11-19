# Circles Admin — open work

Only what is still open. The full history (every completed item, with dates and
evidence) is kept in [docs/archive/TODO-history.md](docs/archive/TODO-history.md); nothing
was deleted.

## Waiting on Matthew

- **Migration `0009` (RESTRICT).** Left exactly as it is until you decide.
- **`membership.remove` of a member whose age space does not match the circle's.**
  Currently refused in both the server and the database (fail-closed). Removing such a
  member is arguably the right fix; say if you want it allowed.
- **Per-person Teen/Adult checks and reactor/commenter/viewer/follower count splits.**
  Not possible with the current runtime visibility; see
  [docs/age-space-separation.md](docs/age-space-separation.md) for what would unlock them.

## Deployment and activation (all need an explicit go-ahead)

- A staging or production deployment workflow (provider and target, protected approval
  model, dedicated runtime secret, approved HTTPS origin/TLS, fresh owner-authorised
  readiness evidence, real-account acceptance). An RC tag or CI artifact is not approval.
- Production activation: dedicated PostgreSQL credentials, applied migration, explicitly
  provisioned operator roles, mobile enforcement integration, real-account verification.
- Applying the reviewed Supabase changes only after approval of the exact SQL bundle.
- Prepared-draft execution (needs exact-payload approval and current owner/catalog checks).
- First-owner/link/MFA enrolment and real app-bound session checks.

## CI

- `.github/workflows` cannot be pushed with the current token. The proposed PostgreSQL
  rehearsal job is in [docs/proposed-ci-rehearse-postgres.yml](docs/proposed-ci-rehearse-postgres.yml).

## Database review items

- Covering-FK index candidates, bounded review of unused-index notices and the publish
  receipt primary-key proposal (see the archived security/index reviews in
  [docs/archive/](docs/archive/)).
