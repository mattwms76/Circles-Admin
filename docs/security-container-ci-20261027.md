**Author:** Grok.

# Container and CI security controls — 2026-10-27

The production Dockerfile uses the official Docker Hub multi-platform index for `node:22-bookworm-slim`, pinned as `node:22-bookworm-slim@sha256:de170b39439eb0e5a3444ad7d60b015614a381e10fecae2e30ec9e735122f38d`. The registry returned this OCI index digest on 2026-10-27. Its Linux amd64 entry was `sha256:ea11b74b986d520137cdef9a5346e447a00f275ecc4abc0055b7151226231e09` and its Linux arm64/v8 entry was `sha256:ceb43e5c219139035fb742900629e4abed89fe0997f7c03250c499e1f2710c9e`.

All four Docker stages use that same index digest. Build dependencies and runtime dependencies install from `pnpm-lock.yaml` with `--frozen-lockfile`. The final image copies only production `node_modules` and the compiled `dist` directory, which includes the application certificate bundle. Its artifacts are copied with UID/GID `10001`, and the server runs as that fixed non-root identity. It keeps the existing `PORT` default of 3000 and checks `/api/health`; image build inputs do not consume database configuration.

The versioned GitHub Actions workflow validates only. Its default and job permissions are `contents: read`, it has no secret reference, and it contains no deployment or publication step. It performs frozen installation, configuration validation, type checking, credential-free tests, format checking, build, and a full dependency audit. It then writes a local OCI layout with BuildKit SBOM and provenance attestations, validates the presence of SPDX and SLSA provenance predicates, and retains the resulting audit/image evidence as a short-lived workflow artifact. The workflow runs for pull requests targeting `main`, pushes to `main`, explicit `v*-rc.*` release-candidate tags, or `workflow_dispatch`; none of these paths deploys.

## Digest refresh procedure

1. Before changing the base, query Docker Hub's Registry HTTP API for the intended official `library/node` tag and request an OCI image index. Record the `Docker-Content-Digest` header and confirm that it represents both required Linux amd64 and arm64 entries. Do not copy a digest from a blog post, mutable tag display, or an unreviewed mirror.
2. Update every `FROM` reference together with the expected digest in `scripts/check-release-security.mjs`. Update the resolved index and platform evidence in this document in the same reviewed change.
3. Check the action-tag to commit mappings against the official GitHub API before changing an action pin. Keep action uses at full 40-character commit SHAs and record the release tag in the trailing comment.
4. On an approved runner with a Docker daemon, run the versioned workflow or equivalent checks. Review the frozen install, test, format, build, full-audit, OCI SBOM/provenance assertions, effective UID, health behavior, and writable-path compatibility before enabling the new digest for any release.
5. Treat a source-level digest update and CI configuration pass as preparation only. A container build, runtime UID check, deployment compatibility review, and approved release remain separate gates.

**References**

[1]: https://docs.docker.com/reference/api/registry/latest/ "Docker Registry HTTP API V2"
[2]: https://docs.github.com/actions/security-for-github-actions/security-guides/security-hardening-your-deployments "GitHub Actions security hardening"
