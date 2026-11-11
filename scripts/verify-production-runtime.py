#!/usr/bin/env python3
"""Verify a copied build with production-only dependencies; never deploy or use a DB."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--output', required=True, type=Path)
parser.add_argument('--frame-ancestors', help='Synthetic approved HTTPS parent list for a separately selected smoke case; never a deployment setting')
args = parser.parse_args()
output = args.output.expanduser().resolve()
if output == ROOT or ROOT in output.parents:
    parser.error('Evidence must remain outside the repository')
if output.exists() and any(output.iterdir()):
    parser.error('Choose a new empty output directory')
output.mkdir(parents=True, exist_ok=True)
if not (ROOT / 'dist/index.js').is_file():
    parser.error('Run pnpm build before this smoke test')
node = shutil.which('node')
pnpm = shutil.which('pnpm')
if not node or not pnpm:
    parser.error('Node and the repository-pinned pnpm must be available')

env = {'HOME': str(Path.home()), 'PATH': os.environ.get('PATH', '/usr/bin:/bin'),
       'LANG': 'C.UTF-8', 'CI': '1', 'NODE_ENV': 'production'}
if args.frame_ancestors is not None:
    env['CIRCLES_ADMIN_FRAME_ANCESTORS'] = args.frame_ancestors
checks: list[str] = []
process: subprocess.Popen[str] | None = None
work: Path | None = None
result: dict[str, object] = {
    'production_connected': False, 'database_connected': False,
    'provider_requests': False, 'docker_runtime_verified': False,
    'operating_system_uid_verified': False, 'checks': checks,
    'cleanup_complete': False, 'passed': False,
}

def check(label: str, condition: bool) -> None:
    if not condition:
        raise AssertionError(label)
    checks.append(label)
    print('PASS ' + label, flush=True)

def request(path: str) -> tuple[int, dict[str, str], bytes]:
    try:
        response = urllib.request.urlopen('http://127.0.0.1:' + env['PORT'] + path, timeout=3)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        return response.status, dict(response.headers.items()), response.read()

try:
    work = Path(tempfile.mkdtemp(prefix='circles-production-smoke.'))
    for filename in ('package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'):
        shutil.copy2(ROOT / filename, work / filename)
    for directory in ('patches', 'dist'):
        if (ROOT / directory).exists():
            shutil.copytree(ROOT / directory, work / directory)
    expected_manager = json.loads((work / 'package.json').read_text())['packageManager'].split('@')[1]
    manager = subprocess.check_output([pnpm, '--version'], cwd=work, env=env, text=True, timeout=90).strip()
    check('package-manager version matches the locked source declaration', manager == expected_manager)
    with (output / 'install.log').open('w') as stream:
        install = subprocess.run([pnpm, 'install', '--prod', '--frozen-lockfile'], cwd=work,
                                 env=env, stdout=stream, stderr=subprocess.STDOUT, timeout=600)
    check('production-only frozen-lockfile install succeeds', install.returncode == 0)
    for package in ('vite', 'vitest', '@vitejs/plugin-react', '@tailwindcss/vite'):
        check('no development package exposed: ' + package, not (work / 'node_modules' / package).exists())
    with socket.socket() as reservation:
        reservation.bind(('127.0.0.1', 0))
        env['PORT'] = str(reservation.getsockname()[1])
    with (output / 'server.log').open('w') as server_log:
        process = subprocess.Popen([node, 'dist/index.js'], cwd=work, env=env,
                                   stdout=server_log, stderr=subprocess.STDOUT, text=True)
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            if process.poll() is not None:
                raise RuntimeError('Copied production server exited; inspect the private server log')
            try:
                code, _, body = request('/api/health')
                if code == 200 and json.loads(body).get('service') == 'circles-admin':
                    break
            except (OSError, urllib.error.URLError):
                pass
            time.sleep(0.15)
        else:
            raise TimeoutError('Copied production server did not become live')
        check('copied production server starts and exposes unauthenticated liveness', True)
        code, headers, body = request('/api/admin/status')
        check('runtime remains database-unconfigured', code == 200 and json.loads(body)['configured'] is False)
        code, _, _ = request('/api/admin/schema')
        check('private schema route remains unauthorized', code == 401)
        code, _, body = request('/manus-routes.json')
        check('route manifest is served as JSON with eleven routes', code == 200 and len(json.loads(body)['routes']) == 11)
        code, headers, body = request('/')
        csp = headers.get('Content-Security-Policy', '')
        check('production HTML bootstrap is served', code == 200 and b'/assets/' in body)
        check('production CSP preserves scripts and reviewed inline-style attributes',
              "script-src 'self' 'nonce-" in csp and "script-src-attr 'none'" in csp and
              "style-src-attr 'unsafe-inline'" in csp and "'unsafe-eval'" not in csp)
        if args.frame_ancestors and args.frame_ancestors.strip(' '):
            parents = [item.strip(' ') for item in args.frame_ancestors.split(',')]
            check('explicit synthetic HTTPS parents are allowed without contradictory XFO',
                  'X-Frame-Options' not in headers and
                  "frame-ancestors 'self' " + ' '.join(parents) in csp and
                  'frame-ancestors *' not in csp)
        else:
            check('secure default permits only same-origin framing',
                  headers.get('X-Frame-Options') == 'SAMEORIGIN' and
                  "frame-ancestors 'self'" in csp.split('; ') and 'frame-ancestors *' not in csp)
        check('production MIME sniffing is disabled', headers.get('X-Content-Type-Options') == 'nosniff')
    result['passed'] = True
except Exception as error:
    result['error'] = str(error)
finally:
    if process is not None and process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=10)
    if work is not None:
        shutil.rmtree(work)
    result['cleanup_complete'] = work is None or not work.exists()
    result['assertion_count'] = len(checks)
    (output / 'results.json').write_text(json.dumps(result, indent=2) + '\n')
raise SystemExit(0 if result['passed'] and result['cleanup_complete'] else 1)
