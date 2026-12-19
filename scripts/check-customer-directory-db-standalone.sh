#!/usr/bin/env bash
# Read-only from source, no sockets or DSNs: boot the native backend in single-user mode.
set -euo pipefail
umask 077
bindir="${MEDAR_TEST_PG_BIN:?Set the path to trusted PostgreSQL 17 binaries}"
sharedir="${MEDAR_TEST_PG_SHARE:?Set the matching PostgreSQL share directory}"
repo="$(cd "$(dirname "$0")/.." && pwd)"
export LD_LIBRARY_PATH="${MEDAR_TEST_PG_LIB:-}"
scratch="$(mktemp -d /tmp/medar-customer-standalone.XXXXXXXX)"
"$bindir/initdb" -D "$scratch/db" -L "$sharedir" -U medar_fixture --auth-local=reject --auth-host=reject --no-sync --locale=C.UTF-8 >/dev/null
{
 printf 'create role anon; create role authenticated; create role service_role bypassrls;\n\n'
 # With native -j mode, blank lines delimit completed commands. A whole file is one
 # entry; retain non-blank line structure for comments and PL/pgSQL.
 for f in "$repo"/supabase/migrations/*.sql "$repo/supabase/candidates/stage2-customer-directory.sql" "$repo/test/sql/customer-directory.sql"; do
  printf -- '-- Fixture step: %s\n' "${f##*/}"
  sed '/^[[:space:]]*$/d' "$f"; printf '\n\n'
 done
 printf "select 'MEDAR_CUSTOMER_TEST_END :'||count(*)||':'||version() from public.medar_crm_customer_commands;\n\n"
} | "$bindir/postgres" --single -j -D "$scratch/db" postgres > "$scratch/evidence.log" 2>&1
printf 'Evidence: %s\n' "$scratch/evidence.log"
grep -E 'NOTICE:  customer checks|MEDAR_CUSTOMER_TEST_END' "$scratch/evidence.log"
if grep -nE 'ERROR:|PANIC:|FATAL:' "$scratch/evidence.log"; then exit 1; fi
grep -q 'MEDAR_CUSTOMER_TEST_END :4:PostgreSQL 17' "$scratch/evidence.log"
