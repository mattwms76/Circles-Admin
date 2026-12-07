#!/usr/bin/env python3
# Author: Grok
"""Replay retained audit repros in an isolated source snapshot; never contact real services."""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import time

parser = argparse.ArgumentParser()
parser.add_argument('--stage', choices=['before', 'after'], required=True)
parser.add_argument('--output', required=True)
args = parser.parse_args()
repository = Path(__file__).resolve().parent.parent
retained = Path('/home/ubuntu/audits/circles-admin-debug-2026-10-26-1504')
output = Path(args.output).resolve() / args.stage
output.mkdir(parents=True, exist_ok=True)
source = output / 'source'
if source.exists():
    raise SystemExit('Refusing to overwrite an existing reproduction snapshot')
if args.stage == 'before':
    pinned = retained / 'source'
    subprocess.run(['git', '-C', str(pinned), 'archive', '--format=tar', 'HEAD'],
                   check=True, stdout=(output / 'source.tar').open('wb'))
    source.mkdir()
    subprocess.run(['tar', '-xf', str(output / 'source.tar'), '-C', str(source)], check=True)
    (output / 'source.tar').unlink()
else:
    source.mkdir()
    files = subprocess.check_output(['git', 'ls-files', '-co', '--exclude-standard'], cwd=repository, text=True).splitlines()
    for relative in sorted(set(files)):
        current = repository / relative
        if not current.is_file() or (current.name.startswith('.env') and current.name != '.env.example'):
            continue
        destination = source / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(current, destination)
(source / 'node_modules').symlink_to(repository / 'node_modules', target_is_directory=True)
repros = output / 'repros'
shutil.copytree(retained / 'repros', repros)

saved = source / 'server/admin/phase01-saved-repro.audit.test.ts'
saved_text = (repros / 'saved-source-ui-readiness-race/saved-source-ui-readiness-race.test.ts').read_text()
saved.write_text(saved_text.replace('"../../source/', '"' + str(source) + '/'))
audit = repros / 'audit-sessions-asof-microsecond-loss.ts'
if args.stage == 'after':
    content = audit.read_text()
    content = content.replace('if (sql === "SELECT now() AS as_of")', 'if (/\\bas_of\\b/.test(sql) && !sql.includes("FROM circles_admin.audit"))')
    start = content.index('  if (\n    observedAsOf !== "2026-10-06T12:00:00.123Z"')
    end = content.index('\n  }', start) + len('\n  }')
    content = content[:start] + '''  if (observedAsOf !== expectedDatabaseClock || observedBound !== expectedDatabaseClock) {
    throw new Error("Audit boundary regression: canonical microseconds were not preserved");
  }''' + content[end:]
    audit.write_text(content)

clean_environment = {key: value for key, value in os.environ.items()
                     if not re.search(r'DATABASE|DSN|SUPABASE|JWT|OAUTH|API_KEY|SECRET|TOKEN|STRIPE|AWS|AI_|PROJECT_ID', key, re.I)}
clean_environment['CI'] = '1'
commands = [
    ('saved-readiness-and-whitespace', ['pnpm', 'exec', 'vitest', 'run', str(saved)]),
    ('audit-asof-microseconds', ['pnpm', 'exec', 'tsx', str(audit)]),
    ('compact-navigation-focus', ['pnpm', 'exec', 'vitest', 'run', '--config', str(repros / 'navigation-accessibility-vitest.config.ts')]),
]
results = []
try:
    for name, command in commands:
        print(f'{args.stage}: {name}', flush=True)
        started = time.monotonic()
        log = output / f'{name}.log'
        with log.open('w') as stream:
            try:
                result = subprocess.run(command, cwd=source, env=clean_environment, stdout=stream,
                                        stderr=subprocess.STDOUT, timeout=120)
                code = result.returncode
            except subprocess.TimeoutExpired:
                code = 124
        text = log.read_text()
        if name == 'saved-readiness-and-whitespace':
            expected = code == 0 and '2 passed' in text
            interpretation = 'Both deferred Phase 2 defects remain reproduced with stubbed successful data responses.'
        elif name == 'compact-navigation-focus':
            expected = code == 1 and 'Object.is equality' in text and '1 failed' in text
            interpretation = 'Deferred Phase 3 focus assertion still fails as expected; no production browser proof.'
        else:
            expected = code == 0 and ('"precisionLost": true' if args.stage == 'before' else '"precisionLost": false') in text
            interpretation = 'Original omission reproduced.' if args.stage == 'before' else 'Phase 1 regression passes with exact .123789Z response/predicate.'
        results.append({'group': name, 'exit_code': code, 'expected_outcome_observed': expected,
                        'interpretation': interpretation, 'seconds': round(time.monotonic() - started, 2), 'log': str(log)})
        (output / 'results.json').write_text(json.dumps(results, indent=2) + '\n')
        print(f'{name}: exit={code}, expected={expected}', flush=True)
finally:
    saved.unlink(missing_ok=True)
print('Four edge cases replayed. Remaining Phase 2/3 bug assertions are expected evidence, not suite success.', flush=True)
raise SystemExit(0 if all(x['expected_outcome_observed'] for x in results) else 1)
