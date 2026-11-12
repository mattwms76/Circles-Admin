#!/usr/bin/env python3
"""Offline skill demo. All repositories, SHAs, image files and receipts are synthetic.

No network, GitHub CLI, Docker, image execution, scanning, Git writes or deployment.
Uses the installed skill's existing test fixtures, not real Circles release inputs.
"""
import argparse
import contextlib
import datetime
import hashlib
import io
import json
from pathlib import Path
import sys
import zipfile

sys.dont_write_bytecode = True
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--skill-dir', type=Path, default=Path('/home/ubuntu/skills/circles-admin-release-evidence'))
parser.add_argument('--output-dir', type=Path, default=Path(__file__).resolve().parent)
args = parser.parse_args()
sys.path.insert(0, str(args.skill_dir / 'scripts'))
import actions_status
import verify_archive
import verify_oci
from test_actions_status import FakeAPI
from test_verify_oci import OCI, archive, encoded, runtime_entries, REVISION

root = args.output_dir.resolve()
root.mkdir(parents=True, exist_ok=True)
fixtures = root / 'fixtures'
fixtures.mkdir(exist_ok=True)
receipts = root / 'receipts'
receipts.mkdir(exist_ok=True)
observed = datetime.datetime.now(datetime.timezone.utc).isoformat()
metadata = {
    'synthetic_demo': True,
    'observed_at': observed,
    'scope': 'Offline synthetic fixtures; not current Circles release evidence',
    'network_used': False,
    'github_accessed': False,
    'workflow_dispatched': False,
    'image_executed': False,
    'vulnerability_scan_performed': False,
    'git_commit_or_push_performed': False,
    'deployment_performed': False,
}


def save(path, value):
    path.write_text(json.dumps(value, indent=2, sort_keys=True) + '\n')


def labeled(value):
    return {'demo_metadata': metadata, 'helper_receipt': value}


# 1. An older success must not become a latest-SHA success.
api = FakeAPI()
status = actions_status.collect(api, 'example/private', 'fix/security', 'security.yml')
assert status['latest_exact_sha_status'] == 'no_run_for_exact_latest_sha'
assert status['latest_branch_runs'][0]['conclusion'] == 'success'
assert status['latest_branch_runs'][0]['head_sha'] != status['latest_commit_sha']
assert status['dispatch_performed'] is False
save(receipts / '01-latest-commit-not-run.json', labeled(status))

# 2 and 3 use the same synthetic layered image. The lower layer contains npm;
# the upper layer removes it. Never extract or execute any image entries.
lower = archive(runtime_entries() + [
    ('usr/local/lib/node_modules/npm/package.json', 'file', encoded({'name': 'npm', 'version': '0.0.0-demo'})),
    ('usr/local/bin/npm', 'symlink', '../lib/node_modules/npm/bin/npm-cli.js'),
])
upper = archive([
    ('usr/local/lib/node_modules/.wh.npm', 'file', b''),
    ('usr/local/bin/.wh.npm', 'file', b''),
])
image = OCI(layers=[lower, upper], attestation=True)
image.nested()
oci = image.save(fixtures)
loaded_match = fixtures / 'synthetic-loaded-match.json'
save(loaded_match, {'synthetic_demo': True, 'imageId': image.config_desc['digest']})
zip_path = fixtures / 'synthetic-artifact.zip'
with zipfile.ZipFile(zip_path, 'w', compression=zipfile.ZIP_DEFLATED) as z:
    z.write(oci, 'image.tar')
    z.writestr('source.json', encoded({'synthetic_demo': True, 'source_sha': REVISION}))
expected_bytes = zip_path.read_bytes()
expected_hash = hashlib.sha256(expected_bytes).hexdigest()
expected_size = len(expected_bytes)
original_proof = verify_archive.inspect(zip_path, expected_hash, expected_size)
assert original_proof['verified'] is True
required_members = {'image.tar', 'source.json'}
present = {member['name'] for member in original_proof['members']}
assert required_members <= present
save(receipts / '02a-intact-archive.json', {
    **labeled(original_proof),
    'demo_required_members': sorted(required_members),
    'demo_required_members_present': True,
    'expectation_origin': 'Locally computed from synthetic original; not GitHub API metadata',
})
tampered_bytes = bytearray(expected_bytes)
tampered_bytes[len(tampered_bytes) // 2] ^= 1
tampered_path = fixtures / 'tampered-artifact.zip'
tampered_path.write_bytes(tampered_bytes)
tampered_proof = verify_archive.inspect(tampered_path, expected_hash, expected_size)
assert tampered_proof['verified'] is False
assert tampered_proof['size_matches'] is True
assert tampered_proof['sha256_matches'] is False
save(receipts / '02b-changed-archive-rejected.json', labeled(tampered_proof))


def oci_check(filename, loaded):
    output = receipts / filename
    cli = ['--oci', str(oci), '--platform', 'linux/amd64',
           '--expected-manifest', image.desc['digest'],
           '--expected-source-sha', REVISION,
           '--expected-lodash-version', '4.18.1',
           '--loaded-image-json', str(loaded), '--output', str(output)]
    with contextlib.redirect_stdout(io.StringIO()) as captured:
        exit_code = verify_oci.main(cli)
    result = json.loads(output.read_text())
    save(output, {**labeled(result), 'helper_exit_code': exit_code, 'helper_argv': cli})
    return exit_code, result, captured.getvalue()


# 3. Merged runtime, not strings in preserved lower-layer tar bytes.
code, repaired, _ = oci_check('03-layered-runtime-integrity.json', loaded_match)
assert code == 0
assert repaired['runtimeToolingAbsence']['unexpectedGlobalPaths'] == []
assert repaired['runtimeToolingAbsence']['unexpectedShims'] == []
assert repaired['signatureVerified'] is False
assert repaired['vulnerabilityScanning'] == 'not performed'
assert repaired['expectedSource']['trustedBinding'] is False
assert b'node_modules/npm/package.json' in lower

# 4. A different loaded-image config cannot prove liveness of this OCI.
loaded_wrong = fixtures / 'synthetic-loaded-wrong.json'
save(loaded_wrong, {'synthetic_demo': True, 'imageId': 'sha256:' + '0' * 64})
code, mismatch, _ = oci_check('04-separate-image-receipt-rejected.json', loaded_wrong)
assert code == 1
assert mismatch['loadedImageComparison']['configDigestMatches'] is False
assert any('Loaded imageId/config digest mismatch' in error for error in mismatch['errors'])

summary = {
    'demo_metadata': metadata,
    'demonstrations': [
        {'case': 1, 'name': 'Older green CI is not latest-SHA CI', 'result': 'LATEST_COMMIT_NOT_RUN', 'receipt': 'receipts/01-latest-commit-not-run.json'},
        {'case': 2, 'name': 'Same-size changed archive rejected', 'result': 'EXPECTED_INTEGRITY_FAILURE', 'receipts': ['receipts/02a-intact-archive.json', 'receipts/02b-changed-archive-rejected.json']},
        {'case': 3, 'name': 'Whiteout removal verified in merged filesystem', 'result': 'SYNTHETIC_INTEGRITY_AND_RUNTIME_EXPECTATIONS_PASS', 'receipt': 'receipts/03-layered-runtime-integrity.json', 'lower_layer_npm_bytes_preserved': True, 'lodash_fixture_version': '4.18.1', 'signature_verified': False, 'vulnerability_scan': 'not performed', 'live_runtime': 'not tested'},
        {'case': 4, 'name': 'Different-image liveness bridge rejected', 'result': 'EXPECTED_CONFIG_MISMATCH_FAILURE', 'receipt': 'receipts/04-separate-image-receipt-rejected.json'},
    ],
    'live_release_gates': {
        str(i): {'status': 'NOT_ASSESSED', 'reason': 'Synthetic offline demo only; no live acceptance or owner approvals established'}
        for i in range(1, 8)
    },
    'navigation': {
        'receipts/': 'Labeled raw helper outputs; intentional failure receipts retained',
        'run_demo.py': 'Reproducible method; requires installed skill and its test fixtures',
        'regression-tests.log': 'Actual local bundled unittest run, if included',
        'MANIFEST.json': 'Per-file hashes and sizes for bundle members except itself',
    },
}
save(root / 'demo-results.json', summary)
print(json.dumps(summary, indent=2))
