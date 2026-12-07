#!/usr/bin/env python3
# Author: Grok
"""Finite current-FORCE49 → new binder → actual Admin HTTP/PG acceptance.

No DSN/URL/password/provider input; synthetic authentication seams only. Reuses
fixed PG17.11 owned lifecycle controls from the source rehearsal. Default unit
tests do not discover the dedicated .acceptance.ts suite.
"""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import signal
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
NODE = Path('/home/ubuntu/.nvm/versions/node/v22.23.4/bin/node')
spec = importlib.util.spec_from_file_location('source_rehearsal', ROOT/'scripts/rehearse-source-b22afaf8.py')
source = importlib.util.module_from_spec(spec)
spec.loader.exec_module(source)


def execute(output, inject_failure=None):
    harness = source.Rehearsal(output)
    if output.exists() or ROOT in output.parents or output in ROOT.parents:
        raise ValueError('Evidence output must be new and outside repository')
    if not str(output).startswith('/home/ubuntu/circles-cross-app/central-http/'):
        raise ValueError('Owned central HTTP evidence root required')
    if os.geteuid() == 0:
        raise ValueError('Unprivileged OS user required')
    for binary in ('postgres', 'initdb', 'pg_ctl', 'psql'):
        version = subprocess.run([str(source.BIN/binary), '--version'], env=harness.env, capture_output=True, check=True, timeout=10).stdout.decode().strip()
        if version != f'{binary} (PostgreSQL) 17.11':
            raise ValueError('Fixed PostgreSQL17.11 required')
    output.mkdir(parents=True, mode=0o700)
    harness.log = (output/'rehearsal.log').open('w')
    result = {'success': False, 'proof': 'actual local HTTP/routes/services/catalog/native SQL; explicit synthetic auth/provider issuance, not real MFA or native/deployment', 'steps': harness.steps, 'installerHashes': {}}
    try:
        fixture = ROOT/'fixtures/circles-source-b22afaf8-schema.sql'
        if hashlib.sha256(fixture.read_bytes()).hexdigest() != 'ef1d2d921e11b628f84183e708f778ab16cb6aa1124769e291f51092a1357b55':
            raise ValueError('Immutable source fixture hash mismatch')
        harness.start('central')
        if inject_failure == 'after-start':
            raise RuntimeError('Injected owned after-start failure')
        harness.sql('central', 'complete-current-FORCE49-source', file=fixture)
        # IMPORTANT: the source is already current and FORCE-RLS. Historical004
        # is not interposed, edited or reapplied; the new binder must accept it.
        for label, relative in [
            ('current-source-binding', 'integration/prepared-cross-app-20261205/000_current_source_binding.sql'),
            ('unchanged-handoff', 'drizzle/migrations/0004_admin_review_handoffs.sql'),
            ('unchanged-assignment', 'drizzle/migrations/0009_admin_review_assignment.sql'),
            ('unchanged-step-up-windows', 'drizzle/migrations/0010_admin_step_up_windows.sql'),
            ('unchanged-source-identity', 'drizzle/migrations/0012_admin_source_identity_boundary.sql'),
            ('unchanged-optional-soft-hold', 'integration/prepared-removal-hold-20261203/001_native_removal_hold.sql'),
            ('settings-reader-v2-current-owner', 'integration/prepared-cross-app-20261205/006_feature_settings_current_owner.sql'),
            ('account-safety', 'integration/prepared-cross-app-20261205/002_native_account_safety.sql'),
            ('post-takedown', 'integration/prepared-cross-app-20261205/003_native_post_takedown.sql'),
            ('restore-replay', 'integration/prepared-cross-app-20261205/004_native_restore_replay.sql'),
            ('retained-metrics', 'integration/prepared-cross-app-20261205/005_retained_metrics.sql'),
            ('actual49-operational-health', '../Circles/operations/migrations/0061_circles_source_actual49_operations.sql'),
        ]:
            path = ROOT/relative
            if not path.is_file() or path.is_symlink():
                raise ValueError('Expected local installer missing')
            result['installerHashes'][relative] = hashlib.sha256(path.read_bytes()).hexdigest()
            assembled = output/(label+'.sql')
            assembled.write_bytes(source.APPROVAL.encode()+path.read_bytes())
            harness.sql('central', label, file=assembled)
        harness.sql('central', 'combined-overlay-health-ready', query="DO $$ BEGIN IF NOT circles_ops.source_actual49_catalog_exact() THEN RAISE EXCEPTION 'combined operational catalog unavailable'; END IF; END $$;")
        if inject_failure == 'after-install':
            raise RuntimeError('Injected owned after-install failure')
        harness.env.update({
            'CIRCLES_CENTRAL_SOCKET': str(harness.clusters['central']['path']),
            'CIRCLES_CENTRAL_OWNER_PID': str(os.getpid()),
            'CIRCLES_CENTRAL_OUTPUT': str(output),
            'HOME': str(output/'home'),
            'PATH': str(NODE.parent)+':/usr/bin:/bin',
        })
        (output/'home').mkdir(mode=0o700)
        harness.run('actual-HTTP-Admin-PG17', [str(NODE), str(ROOT/'node_modules/vitest/vitest.mjs'), 'run', '--config', 'vitest.coordinated.config.ts', '--reporter=default', '--reporter=junit', '--outputFile.junit='+str(output/'junit.xml')], timeout=180)
        result['http'] = json.loads((output/'http-results.json').read_text())
        result['success'] = True
    except Exception as error:
        result['errorCategory'] = type(error).__name__
        result['failedStep'] = harness.steps[-1]['name'] if harness.steps else 'pre-start'
        raise
    finally:
        cleanup, errors = harness.cleanup()
        result['cleanup'] = cleanup
        result['cleanupErrors'] = errors
        if errors:
            result['success'] = False
        (output/'results.json').write_text(json.dumps(result, indent=2)+'\n')
        harness.log.close()
        if errors:
            raise RuntimeError('Owned cleanup failed; retained evidence')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--inject-failure', choices=['after-start', 'after-install'])
    args = parser.parse_args()
    try:
        execute(args.output, args.inject_failure)
    except Exception as error:
        print('Coordinated HTTP rehearsal failed:', type(error).__name__, file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    def interrupted(sig, _frame):
        raise InterruptedError(f'Owned HTTP rehearsal interrupted ({sig})')
    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, interrupted)
    sys.exit(main())
