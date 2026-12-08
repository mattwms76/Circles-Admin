#!/usr/bin/env python3
# Author: Grok
"""Opt-in real HTTP admin/app interoperability against disposable PostgreSQL 17.

Accepts only a local, clean pinned app checkout and a new evidence directory; never
accepts a DSN, provider URL, credentials or a caller-selected port. All inherited
configuration is discarded. No .env is read. Synthetic Auth/TOTP is NOT Supabase
provider certification. The sole app seam replaces its provider-pinned connection
factory; real SDK durable sessions, middleware, routers, services and SQL run.
"""
from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import struct
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
import uuid

import psycopg

ROOT = Path(__file__).resolve().parents[1]
PG = Path('/usr/lib/postgresql/17/bin')
APP_SHA = '390ac0f'
BUNDLE_SHA = 'db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5'


def clean_env(home: Path) -> dict[str, str]:
    node = Path(shutil.which('node') or '/missing-node').resolve()
    return {'HOME': str(home), 'PATH': f'{node.parent}:{PG}:/usr/bin:/bin',
            'LANG': 'C.UTF-8', 'LC_ALL': 'C.UTF-8', 'CI': '1', 'NO_COLOR': '1',
            'NODE_ENV': 'test', 'INTEROP_FIXTURE': '1'}


def port() -> int:
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        value = s.getsockname()[1]
    if value in (3000, 8081):
        return port()
    return value


def run(args: list[str], env: dict[str, str], cwd: Path, log: Path) -> None:
    with log.open('a') as out:
        result = subprocess.run(args, env=env, cwd=cwd, stdin=subprocess.DEVNULL,
                                stdout=out, stderr=out, timeout=120, check=False)
    if result.returncode:
        raise RuntimeError(f'Local fixture command failed; inspect {log.name}')


def request(base: str, route: str, body=None, cookie='', headers=None):
    payload = None if body is None else json.dumps(body).encode()
    head = {'Accept': 'application/json', **(headers or {})}
    if payload is not None:
        head['Content-Type'] = 'application/json'
    if cookie:
        head['Cookie'] = cookie
    req = urllib.request.Request(base + route, data=payload, headers=head)
    try:
        response = urllib.request.urlopen(req, timeout=10)
    except urllib.error.HTTPError as error:
        response = error
    data = response.read().decode()
    return response.status, json.loads(data), response.headers


def trpc(base: str, name: str, data: dict, token: str, mutation=False):
    from urllib.parse import quote
    route = '/api/trpc/' + name
    wrapped = {'json': data}
    if not mutation:
        route += '?input=' + quote(json.dumps(wrapped))
    status, payload, _ = request(base, route, wrapped if mutation else None,
                                 headers={'Authorization': 'Bearer ' + token} if token else {})
    return status, payload.get('result', {}).get('data', {}).get('json'), payload


def wait(base: str, route: str, processes: list[subprocess.Popen]) -> None:
    for _ in range(160):
        if any(p.poll() is not None for p in processes):
            raise RuntimeError('A local HTTP fixture exited early; inspect fixture logs')
        try:
            if request(base, route)[0] == 200:
                return
        except (OSError, ValueError):
            pass
        time.sleep(.1)
    raise RuntimeError('Local HTTP fixture startup deadline exceeded')


def apply(db, source: Path, relative: str, receipts: list[dict]) -> None:
    contents = (source / relative).read_text()
    print(f'APPLY {relative}', flush=True)
    db.execute(contents)
    receipts.append({'file': relative, 'sha256': hashlib.sha256(contents.encode()).hexdigest()})


def schema(app: Path, pgport: int, password: str, subjects: list[dict], evidence: Path):
    opts = dict(host='127.0.0.1', port=pgport, dbname='postgres', autocommit=True)
    with psycopg.connect(**opts, user='fixture_superuser') as db:
        db.execute('CREATE ROLE postgres LOGIN NOSUPERUSER CREATEROLE BYPASSRLS INHERIT; ALTER DATABASE postgres OWNER TO postgres; GRANT pg_read_all_stats TO postgres;')
        db.execute('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;')
    receipts = []
    with psycopg.connect(**opts, user='postgres') as db:
        paths = ['drizzle/postgres/0000_circles_app.sql']
        paths += [str(p.relative_to(app)) for p in sorted((app / 'operations/migrations').glob('00*.sql')) if int(p.name[:4]) <= 17]
        paths.remove('operations/migrations/0003_circles_ops_history_fallback.sql')
        paths.insert(paths.index('operations/migrations/0005_circles_message_trigger_least_privilege.sql') + 1, 'operations/migrations/0003_circles_ops_history_fallback.sql')
        for relative in paths:
            apply(db, app, relative, receipts)
        apply(db, ROOT, 'fixtures/supabase-auth.sql', receipts)
        if hashlib.sha256((ROOT / 'integration/circles-admin-security-install.sql').read_bytes()).hexdigest() != BUNDLE_SHA:
            raise RuntimeError('Immutable approved base installer hash differs')
        for relative in ('integration/circles-admin-security-install.sql',
                         'integration/prepared-security-20261027/004_native_application_binding.sql',
                         'drizzle/migrations/0004_admin_review_handoffs.sql',
                         'integration/circles-mobile-feature-reader.sql'):
            apply(db, ROOT, relative, receipts)
        for migration in sorted((app / 'operations/migrations').glob('00*.sql')):
            if 20 <= int(migration.name[:4]) <= 27:
                apply(db, app, str(migration.relative_to(app)), receipts)
        # Separately recorded additive child indexes are not in app 0000–0027.
        # Exact same four fixed definitions as rehearse-source-mobile-child-index-stage.ts.
        for table, column, name in [('messages', 'authorId', 'messages_author_idx'),
                                    ('comments', 'authorId', 'comments_author_idx'),
                                    ('reports', 'reporterId', 'reports_reporter_idx'),
                                    ('moderationCases', 'subjectUserId', 'moderation_cases_subject_user_idx')]:
            db.execute(f'CREATE INDEX IF NOT EXISTS {name} ON circles_app."{table}" ("{column}")')
        db.execute("INSERT INTO circles_app.users(id,\"openId\",name) VALUES (1,'interop-owner','Synthetic owner'),(2,'interop-author','Synthetic author'),(3,'interop-reporter','Synthetic reporter')")
        db.execute("INSERT INTO circles_app.profiles(\"userId\",name,handle,bio,avatar) VALUES (1,'Synthetic owner','interop-owner','',''),(2,'Synthetic author','interop-author','',''),(3,'Synthetic reporter','interop-reporter','','')")
        db.execute("INSERT INTO circles_app.circles(id,\"ownerId\",name,description,category,privacy) VALUES (11,1,'Interop circle','Synthetic only','Art','public'),(12,2,'Foreign circle','Synthetic only','Art','private')")
        db.execute("INSERT INTO circles_app.memberships(\"circleId\",\"userId\",role) VALUES (11,1,'owner'),(11,2,'member'),(11,3,'member'),(12,2,'owner')")
        db.execute("INSERT INTO circles_app.posts(id,\"authorId\",\"circleId\",text) VALUES (101,2,11,'Synthetic moderation target'),(102,2,11,'Synthetic surviving post')")
        for table in ('users', 'profiles', 'circles', 'posts'):
            db.execute(f"SELECT setval(pg_get_serial_sequence('circles_app.{table}','id'),(SELECT max(id) FROM circles_app.{table}),true)")
        operator = str(uuid.uuid4())
        db.execute('SELECT circles_admin.provision_initial_owner(%s,%s,%s,%s)',
                   (operator, 'Synthetic owner', 'owner@example.test', 'interop-owner'))
        # The owner-only provisioning gate must reject repeated bootstrap.
        try:
            db.execute('SELECT circles_admin.provision_initial_owner(%s,%s,%s,%s)',
                       (str(uuid.uuid4()), 'Second', 'second@example.test', 'interop-author'))
        except psycopg.Error:
            pass
        else:
            raise AssertionError('Repeated first-owner provisioning was allowed')
        db.execute("ALTER ROLE circles_admin_runtime LOGIN PASSWORD '" + password + "'")
        db.execute("ALTER ROLE circles_app_login LOGIN PASSWORD '" + password + "'")
    with psycopg.connect(**opts, user='supabase_admin') as db:
        for subject in subjects:
            db.execute('INSERT INTO auth.users(id) VALUES (%s)', (subject['id'],))
            db.execute("INSERT INTO auth.sessions(id,user_id,aal,not_after) VALUES (%s,%s,'aal1',now()+interval '1 hour')", (subject['session'], subject['id']))
    with psycopg.connect(**opts, user='postgres') as db:
        db.execute('INSERT INTO circles_admin.auth_subjects(auth_user_id,operator_id) VALUES (%s,%s)', (subjects[0]['id'], operator))
    (evidence / 'migration-receipts.json').write_text(json.dumps(receipts, indent=2) + '\n')


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--app', required=True)
    parser.add_argument('--output', required=True)
    args = parser.parse_args()
    if os.environ.get('CIRCLES_ADMIN_LOCAL_INTEROP') != '1':
        parser.error('Set CIRCLES_ADMIN_LOCAL_INTEROP=1 to explicitly opt in')
    if any(value and key != 'CIRCLES_ADMIN_LOCAL_INTEROP' and (
            key in ('DATABASE_URL', 'DB_URL', 'OWNER_DSN', 'APP_DSN',
                    'CIRCLES_ADMIN_SESSION_SECRET', 'CIRCLES_ADMIN_OAUTH_API_URL') or
            key.startswith(('SUPABASE_', 'CIRCLES_', 'VITE_', 'OAUTH_',
                            'JWT_', 'PG', 'INTEROP_')))
           for key, value in os.environ.items()):
        parser.error('Inherited database/provider configuration is forbidden; use a credential-stripped environment')
    for value in (args.app, args.output):
        if re.search(r'://|(?:^|\s)(?:host|hostaddr|dbname|user|password|port|service|sslmode)\s*=', value, re.IGNORECASE):
            parser.error('Only local filesystem paths are accepted; DSN/URL inputs are forbidden')
    app = Path(args.app).resolve()
    if subprocess.check_output(['git', '-C', str(app), 'rev-parse', '--short=7', 'HEAD'], text=True).strip() != APP_SHA:
        parser.error('App must be the pinned clean 390ac0f scratch worktree')
    if subprocess.check_output(['git', '-C', str(app), 'status', '--porcelain'], text=True).strip():
        parser.error('Pinned app checkout must be clean')
    evidence = Path(args.output).resolve()
    evidence.mkdir(parents=True, exist_ok=False)
    if not (ROOT / 'dist/index.js').is_file():
        parser.error('Run pnpm build first')
    if not subprocess.check_output([str(PG / 'postgres'), '--version'], text=True).startswith('postgres (PostgreSQL) 17.'):
        parser.error('PostgreSQL 17 is required')
    processes = []
    logs = []
    checks = []
    with tempfile.TemporaryDirectory(prefix='circles-admin-interop.') as temp:
        home = Path(temp)
        env = clean_env(home)
        pgport, appport, adminport, providerport = port(), port(), port(), port()
        password = secrets.token_hex(24)
        subjects = [{'label': label, 'id': str(uuid.uuid4()), 'session': str(uuid.uuid4())} for label in ('owner', 'unlinked')]
        started = False
        try:
            run([str(PG / 'initdb'), '-D', str(home / 'data'), '-U', 'fixture_superuser', '--auth=trust', '--no-locale', '--encoding=UTF8'], env, home, evidence / 'postgres-setup.log')
            run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', str(home / 'server.key'), '-out', str(home / 'server.crt')], env, home, evidence / 'postgres-setup.log')
            (home / 'server.key').chmod(0o600)
            run([str(PG / 'pg_ctl'), '-D', str(home / 'data'), '-l', str(home / 'postgres.log'), '-o', f'-h 127.0.0.1 -k {home} -p {pgport} -c ssl=on -c ssl_cert_file={home}/server.crt -c ssl_key_file={home}/server.key', 'start'], env, home, evidence / 'postgres-setup.log')
            started = True
            schema(app, pgport, password, subjects, evidence)
            checks.append('All existing app migrations 0000–0027 (no 0018/0019 files), admin base + app-bound successor + handoff + reader installed in disposable PG17')
            env.update({'INTEROP_PG_PORT': str(pgport), 'INTEROP_DB_PASSWORD': password,
                        'INTEROP_PROVIDER_PORT': str(providerport), 'INTEROP_PROVIDER_SECRET': secrets.token_hex(32),
                        'INTEROP_PROVIDER_PASSWORD': secrets.token_hex(24), 'INTEROP_TOTP_SECRET': secrets.token_hex(20),
                        'INTEROP_SUBJECTS': json.dumps(subjects)})
            env.update({'CIRCLES_ADMIN_APP_ID': 'interop-synthetic-app', 'CIRCLES_ADMIN_SESSION_SECRET': secrets.token_hex(32),
                        'CIRCLES_ADMIN_OAUTH_API_URL': 'https://offline.invalid', 'PORT': str(appport),
                        'CIRCLES_PLATFORM_SETTINGS_ENABLED': 'true', 'INTEROP_APP_TOKEN_FILE': str(home / 'app-token')})
            run(['node', str(ROOT / 'integration/shared-db-app.mjs'), str(app), str(home / 'app.mjs')], env, home, evidence / 'app-build.log')
            (home / 'node_modules').symlink_to(app / 'node_modules', target_is_directory=True)
            def launch(argv, variables, name):
                log = (evidence / name).open('w')
                logs.append(log)
                child = subprocess.Popen(argv, cwd=home, env=variables, stdin=subprocess.DEVNULL, stdout=log, stderr=log)
                processes.append(child)
            # Import, rather than execute as entrypoint: createApiServer below owns
            # the one loopback listener; the app's CLI guard must not start twice.
            launch(['node', '--input-type=module', '-e', f"await import('{(home / 'app.mjs').as_uri()}')"], dict(env), 'app.log')
            adminenv = dict(env)
            # Admin has separate application identity and signing secret.
            adminenv.update({'NODE_ENV': 'production', 'PORT': str(adminport),
                'CIRCLES_ADMIN_APP_ID': 'interop-synthetic-admin', 'CIRCLES_ADMIN_SESSION_SECRET': secrets.token_hex(32),
                'CIRCLES_ADMIN_DATABASE_URL': f'postgresql://circles_admin_runtime:{password}@127.0.0.1:{pgport}/postgres',
                'CIRCLES_ADMIN_CA_PATH': str(home / 'server.crt'),
                'CIRCLES_ADMIN_CA_SHA256': hashlib.sha256(__import__('ssl').PEM_cert_to_DER_cert((home / 'server.crt').read_text())).hexdigest(),
                'CIRCLES_ADMIN_FRONTEND_ORIGIN': f'http://127.0.0.1:{adminport}',
                'CIRCLES_ADMIN_SUPABASE_URL': 'https://vvclcsqletcxzoaayqzq.supabase.co',
                'CIRCLES_ADMIN_SUPABASE_PUBLISHABLE_KEY': 'sb_publishable_synthetic_offline',
                'CIRCLES_ADMIN_ENFORCEMENT_READY': 'true'})
            launch(['node', '--import', str(ROOT / 'integration/shared-db-provider.mjs'), str(ROOT / 'dist/index.js')], adminenv, 'admin.log')
            abase, pbase, provider = f'http://127.0.0.1:{adminport}', f'http://127.0.0.1:{appport}', f'http://127.0.0.1:{providerport}'
            wait(abase, '/api/health', processes)
            wait(pbase, '/api/health', processes)
            token = (home / 'app-token').read_text()
            safe = {'Origin': abase, 'x-circles-admin': '1', 'x-request-id': str(uuid.uuid4())}
            def exchange(access):
                return request(abase, '/api/admin/supabase/session', {'accessToken': access}, headers=safe)
            assert request(abase, '/api/admin/session')[0] == 401
            status, password_only, _ = request(provider, '/password', {'label': 'owner', 'password': env['INTEROP_PROVIDER_PASSWORD']})
            assert status == 200 and exchange(password_only['accessToken'])[0] == 401
            assert request(provider, '/mfa', {'label': 'owner', 'password': env['INTEROP_PROVIDER_PASSWORD'], 'code': 'invalid'})[0] == 401
            def mfa(label):
                counter = struct.pack('>Q', int(time.time() // 30))
                digest = hmac.new(bytes.fromhex(env['INTEROP_TOTP_SECRET']), counter, hashlib.sha1).digest()
                code = str((struct.unpack('>I', digest[digest[-1] & 15:][:4])[0] & 0x7fffffff) % 1000000).zfill(6)
                result = request(provider, '/mfa', {'label': label, 'password': env['INTEROP_PROVIDER_PASSWORD'], 'code': code})
                assert result[0] == 200
                return result[1]['accessToken']
            assert exchange(mfa('unlinked'))[0] == 401
            status, session, headers = exchange(mfa('owner'))
            assert status == 200, (status, session)
            cookie = headers['Set-Cookie'].split(';', 1)[0]
            assert request(abase, '/api/admin/session', cookie=cookie)[0] == 200
            assert request(abase, '/api/ready')[0] == 200
            checks.append('Provisioned owner + linked Auth subject + synthetic password/TOTP/AAL2 exchange accepted; anonymous, AAL1, invalid TOTP and unlinked AAL2 denied')
            readiness = request(abase, '/api/admin/readiness', cookie=cookie)
            (evidence / 'readiness.json').write_text(json.dumps(readiness[1], indent=2) + '\n')
            assert readiness[0] == 200 and readiness[1]['ready'] and readiness[1]['sourceWritesReady'], readiness[1]
            assert readiness[1]['appParity']['deploymentParityVerified'] is False, readiness[1]
            checks.append('Admin exact source/read/native metadata readiness passes against app migration schema; deployment parity remains unverified')
            status, feed, raw = trpc(pbase, 'social.feed', {'circleId': 11, 'filter': 'for-you'}, token)
            assert status == 200 and any(post['id'] == 101 for post in feed), raw
            status, _, raw = trpc(pbase, 'social.report', {'postId': 101, 'reason': 'Synthetic interoperability report'}, token, True)
            assert status == 200, raw
            status, queue, _ = request(abase, '/api/admin/data?table=moderationCases&scope=11&limit=25&offset=0', cookie=cookie)
            assert status == 200 and len(queue['rows']) == 1, queue
            case = queue['rows'][0]
            assert case['sourcePostId'] == 101 and case['status'] == 'open' and case['reportCount'] == 1
            assert 'reporter' not in json.dumps(queue).lower()
            checks.append('App social.report HTTP creates source case visible in exact-circle admin review queue, without reporter identity')
            foreign = request(abase, '/api/admin/data?table=moderationCases&scope=12&limit=25', cookie=cookie)
            assert foreign[0] == 403, foreign[1]
            action = {'type': 'moderation.resolve', 'circleId': '11', 'id': str(case['id']), 'value': 'remove', 'note': 'Synthetic drill removal'}
            assert request(abase, '/api/admin/native-action', action, cookie, {**safe, 'Origin': 'http://127.0.0.1:1'})[0] == 403
            status, removed, _ = request(abase, '/api/admin/native-action', action, cookie, safe)
            assert status == 201 and removed['sourceApplied'], removed
            replay = request(abase, '/api/admin/native-action', action, cookie, safe)
            assert replay[0] == 200 and replay[1]['idempotent'], replay[1]
            status, feed, raw = trpc(pbase, 'social.feed', {'circleId': 11, 'filter': 'for-you'}, token)
            assert status == 200 and not any(post['id'] == 101 for post in feed) and any(post['id'] == 102 for post in feed), raw
            checks.append('Admin exact-circle native removal changes app feed; surviving post preserved; wrong origin and foreign-circle read denied; retry is idempotent')
            snapshot = request(abase, '/api/admin/snapshot', cookie=cookie)
            assert snapshot[0] == 200, snapshot[1]
            original_settings = snapshot[1]['settings']
            status, platform_before, raw = trpc(pbase, 'platform.status', {}, token)
            assert status == 200 and platform_before['feature_readiness'], raw
            assert platform_before['settings']['circleCreationEnabled'] is True, raw
            settings = {**original_settings, 'circleCreationEnabled': False}
            setting_action = {'type': 'settings.update', 'value': settings, 'note': 'Synthetic feature admission drill'}
            status, rejected, _ = request(abase, '/api/admin/action', setting_action, cookie, {**safe, 'x-request-id': str(uuid.uuid4())})
            assert status == 409, rejected
            assert rejected['error'] == 'Feature setting updates are unavailable until external integration is verified', rejected
            snapshot_after = request(abase, '/api/admin/snapshot', cookie=cookie)
            assert snapshot_after[0] == 200 and snapshot_after[1]['settings'] == original_settings, snapshot_after[1]
            status, platform, raw = trpc(pbase, 'platform.status', {}, token)
            assert status == 200 and platform['feature_readiness'], raw
            assert platform['settings'] == platform_before['settings'], raw
            create = {'name': 'Synthetic admission', 'description': 'Local only', 'category': 'Art', 'privacy': 'public'}
            status, created, raw = trpc(pbase, 'social.createCircle', create, token, True)
            assert status == 200 and created['name'] == create['name'], raw
            status, feed, raw = trpc(pbase, 'social.feed', {'circleId': 11, 'filter': 'for-you'}, token)
            assert status == 200 and any(post['id'] == 102 for post in feed), raw
            checks.append('Feature edit correctly rejected with 409 pending approved deployments; admin/app settings unchanged; real app circle creation and feed remain functional')
            assert request(abase, '/api/admin/logout', {}, cookie, safe)[0] == 200
            assert request(abase, '/api/admin/session', cookie=cookie)[0] == 401
            assert request(abase, '/api/admin/native-action', action, cookie, safe)[0] == 401
            checks.append('Durable logout immediately revokes admin session and native mutation authority')
            for check in checks:
                print('PASS ' + check, flush=True)
        finally:
            for child in reversed(processes):
                if child.poll() is None:
                    child.terminate()
            for child in processes:
                try:
                    child.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait(timeout=5)
            for log in logs:
                log.close()
            if started:
                run([str(PG / 'pg_ctl'), '-D', str(home / 'data'), '-m', 'immediate', 'stop'], env, home, evidence / 'postgres-setup.log')
            (evidence / 'results.json').write_text(json.dumps({'passed': checks, 'checks': len(checks), 'http_processes_stopped': all(p.poll() is not None for p in processes), 'postgres_stopped': True, 'temporary_cluster': str(home), 'boundaries': ['synthetic provider password/TOTP/JWT transport only; no real Supabase service', 'app PostgreSQL connection factory seam only; real durable app SDK authentication', 'not production, browser, native, or deployment certification']}, indent=2) + '\n')
    assert not home.exists()
    print(f'PASS cleanup: HTTP processes stopped; PostgreSQL stopped; cluster deleted. {len(checks)} checks.', flush=True)


if __name__ == '__main__':
    main()
