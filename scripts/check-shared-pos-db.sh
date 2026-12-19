#!/usr/bin/env bash
# Offline QA only: always initializes an empty isolated Unix-domain cluster; never accepts a DSN.
set -euo pipefail
umask 077
bindir="${MEDAR_TEST_PG_BIN:?Set the path to trusted PostgreSQL 17 binaries}"
sharedir="${MEDAR_TEST_PG_SHARE:?Set the matching PostgreSQL share directory}"
repo="$(cd "$(dirname "$0")/.." && pwd)"
export LD_LIBRARY_PATH="${MEDAR_TEST_PG_LIB:-}"
scratch="$(mktemp -d /tmp/medar-pos-db.XXXXXXXX)"
export PGHOST="$scratch" PGPORT=54981 PGUSER=medar_fixture PGDATABASE=postgres
unset PGPASSWORD PGCONNECT_TIMEOUT PGSERVICE PGSERVICEFILE PGOPTIONS PGPASSFILE
"$bindir/initdb" -D "$scratch/db" -L "$sharedir" -U "$PGUSER" --auth-local=trust --auth-host=reject --no-sync --locale=C.UTF-8 >/dev/null
trap '"$bindir/pg_ctl" stop -m fast -w -D "$scratch/db" >/dev/null 2>&1 || true' EXIT
"$bindir/pg_ctl" start -w -D "$scratch/db" -l "$scratch/log" -o "-k $scratch -p $PGPORT -c listen_addresses='' -c fsync=off" >/dev/null
psql=("$bindir/psql" -X -w -v ON_ERROR_STOP=1)
"${psql[@]}" -c 'create role anon; create role authenticated; create role service_role bypassrls;' >/dev/null
for f in "$repo"/supabase/migrations/*.sql; do "${psql[@]}" -q -f "$f"; done
"${psql[@]}" -q -f "$repo/supabase/candidates/stage1-shared-pos.sql"
"${psql[@]}" -q -f "$repo/test/sql/shared-pos.sql"
# Independent connections contend on the sole last unit. Exactly one writes and both remain stable on replay.
sql='set role service_role; select medar_cod_pos_create_v1'
item='[{"productId":"prom-910009","quantity":1,"variantIndex":0,"salesUnit":"piece","expectedUnitPriceMinor":1000}]'
actor='10000000-1111-4111-8111-100000000001'
"${psql[@]}" -Atq -c "$sql('10000000-0000-4000-8000-000000000001','$actor','cash','$item',1000)" > "$scratch/client1" & p1=$!
"${psql[@]}" -Atq -c "$sql('10000000-0000-4000-8000-000000000002','$actor','cash','$item',1000)" > "$scratch/client2" & p2=$!
wait "$p1" && wait "$p2"
grep -q '"created": true' "$scratch"/client*
grep -q '"error": "stock_changed"' "$scratch"/client*
result=$("${psql[@]}" -Atq -c "select (select count(*) from medar_pos_receipts where lines->0->>'productId'='prom-910009')||':'||(select stock_quantity_milli from medar_prom_catalog_products where product_id='prom-910009')||':'||(select revision from medar_prom_catalog_products where product_id='prom-910009')")
test "$result" = '1:0:4'
# Contend POS with existing shared draft reservation for the last available unit.
sql2='set role service_role; select medar_cod_draft_reserve_v1'
item2='[{"productId":"prom-910010","quantity":1,"variantIndex":0,"salesUnit":"piece","expectedUnitPriceMinor":1000}]'
cart2='[{"productId":"prom-910010","quantity":1,"variantIndex":0}]'
"${psql[@]}" -Atq -c "$sql('10000000-0000-4000-8000-000000000003','$actor','cash','$item2',1000)" > "$scratch/client3" & p1=$!
"${psql[@]}" -Atq -c "$sql2(repeat('7',64),repeat('8',64),'$cart2')" > "$scratch/client4" & p2=$!
wait "$p1" && wait "$p2"
test "$(grep -l '"created": true' "$scratch"/client[34] | wc -l)" = 1
test "$(grep -lE 'stock_changed|insufficient_stock' "$scratch"/client[34] | wc -l)" = 1
test "$("${psql[@]}" -Atq -c "select medar_pickup_units_v1(product_id,stock_quantity_milli) from medar_prom_catalog_products where product_id='prom-910010'")" = 0
printf 'POS↔POS and POS↔draft independent connection serialization PASS\n'
"${psql[@]}" -Atq -c 'select version()'
