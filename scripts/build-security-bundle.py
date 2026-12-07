#!/usr/bin/env python3
# Author: Grok
"""Build the exact reviewed admin/security SQL bundle; never connect to a database."""
from pathlib import Path
import hashlib
import json
import re

ROOT = Path(__file__).resolve().parent.parent
FILES = [
    "integration/circles-admin-runtime-preflight.sql",
    "drizzle/migrations/0001_circles_admin_schema.sql",
    "integration/circles-admin-grants.sql",
    "integration/circles-admin-parity-grants.sql",
    "drizzle/migrations/0002_supabase_admin_security.sql",
    "drizzle/migrations/0003_native_executor_sealing.sql",
    "drizzle/migrations/0005_admin_runtime_boundary.sql",
    "drizzle/migrations/0006_admin_scoped_read_authority.sql",
]
OUTPUT = ROOT / "integration/circles-admin-security-install.sql"

parts = [
    "-- Circles admin security installation: selected circles_app model only.\n",
    "-- Review this complete file and obtain production-change approval before execution.\n",
    "-- Adds admin tables/roles/routines and hardens RLS; provisions NO real account or password.\n",
    "BEGIN;\n",
]
manifest = []
for name in FILES:
    path = ROOT / name
    source = path.read_text()
    if not source.endswith("\n"):
        raise ValueError(f"Incomplete POSIX source file: {name}")
    # Each source is a top-level transaction. Flatten exactly those wrappers so
    # the complete install either commits or rolls back as one owner-approved unit.
    starts = list(re.finditer(r"^BEGIN;\s*$", source, flags=re.MULTILINE))
    ends = list(re.finditer(r"^COMMIT;\s*$", source, flags=re.MULTILINE))
    if len(starts) != 1 or len(ends) != 1 or ends[0].start() < starts[0].end():
        raise ValueError(f"Unexpected top-level transaction shape: {name}")
    source = re.sub(r"^BEGIN;\s*$", "", source, flags=re.MULTILINE)
    source = re.sub(r"^COMMIT;\s*$", "", source, flags=re.MULTILINE)
    parts.extend([f"\n-- BEGIN SOURCE: {name}\n", source, f"\n-- END SOURCE: {name}\n"])
    manifest.append({"path": name, "sha256": hashlib.sha256(path.read_bytes()).hexdigest()})
parts.append("\nCOMMIT;\n")
OUTPUT.write_text("".join(parts))
summary = {"bundle": str(OUTPUT.relative_to(ROOT)), "sha256": hashlib.sha256(OUTPUT.read_bytes()).hexdigest(), "sources": manifest, "executed": False}
(ROOT / "docs/supabase-security-bundle.json").write_text(json.dumps(summary, indent=2) + "\n")
print(json.dumps(summary, indent=2))
