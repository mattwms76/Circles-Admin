#!/usr/bin/env python3
# Author: Grok
"""Finite all-scope source checks; never contacts a production database or provider."""
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parent.parent
CHECK_TIMEOUT_SECONDS = 600
DATABASE_TIMEOUT_SECONDS = 1800
CLEANUP_GRACE_SECONDS = 60
FORCED_STOP_GRACE_SECONDS = 10
TIMEOUT_EXIT_CODE = 124


def verification_environment():
    # Allowlist: pattern-based removal misses PGHOST/PGSERVICE/NODE_OPTIONS etc.
    return {
        "HOME": os.environ.get("HOME", "/nonexistent"),
        "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
        "LANG": "C.UTF-8",
        "CI": "true",
        "POSTGRES_BIN": os.environ.get("POSTGRES_BIN", "/usr/lib/postgresql/17/bin"),
        "PGPASSFILE": "/dev/null",
        "PGSERVICEFILE": "/dev/null",
    }


def verification_commands(output):
    return [
        ("frozen-install", ["pnpm", "install", "--frozen-lockfile"]),
        ("typescript-all", ["pnpm", "check:all"]),
        ("tests-all", ["pnpm", "test:all"]),
        ("format", ["pnpm", "format:check"]),
        ("release-policy", ["node", "scripts/check-release-security.mjs"]),
        ("build", ["pnpm", "build"]),
        (
            "production-runtime",
            [
                "python3", "scripts/verify-production-runtime.py",
                "--output", str(output / "production-runtime"),
            ],
        ),
        ("database-all", ["pnpm", "check:db"]),
        ("dependency-audit-full", ["pnpm", "audit", "--json"]),
        ("dependency-audit-production", ["pnpm", "audit", "--prod", "--json"]),
        ("whitespace", ["git", "diff", "--check"]),
    ]


def wait_for_verification_process(child, timeout):
    """Keep each stage finite while allowing its existing database cleanup traps."""
    try:
        return child.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        os.killpg(child.pid, signal.SIGTERM)
        try:
            child.wait(timeout=CLEANUP_GRACE_SECONDS)
        except subprocess.TimeoutExpired:
            os.killpg(child.pid, signal.SIGKILL)
            child.wait(timeout=FORCED_STOP_GRACE_SECONDS)
        return TIMEOUT_EXIT_CODE
    except BaseException:
        os.killpg(child.pid, signal.SIGTERM)
        child.wait(timeout=CLEANUP_GRACE_SECONDS)
        raise


def run_verification_check(name, args, output, env):
    print(f"Checking {name}...", flush=True)
    started = time.monotonic()
    log = output / f"{name}.log"
    timeout = DATABASE_TIMEOUT_SECONDS if name == "database-all" else CHECK_TIMEOUT_SECONDS
    with log.open("w") as stream:
        child = subprocess.Popen(
            args, cwd=ROOT, env=env, stdout=stream,
            stderr=subprocess.STDOUT, start_new_session=True,
        )
        code = wait_for_verification_process(child, timeout)
    result = {
        "name": name,
        "command": args,
        "exit_code": code,
        "seconds": round(time.monotonic() - started, 2),
        "log": str(log),
    }
    return result


def main():
    output = (
        Path(sys.argv[1]) if len(sys.argv) > 1
        else Path("/tmp/circles-enhancement-verification")
    ).absolute()
    if output.exists() or output.resolve() != output or output == ROOT or ROOT in output.parents:
        raise ValueError("Use a NEW private evidence directory outside the repository")
    output.mkdir(parents=True, mode=0o700)
    env = verification_environment()
    results = []
    for name, args in verification_commands(output):
        result = run_verification_check(name, args, output, env)
        results.append(result)
        (output / "results.json").write_text(json.dumps(results, indent=2) + "\n")
        print(f"{name}: exit {result['exit_code']}", flush=True)
    print(
        "Verification complete. Real-account/provider/native/production installation "
        "and external CI not tested.",
        flush=True,
    )
    return 0 if all(result["exit_code"] == 0 for result in results) else 1


if __name__ == "__main__":
    sys.exit(main())
