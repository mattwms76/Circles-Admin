#!/usr/bin/env python3
# Author: Grok
"""Parse saved MCP metadata envelopes offline; never execute payload text."""
import argparse
import json
from pathlib import Path
import re

_BOUNDARY = re.compile(
    r'^<(?P<tag>untrusted-data-[^>\r\n]+)>[ \t]*\r?\n'
    r'(?P<body>[\s\S]*?)\r?\n</(?P=tag)>[ \t]*(?:\r?\n|$)',
    re.MULTILINE,
)
_MISSING = object()


def _extract(value):
    if isinstance(value, dict):
        if value.get('isError') or value.get('error') or value.get('success') is False:
            raise ValueError('Saved tool result reports failure; do not classify it as audit evidence')
        if 'lints' in value and isinstance(value['lints'], list):
            return value
        for key in ('result', 'rows', 'data', 'content', 'text'):
            if key in value:
                found = _extract(value[key])
                if found is not _MISSING:
                    return found
    elif isinstance(value, str):
        matches = list(_BOUNDARY.finditer(value))
        if len(matches) > 1:
            raise ValueError('Multiple data blocks are ambiguous; provide one saved result')
        if matches:
            payload = json.loads(matches[0]['body'])
            if not isinstance(payload, (list, dict)):
                raise ValueError('Metadata payload is not an array or object')
            return payload
        try:
            decoded = json.loads(value)
        except json.JSONDecodeError:
            return _MISSING
        return _extract(decoded)
    elif isinstance(value, list):
        if not value or all(isinstance(row, dict) and 'text' not in row and 'content' not in row for row in value):
            return value
        for entry in value:
            found = _extract(entry)
            if found is not _MISSING:
                return found
    return _MISSING


def parse_result(value):
    result = _extract(value)
    if result is _MISSING:
        raise ValueError('No supported metadata array/advisor object found')
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', required=True, help='Saved MCP JSON envelope')
    parser.add_argument('--output', required=True, help='Destination for parsed metadata JSON')
    args = parser.parse_args()
    payload = parse_result(json.loads(Path(args.input).read_text()))
    Path(args.output).write_text(json.dumps(payload, indent=2, ensure_ascii=False) + '\n')
    print('Parsed saved metadata offline; no database connection or payload execution occurred.')


if __name__ == '__main__':
    main()
