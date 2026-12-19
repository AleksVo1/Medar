#!/usr/bin/env bash
# Offline evidence, emits audit log only. Pass path to the exact staged source worktree as arg1.
set -euo pipefail
umask 077
repo="$(cd "$(dirname "$0")/.." && pwd)"
bindir="${MEDAR_TEST_PG_BIN:?Set the path to trusted PostgreSQL 17 binaries}"
sharedir="${MEDAR_TEST_PG_SHARE:?Set the matching share directory}"
export LD_LIBRARY_PATH="${MEDAR_TEST_PG_LIB:-}"
d="$(mktemp -d /tmp/medar-stage5-pg.XXXXXXXX)"
"$bindir/initdb" -D "$d/db" -L "$sharedir" -U medar_fixture --auth-local=reject --auth-host=reject --no-sync --locale=C.UTF-8 >/dev/null
{
  printf 'create role anon; create role authenticated; create role service_role bypassrls;\n\n'
  for f in "$repo"/supabase/migrations/*.sql "$repo/supabase/candidates/stage1-shared-pos.sql" "$repo/supabase/candidates/stage2-customer-directory.sql" "$repo/supabase/candidates/stage3-gift-drafts.sql" "$repo/supabase/candidates/stage4-overview.sql" "$repo/supabase/candidates/stage5-restock-email.sql" "$repo/test/sql/shared-pos.sql" "$repo/test/sql/customer-directory.sql" "$repo/test/sql/gift-drafts.sql" "$repo/test/sql/overview.sql" "$repo/test/sql/restock-email.sql"; do
    printf -- '-- Fixture step: %s\n' "${f##*/}"; sed '/^[[:space:]]*$/d' "$f"; printf '\n\n'
  done
  printf "select 'MEDAR_STAGE5:'||(select count(*) from medar_pos_receipts)||':'||(select count(*) from medar_crm_customer_commands)||':'||(select count(*) from medar_gift_draft_commands)||':'||(select count(*) from medar_restock_subscriptions)||':'||version();\n\n"
} | "$bindir/postgres" --single -j -D "$d/db" postgres > "$d/evidence.log" 2>&1
cat "$d/evidence.log"
grep -q 'MEDAR_STAGE5:5:4:5:2:PostgreSQL 17' "$d/evidence.log"
! grep -E 'ERROR:|PANIC:|FATAL:' "$d/evidence.log"
