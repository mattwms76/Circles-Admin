#!/usr/bin/env python3
# Author: Grok
"""Compare selected catalog definitions only. No SQL, network or application rows."""
import argparse
from collections import Counter
import json
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument('--input', required=True, help='Decoded catalog metadata array')
parser.add_argument('--output', required=True)
args = parser.parse_args()
root = Path(__file__).resolve().parent.parent
snapshot = json.loads((root / 'docs/supabase-schema-snapshot.json').read_text())
rows = json.loads(Path(args.input).read_text())
if not isinstance(rows, list) or any(set(row) != {'kind', 'object_name', 'definition'} for row in rows):
    raise ValueError('Expected only a bounded catalog definition array')
actual = {(row['kind'], row['object_name']): row['definition'] for row in rows}
if len(actual) != len(rows):
    raise ValueError('Duplicate catalog definitions')
expected = {}
for enum in snapshot['enums']:
    if enum['schema_name'] == 'circles_app':
        expected['enum', 'circles_app.' + enum['type_name']] = enum['values']
for constraint in snapshot['constraints']:
    if constraint['schema_name'] == 'circles_app':
        expected['constraint', constraint['table_name'] + '.' + constraint['constraint_name']] = constraint['definition']
for index in snapshot['indexes']:
    expected['index', index['table_name'] + '.' + index['index_name']] = index['definition']
for table in snapshot['tables']:
    if table['table_schema'] == 'circles_app':
        expected['rls', table['table_name']] = {'enabled': table['rls_enabled'], 'forced': table['rls_forced']}
commands = {'ALL': '*', 'SELECT': 'r', 'INSERT': 'a', 'UPDATE': 'w', 'DELETE': 'd'}
for policy in snapshot['policies']:
    if policy['schemaname'] != 'circles_app':
        continue
    roles = policy['roles']
    if isinstance(roles, str):
        roles = [role.strip('"') for role in roles.strip('{}').split(',') if role]
    expected['policy', policy['tablename'] + '.' + policy['policyname']] = {
        'command': commands[policy['cmd']],
        'permissive': policy['permissive'] == 'PERMISSIVE',
        'roles': sorted('PUBLIC' if role.lower() == 'public' else role for role in roles),
        'using': policy['qual'],
        'check': policy['with_check'],
    }
missing = [{'kind': kind, 'object': name} for kind, name in sorted(expected.keys() - actual.keys())]
added = [{'kind': kind, 'object': name} for kind, name in sorted(actual.keys() - expected.keys())]
changed = [
    {'kind': kind, 'object': name, 'captured': expected[kind, name], 'current': actual[kind, name]}
    for kind, name in sorted(actual.keys() & expected.keys())
    if expected[kind, name] != actual[kind, name]
]
result = {
    'schema': 'circles_app', 'metadata_only': True,
    'captured_definitions': len(expected), 'current_definitions': len(actual),
    'captured_counts': dict(Counter(kind for kind, _ in expected)),
    'current_counts': dict(Counter(kind for kind, _ in actual)),
    'missing': missing, 'added': added, 'changed': changed,
    'matching': not missing and not added and not changed,
    'limits': 'Catalog equivalence is not legacy-row validation, installed admin readiness, provider/session verification or deployment proof.',
}
Path(args.output).write_text(json.dumps(result, indent=2, ensure_ascii=False) + '\n')
print(json.dumps({key: result[key] for key in ['schema', 'captured_counts', 'current_counts', 'matching']}))
print(json.dumps({'missing': len(missing), 'added': len(added), 'changed': len(changed)}))
raise SystemExit(0 if result['matching'] else 1)
