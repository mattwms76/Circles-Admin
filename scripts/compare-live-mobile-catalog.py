#!/usr/bin/env python3
# Author: Grok
"""Compare catalog-only metadata; no network, SQL execution or application records."""
import argparse
import json
from pathlib import Path
import re

parser = argparse.ArgumentParser()
parser.add_argument('--input', required=True, help='Saved bounded catalog query JSON, never application data')
parser.add_argument('--output', required=True)
args = parser.parse_args()
root = Path(__file__).resolve().parent.parent
raw = json.loads(Path(args.input).read_text())

def decode(value):
    if isinstance(value, list) and value and isinstance(value[0], dict) and 'table_name' in value[0]:
        return value
    if isinstance(value, str):
        match = re.search(r'\n<untrusted-data-[^>]+>\s*(\[.*?\])\s*</untrusted-data-', value, re.S)
        if match:
            return json.loads(match.group(1))
        try:
            return decode(json.loads(value))
        except (json.JSONDecodeError, ValueError):
            return None
    if isinstance(value, dict):
        for nested in value.values():
            result = decode(nested)
            if result is not None:
                return result
    if isinstance(value, list):
        for nested in value:
            result = decode(nested)
            if result is not None:
                return result
    return None

live = decode(raw)
if live is None:
    raise ValueError('No catalog field array found in the saved result')
snapshot = json.loads((root / 'docs/supabase-schema-snapshot.json').read_text())
tables = [table for table in snapshot['tables'] if table['table_schema'] == 'circles_app']
expected = {(table['table_name'], column['name']): column for table in tables for column in table['columns']}
actual = {(column['table_name'], column['column_name']): column for column in live}
if len(actual) != len(live):
    raise ValueError('Duplicate catalog field metadata')
shapes = {(column['table_name'], column['column_name']): column for column in snapshot['column_shapes']}
differences = []
for key in sorted(actual.keys() & expected.keys()):
    new, old = actual[key], expected[key]
    identity = {'BY DEFAULT': 'd', 'ALWAYS': 'a'}.get(old.get('identity'), '')
    old_type = old['type']
    if old_type == 'USER-DEFINED':
        old_type = old['udt_schema'] + '.' + old['udt_name']
    elif old_type in ('character varying', 'character'):
        maximum = shapes.get(key, {}).get('character_maximum_length')
        if maximum is not None:
            old_type += '(' + str(maximum) + ')'
    for attribute, before, after in [
        ('type', old_type, new['data_type']),
        ('nullable', old['nullable'] == 'YES', new['nullable']),
        ('default', old['default'], new['column_default']),
        ('identity', identity, new['identity_generation']),
    ]:
        if before != after:
            differences.append({'table': key[0], 'column': key[1], 'attribute': attribute, 'captured': before, 'current': after})
result = {'source_tables': len(tables), 'captured_columns': len(expected), 'current_columns': len(actual), 'missing': sorted(expected.keys() - actual.keys()), 'added': sorted(actual.keys() - expected.keys()), 'differences': differences, 'no_application_rows_read': True, 'scope': 'Complete field identity and type/null/default/identity metadata only; not historical values or every live constraint/index.'}
Path(args.output).write_text(json.dumps(result, indent=2) + '\n')
print(json.dumps({key: value for key, value in result.items() if key != 'differences'}))
print('Differences:', len(differences))
