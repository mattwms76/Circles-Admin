#!/usr/bin/env python3
"""Finite source checks; never contacts a production database or provider."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path('/tmp/circles-enhancement-verification')
OUTPUT.mkdir(parents=True, exist_ok=True)
env = {k: v for k, v in os.environ.items() if not re.search(r'DATABASE|DSN|SUPABASE|JWT|OAUTH|API_KEY|SECRET|TOKEN|STRIPE|AWS|OPENAI', k, re.I)}
env['CI'] = '1'
env['REHEARSE_SECURITY_BUNDLE'] = '1'
env['REHEARSE_FEATURE_READER'] = '1'
env['REHEARSE_ADMIN_ENHANCEMENTS'] = '1'
env['REHEARSE_PHASE01'] = '1'
env['REHEARSE_LEGACY_REPORT_RETIREMENT'] = '1'
env['REHEARSE_APP_BOUND_NATIVE'] = '1'
env['POSTGRES_BIN'] = os.environ.get('POSTGRES_BIN', '/usr/lib/postgresql/17/bin')
commands = [
    ('frozen-install', ['pnpm', 'install', '--frozen-lockfile']),
    ('typescript', ['pnpm', 'check']),
    ('tests', ['pnpm', 'test']),
    ('format', ['pnpm', 'format:check']),
    ('release-policy', ['node', 'scripts/check-release-security.mjs']),
    ('build', ['pnpm', 'build']),
    ('production-runtime', ['python3', 'scripts/verify-production-runtime.py', '--output', str(OUTPUT / 'production-runtime')]),
    ('postgres', ['bash', 'scripts/rehearse-admin.sh']),
    ('runtime-boundary', ['bash', 'scripts/rehearse-runtime-boundary.sh']),
    ('executor-sealing', ['bash', 'scripts/rehearse-executor-sealing.sh']),
    ('dependency-audit-full', ['pnpm', 'audit', '--json']),
    ('dependency-audit-production', ['pnpm', 'audit', '--prod', '--json']),
    ('whitespace', ['git', 'diff', '--check']),
]
results = []
for name, args in commands:
    print(f'Checking {name}...', flush=True)
    started = time.monotonic()
    log = OUTPUT / f'{name}.log'
    with log.open('w') as stream:
        try:
            result = subprocess.run(args, cwd=ROOT, env=env, stdout=stream, stderr=subprocess.STDOUT, timeout=600)
            code = result.returncode
        except subprocess.TimeoutExpired:
            code = 124
    results.append({'name': name, 'command': args, 'exit_code': code, 'seconds': round(time.monotonic() - started, 2), 'log': str(log)})
    (OUTPUT / 'results.json').write_text(json.dumps(results, indent=2) + '\n')
    print(f'{name}: exit {code}', flush=True)
print('Verification complete. Real-account/provider/native/production installation not tested.', flush=True)
sys.exit(0 if all(x['exit_code'] == 0 for x in results) else 1)
