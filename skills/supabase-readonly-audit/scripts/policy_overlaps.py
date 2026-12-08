#!/usr/bin/env python3
# Author: Grok
"""Summarize captured permissive RLS overlaps offline; no SQL is evaluated."""
import argparse
import collections
import csv
import io
import json
from pathlib import Path

COMMANDS = ('SELECT', 'INSERT', 'UPDATE', 'DELETE')


def parse_roles(value):
    if isinstance(value, list) and all(isinstance(v, str) and v for v in value):
        return sorted(set(value))
    if isinstance(value, str) and value.startswith('{') and value.endswith('}'):
        body = value[1:-1]
        return sorted(set(next(csv.reader(io.StringIO(body), escapechar='\\')))) if body else []
    raise ValueError('Unsupported roles metadata; collect named pg_policies roles')


def effective_predicates(row, command):
    using = row.get('qual')
    check = row.get('with_check')
    for value in (using, check):
        if value is not None and (not isinstance(value, str) or not value.strip()):
            raise ValueError('Malformed policy predicate metadata')
    # PostgreSQL defaults omitted USING to true and omitted WITH CHECK to USING.
    using = using.strip() if isinstance(using, str) else 'true'
    check = check.strip() if isinstance(check, str) else using
    if command == 'SELECT' or command == 'DELETE':
        return {'using': using}
    if command == 'INSERT':
        return {'with_check': check}
    return {'using': using, 'with_check': check}


def analyze(rows):
    if not isinstance(rows, list):
        raise ValueError('Expected a parsed pg_policies array')
    seen = set()
    explicit_roles = set()
    normalized = []
    for original in rows:
        required = ('schemaname', 'tablename', 'policyname', 'permissive', 'roles', 'cmd', 'qual', 'with_check')
        if not isinstance(original, dict) or any(k not in original for k in required):
            raise ValueError('Missing pg_policies metadata field')
        for key in ('schemaname', 'tablename', 'policyname', 'permissive', 'cmd'):
            if not isinstance(original[key], str) or not original[key]:
                raise ValueError('Malformed named policy metadata')
        identity = tuple(original[k] for k in ('schemaname', 'tablename', 'policyname'))
        if identity in seen:
            raise ValueError('Duplicate policy metadata; check pagination')
        seen.add(identity)
        row = dict(original)
        row['roles'] = parse_roles(row['roles'])
        if not row['roles']:
            raise ValueError('Policy has no named roles')
        explicit_roles.update(row['roles'])
        row['cmd'] = row['cmd'].upper()
        if row['cmd'] not in COMMANDS + ('ALL',):
            raise ValueError('Unexpected policy command')
        if row['permissive'].upper() not in ('PERMISSIVE', 'RESTRICTIVE'):
            raise ValueError('Unexpected policy kind')
        effective_predicates(row, 'SELECT' if row['cmd'] == 'ALL' else row['cmd'])
        normalized.append(row)
    groups = collections.defaultdict(list)
    for row in normalized:
        if row['permissive'].upper() != 'PERMISSIVE':
            continue
        applicable_roles = explicit_roles if 'public' in row['roles'] else row['roles']
        for role in applicable_roles:
            for command in COMMANDS if row['cmd'] == 'ALL' else (row['cmd'],):
                groups[(row['schemaname'], row['tablename'], role, command)].append(row)
    overlaps = []
    for (schema, table, role, command), policies in sorted(groups.items()):
        if len(policies) < 2:
            continue
        policies = sorted(policies, key=lambda p: p['policyname'])
        predicates = [effective_predicates(row, command) for row in policies]
        identical = all(item == predicates[0] for item in predicates)
        overlaps.append({
            'schema': schema, 'table': table, 'role': role, 'command': command,
            'policies': [row['policyname'] for row in policies],
            'effective_predicates': predicates,
            'exact_predicate_duplicates': identical,
            'candidate': 'Review one equivalent survivor only after role/dependency/rehearsal checks' if identical else 'Review complete OR semantics; do not treat differing predicates as duplicates',
        })
    return {
        'scope': 'Explicit named roles plus PUBLIC expansion to observed role names; inherited-role applicability is not resolved. No SQL predicate evaluation or performance measurement.',
        'policy_count': len(rows), 'overlap_count': len(overlaps), 'overlaps': overlaps,
        'automatic_changes': False,
        'required_followup': 'Inspect restrictive policies, role closure, table/column ACLs, owner/BYPASSRLS behavior, consumers and exact approved migration history before any change.',
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', required=True, help='Parsed pg_policies rows JSON')
    parser.add_argument('--output', required=True)
    args = parser.parse_args()
    result = analyze(json.loads(Path(args.input).read_text()))
    Path(args.output).write_text(json.dumps(result, indent=2) + '\n')
    print(f"Identified {result['overlap_count']} structural overlap combinations offline; no database changes.")


if __name__ == '__main__':
    main()
