#!/usr/bin/env python3
# Author: Grok
"""Generate schema-only contracts and an OFFLINE fixture from captured Supabase metadata.
Never connects to a database or includes production rows. Run from project root.
"""
import json
import os
import re
import sys
from pathlib import Path

# The October capture rebuilds the historical 27-table fixture only.
# The live contract is shared/mobile-schema-approved-products.generated.json
# and shared/mobile-schema-source-b22afaf8.generated.json. This script must
# not be run as a way to refresh those files.
if os.environ.get("CIRCLES_GENERATE_HISTORICAL_27") != "1":
    sys.exit(
        "Refusing to rebuild the historical 27-table fixture. "
        "The current circles_app contract is the approved-products JSON. "
        "Set CIRCLES_GENERATE_HISTORICAL_27=1 only to refresh "
        "shared/mobile-schema.generated.ts from the October snapshot."
    )

ROOT = Path(__file__).resolve().parent.parent
PROTECTED = (
    ROOT / "shared/mobile-schema-approved-products.generated.json",
    ROOT / "shared/mobile-schema-source-b22afaf8.generated.json",
)
DATA = json.loads((ROOT / 'docs/supabase-schema-snapshot.json').read_text())
RESULTS = Path('/home/ubuntu/.mcp/tool-results')

def captured(pattern):
    files = sorted(RESULTS.glob(pattern))
    if not files:
        return []
    value = json.loads(files[-1].read_text())['result']
    match = re.search(r'<untrusted-data-[^>]+>\s*(\[.*\])\s*</untrusted-data-', value, re.S)
    if not match:
        raise ValueError('Invalid metadata capture')
    return json.loads(match.group(1))

# The complete source constraint set is already within page one. Page two belongs to the unselected public model.
lengths = captured('2026-10-24_08-47-51*supabase_execute_sql*')
enums = captured('2026-10-24_08-45-34*supabase_execute_sql*')
indexes = captured('2026-10-24_08-53-01*supabase_execute_sql*')
triggers = captured('2026-10-24_08-54-00*supabase_execute_sql*')
runtime_grants = captured('2026-10-24_08-56-38*supabase_execute_sql*')
if lengths:
    DATA['column_shapes'] = lengths
if enums:
    DATA['enums'] = enums
if indexes:
    DATA['indexes'] = indexes
if triggers:
    DATA['message_authorization_triggers'] = triggers
if runtime_grants:
    DATA['runtime_table_grants'] = runtime_grants
second_page = captured('2026-10-24_08-45-32*supabase_execute_sql*')
if second_page:
    seen = {(r['schema_name'], r['table_name'], r['constraint_name']) for r in DATA['constraints']}
    DATA['constraints'].extend(r for r in second_page if (r['schema_name'], r['table_name'], r['constraint_name']) not in seen)
    DATA['constraints_complete'] = True
(ROOT / 'docs/supabase-schema-snapshot.json').write_text(json.dumps(DATA, indent=2) + '\n')

shape_by_column = {(r['table_name'], r['column_name']): r for r in DATA.get('column_shapes', [])}
contract = {'schema': 'circles_app', 'projectRef': DATA['project_id'], 'capturedAt': DATA['captured_at'], 'metadataOnly': True,
            'tables': [], 'enums': [r for r in DATA.get('enums', []) if r['schema_name'] == 'circles_app']}
for table in DATA['tables']:
    if table['table_schema'] != 'circles_app':
        continue
    entry = dict(table)
    entry['constraints'] = [r for r in DATA['constraints'] if r['schema_name'] == 'circles_app' and r['table_name'] == table['table_name']]
    entry['policies'] = [r for r in DATA['policies'] if r['schemaname'] == 'circles_app' and r['tablename'] == table['table_name']]
    entry['indexes'] = [r for r in DATA.get('indexes', []) if r['table_name'] == table['table_name']]
    entry['columns'] = [dict(c, maxLength=shape_by_column.get((table['table_name'], c['name']), {}).get('character_maximum_length')) for c in table['columns']]
    contract['tables'].append(entry)
assert len(contract['tables']) == 27
assert len(contract['enums']) == 8
historical = ROOT / 'shared/mobile-schema.generated.ts'
if historical in PROTECTED:
    raise SystemExit('Refusing to overwrite the current circles_app contract')
historical.write_text('// Generated schema metadata; contains NO production rows.\nexport const MOBILE_SCHEMA = ' + json.dumps(contract, ensure_ascii=False, indent=2) + ' as const;\n')

def quote(value):
    return '"' + value.replace('"', '""') + '"'

def sql_type(c):
    if c['type'] == 'USER-DEFINED':
        return quote(c['udt_schema']) + '.' + quote(c['udt_name'])
    if c['type'] == 'character varying':
        return 'varchar' + (f"({c['maxLength']})" if c['maxLength'] else '')
    return c['type']

sql = ['-- OFFLINE TEST FIXTURE ONLY: schema metadata, no production data.',
       '-- This fixture reproduces column, enum, FK/check/unique and RLS shapes.',
       '-- The inspected message-author authorization constraint trigger is preserved; private-message operations remain excluded.',
       'CREATE ROLE circles_app_runtime NOLOGIN NOINHERIT NOBYPASSRLS;',
       'CREATE SCHEMA circles_app AUTHORIZATION postgres;',
       'GRANT circles_app_runtime TO postgres;',
       'REVOKE ALL ON SCHEMA circles_app FROM PUBLIC, anon, authenticated, service_role;',
       'GRANT USAGE ON SCHEMA circles_app TO circles_app_runtime;']
for enum in contract['enums']:
    labels = ', '.join("'" + s.replace("'", "''") + "'" for s in enum['values'])
    sql.append(f"CREATE TYPE circles_app.{quote(enum['type_name'])} AS ENUM ({labels});")
for table in contract['tables']:
    cols = []
    for c in table['columns']:
        definition = quote(c['name']) + ' ' + sql_type(c)
        if c['identity']:
            definition += ' GENERATED ' + c['identity'] + ' AS IDENTITY'
        elif c['default']:
            definition += ' DEFAULT ' + c['default']
        if c['nullable'] == 'NO':
            definition += ' NOT NULL'
        cols.append(definition)
    sql.append('CREATE TABLE circles_app.' + quote(table['table_name']) + ' (\n  ' + ',\n  '.join(cols) + '\n);')
for kind in ['p', 'u', 'c', 'f']:
    for table in contract['tables']:
        for constraint in table['constraints']:
            if constraint['constraint_type'] == kind:
                sql.append(f"ALTER TABLE circles_app.{quote(table['table_name'])} ADD CONSTRAINT {quote(constraint['constraint_name'])} {constraint['definition']};")
for table in contract['tables']:
    qualified = 'circles_app.' + quote(table['table_name'])
    for index in table['indexes']:
        if not index['constraint_backed']:
            sql.append(index['definition'] + ';')
    sql.append('ALTER TABLE ' + qualified + ' ENABLE ROW LEVEL SECURITY;')
    if table['rls_forced']:
        sql.append('ALTER TABLE ' + qualified + ' FORCE ROW LEVEL SECURITY;')
    for policy in table['policies']:
        command = policy['cmd']
        definition = f"CREATE POLICY {quote(policy['policyname'])} ON {qualified} AS {policy['permissive']} FOR {command} TO circles_app_runtime"
        if policy['qual']:
            definition += ' USING (' + policy['qual'] + ')'
        if policy['with_check']:
            definition += ' WITH CHECK (' + policy['with_check'] + ')'
        sql.append(definition + ';')
for trigger in DATA.get('message_authorization_triggers', []):
    sql.append(trigger['function_definition'].rstrip().rstrip(';') + ';')
    sql.append(trigger['trigger_definition'] + ';')
for grant in DATA.get('runtime_table_grants', []):
    sql.append('GRANT ' + grant['privilege_type'] + ' ON circles_app.' + quote(grant['table_name']) + ' TO circles_app_runtime;')
sql.append('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA circles_app TO circles_app_runtime;')
(ROOT / 'fixtures/circles-current-schema.sql').write_text('\n'.join(sql) + '\n')
print('Generated exact metadata for', len(contract['tables']), 'mobile tables; disposable SQL fixture only.')
