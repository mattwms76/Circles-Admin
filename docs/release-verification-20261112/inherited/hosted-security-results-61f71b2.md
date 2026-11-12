# Circles Admin hosted security results — 12 November 2026

Commit `61f71b239f1bbe54f89c59af82d725fc5fa1b990` was pushed to `mattwms76/Circles-Admin`, branch `fix/admin-security-outstanding`. The **Security validation workflow passed** on that exact source SHA. No merge into `main`, registry publication or production deployment was performed.

[View successful hosted run 43179916490](https://github.com/mattwms76/Circles-Admin/actions/runs/43179916490). The validation job `131053117990` completed in **4 minutes 44 seconds**. GitHub run/job API responses and job logs confirm successful completion; ANSI/caret formatting was normalized offline for receipt parsing, without rerunning CI.

## Completed hosted checks

All configured job steps succeeded:

- Frozen dependency installation, release-security policy and exact source/runtime evidence capture.
- All source, test and rehearsal-script TypeScript configurations.
- **930 Vitest tests across 74 files**, plus Python suites of five and 26 tests.
- Whole-source formatting, application build and isolated production-only dependency/runtime smoke.
- Full dependency audit with the workflow's zero-vulnerability gate.
- OCI image build with SBOM and max-level provenance; the workflow asserted attestation presence and descriptor integrity.
- Actual container checks for Node **22.23.4**, configured and observed non-root **UID 10001**, read-only root filesystem, network-disabled execution and service liveness.
- Isolated container/buildx cleanup and evidence upload.

The workflow contains no operating-system CVE scanner, real provider login, deployed application account checks or production native-record acceptance. Those were not executed and are not implied by the successful job. SBOM/provenance presence is not a claim of independently verified signed supply-chain attestations.

## Evidence and limitations

GitHub lists the unexpired artifact **security-validation-evidence**, ID `13925139817`, size **99,803,555 bytes**. Its API-reported archive digest is:

`sha256:c87bb47ca2eb9c821f52ba4d15841b76b9a37a1da74d6c3f3eec40d4d81ce191`

This is the remote artifact/archive digest, not an OCI deployment image digest. The source workflow retains this artifact for 14 days. It includes the full audit, source/runtime JSON, image metadata and OCI archive.

The full local artifact download was interrupted with **unexpected EOF**. No local archive checksum verification or local OCI reinspection is claimed. Successful hosted job steps, the exact source SHA, the downloaded job log and remote artifact metadata were independently captured. The artifact remains available from the GitHub run for authorized download. Preserve it before retention expires and verify the desired immutable image digest before approving deployment.

The available GitHub token cannot read check annotations (`403`), but it successfully reads the completed run, jobs, logs and artifact metadata. That permission limitation did not fail the security workflow.

## Status after this request

Source and hosted checks are complete. The database's last verified catalog state on **11 November** remains schema/native-write parity ready with no issues; auth-intent and authority SQL are installed. Home remains pending because the unchanged approved SQL requires an already privileged installer. No new database or provider check was represented as performed today.

The credential rotation plan is drafted, not executed. It covers coordinated replacement of the exposed database-owner credential and Management personal access token, protected secret destinations, affected consumers, bounded validation and recovery that never restores exposed secrets.

Production activation still requires the approved deployment resource/origin, dedicated restricted runtime secret configuration, an existing authorized operator and real provider/MFA/session/resource acceptance. Credential rotations, privileged Home installation, the Pro+ leaked-password protection decision, coordinated frontend/backend deployment and post-release observation remain explicit action/access gates.

Local source remains clean on `61f71b2`. The nine-slide remediation presentation records completed fixes, installed SQL, the passing hosted workflow, draft rotation sequence and deployment checklist without presenting them as a deployed release.
