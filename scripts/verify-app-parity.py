#!/usr/bin/env python3
# Author: Grok
"""Verify pinned app contract and full admin regressions without production credentials."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys

parser = argparse.ArgumentParser()
parser.add_argument('--app', required=True, help='Clean accepted app checkout; inspected, never executed or changed')
parser.add_argument('--output', required=True)
args = parser.parse_args()
root = Path(__file__).resolve().parent.parent
app = Path(args.app).resolve(strict=True)
output = Path(args.output).resolve()
output.mkdir(parents=True, exist_ok=True)
env = {key: value for key, value in os.environ.items() if not re.search(r'DATABASE|DSN|SUPABASE|JWT|OAUTH|API_KEY|SECRET|TOKEN|STRIPE|AWS|AI_|PROJECT_ID', key, re.I)}
env['CI'] = '1'
result_file = output / 'source-contract.log'
with result_file.open('w') as stream:
    result = subprocess.run(['node', 'scripts/generate-app-parity-manifest.mjs', '--app', str(app), '--verify'], cwd=root, env=env, stdout=stream, stderr=subprocess.STDOUT, timeout=60)
if result.returncode:
    print('Pinned app contract differs. Review capability mapping before claiming source parity.', flush=True)
    sys.exit(result.returncode)
print('Pinned source contract verified; running complete admin and isolated database checks.', flush=True)
result = subprocess.run([sys.executable, 'scripts/verify-enhancements.py', str(output)], cwd=root, env=env, timeout=3600)
summary = {'pinned_app_checkout': str(app), 'source_contract_verified': True, 'admin_verifier_exit': result.returncode, 'real_provider_or_account_tested': False, 'production_database_modified': False, 'publication_attempted': False}
(output / 'parity-verification.json').write_text(json.dumps(summary, indent=2) + '\n')
sys.exit(result.returncode)
