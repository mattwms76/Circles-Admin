#!/usr/bin/env bash
# Author: Grok
# CI toolchain setup ONLY, never a database/service installer. Uses official source bytes.
set -euo pipefail
VERSION=17.11
SHA256=dd27f2b3c59e73ed14aa3324901242bf69a032a6347805f274e6260322d42979
PREFIX="${1:?Usage: install-postgres17-ci.sh /new/absolute/toolchain/prefix}"
[[ "$PREFIX" == /* && "$PREFIX" != *://* && ! -e "$PREFIX" ]] || { echo 'Use a new absolute local prefix' >&2; exit 64; }
BUILD="$(mktemp -d /tmp/circles-pg17-ci-build.XXXXXX)"
trap 'rm -rf "$BUILD"' EXIT
cd "$BUILD"
curl --fail --location --proto '=https' --tlsv1.2 --retry 3 --connect-timeout 20 --max-time 300 \
  --output "postgresql-$VERSION.tar.bz2" "https://ftp.postgresql.org/pub/source/v$VERSION/postgresql-$VERSION.tar.bz2"
# Pin independently of network checksum retrieval; never execute unverified source.
printf '%s  %s\n' "$SHA256" "postgresql-$VERSION.tar.bz2" | sha256sum --check --strict -
tar -xjf "postgresql-$VERSION.tar.bz2"
cd "postgresql-$VERSION"
./configure --prefix="$PREFIX" --without-readline --without-zlib --without-icu
make -j2
make install
"$PREFIX/bin/postgres" --version | grep -Fx "postgres (PostgreSQL) $VERSION"
echo "Official source checksum verified; PostgreSQL $VERSION tools installed at $PREFIX. No cluster started."
