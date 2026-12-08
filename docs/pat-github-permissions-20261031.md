**Author:** Grok.

# Circles Admin: Supabase PAT health and GitHub synchronization permissions

**Checked:** 31 October 2026

> Historical diagnostic archived on 23 November 2026. The results and recommendations below describe the October check, not current credentials or permissions. No new health or permission test was performed when this file was archived. Verify the current endpoint-specific permission requirements before configuring repository-level or environment-level synchronization.

## Supabase Management API health check

The read-only request to `GET /v1/projects/{ref}` for the authorized Circles project returned **HTTP 401**.

This is an authentication failure. It does not establish a project status or database-health state. The check did not expose, log, or retain the response body, any credential, a connection string, or account data. It was not retried.

Supabase documents that this endpoint needs a scoped token with `project_admin_read`; Management API calls must use a bearer access token over HTTPS. [1] [2]

**Required action:** revoke the current PAT because it was exposed in chat, then issue a new scoped PAT restricted to the Circles project with only `project_admin_read` for project health. Store it in the approved secret manager rather than in the repository, GitHub Actions, shell history, or chat. A successful project-status response is only service health; it is not catalog, RLS, runtime-secret, or production-deployment readiness.

## GitHub permission check

The current GitHub identity has repository admin/push access and can list environments. Repository source synchronization therefore works.

The GitHub Actions administration endpoints returned these results:

- Repository environments: authorized for listing.
- Repository Actions variables: **HTTP 403**.
- Repository Actions secrets: **HTTP 403**.

The missing permissions are the repository-level **Variables: read and write** and **Secrets: read and write** permissions. The current token cannot be upgraded from this session. For a fine-grained personal access token, create or replace the token under GitHub Settings → Developer settings → Personal access tokens → Fine-grained tokens; select only `mattwms76/Circles-Admin`, use a finite expiry, then add precisely those two permissions. GitHub lists `actions_variables` and `secrets` as separate fine-grained repository permissions. [3]

If protected deployment environments must be created or updated later, add **Environments: read and write** to the separate deployment-administration token or reconnect the GitHub App/connector with that permission. Do not add it merely to synchronize repository variables and secrets. Private-repository environment protection capabilities also depend on the GitHub plan. [4]

If the current `ghu_` connector identity is GitHub App/OAuth-backed rather than a user-managed PAT, reconnect or reauthorize that connector with the same minimum permissions. Do not replace it with a broad classic `repo` token unless a necessary API endpoint cannot support the fine-grained model.

## Safe synchronization design

Use two identities with separate roles:

1. The existing validation-only workflow keeps `contents: read`, no secret references, no OIDC write privilege, no deployment, and no publication.
2. A separately approved deployment synchronizer may receive only **Variables: read/write** and **Secrets: read/write** for this one repository. It should write values to a named protected environment and never print values. Add **Environments: read/write** only when that synchronizer manages the environment object itself.

No GitHub environment, Actions variable, secret, connector, runtime secret, or deployment was changed by this check.

## References

[1]: https://supabase.com/docs/reference/api/v1-get-project "Supabase Get Project Management API reference"
[2]: https://supabase.com/docs/reference/api/introduction "Supabase Management API authentication"
[3]: https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens "GitHub fine-grained personal access token permissions"
[4]: https://docs.github.com/en/rest/deployments/environments "GitHub deployment environments REST API"
