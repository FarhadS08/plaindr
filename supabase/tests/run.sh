#!/usr/bin/env bash
# Applies all migrations to a new, empty Postgres on this computer and checks
# who may do what. It never touches a real database.
#
#   supabase/tests/run.sh        all migrations
#   supabase/tests/run.sh 016    only those up to 016
set -euo pipefail
cd "$(dirname "$0")"

last="${1:-999}"
dir="$(mktemp -d)"
trap 'pg_ctl -D "$dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$dir"' EXIT

# A local setup of Postgres must not lead to another database.
unset PGSERVICE PGHOSTADDR PGDATABASE PGPORT PGDATA
export LC_ALL=C PGOPTIONS='-c client_min_messages=warning'

initdb -D "$dir/data" -U postgres -A trust >/dev/null
# Only a socket in the temporary folder, so it can't meet another Postgres.
pg_ctl -D "$dir/data" -w -l "$dir/log" \
  -o "-c listen_addresses='' -k $dir" start >/dev/null || { cat "$dir/log"; exit 1; }
sql() { psql -X -q -v ON_ERROR_STOP=1 -h "$dir" -U postgres -d postgres "$@"; }

sql -f setup.sql
for file in ../migrations/*.sql; do
  number="$(basename "$file" | cut -c1-3)"
  if [[ "$number" > "$last" ]]; then break; fi
  sql -f "$file"
  applied="$file"
done
# A migration may be run a second time by accident.
sql -f "$applied"

sql -o /dev/null -f access.sql

person() { echo "'00000000-0000-0000-0000-0000000000$1'"; }
new_link() {
  sql -c "insert into org_invites (organization_id, code, role, invited_by)
    values ('10000000-0000-0000-0000-000000000000', '$1', 'member', 'a1')"
}

# Two people open the same link at the same moment. The first one only finishes
# when the second one is seen waiting, or after ten seconds.
new_link at-once
sql -o /dev/null <<SQL &
begin;
select test.accept($(person e1), 'at-once');
select pg_advisory_lock(1);
call test.wait_for('second');
commit;
SQL
first=$!
until [[ "$(sql -At -c "select count(*) from pg_locks where locktype = 'advisory'")" == 1 ]]; do
  sleep 0.1
done
second="$(PGAPPNAME=second sql -At -c "select test.accept($(person e2), 'at-once')")"
wait "$first"
sql -o /dev/null -c "select test.check('one link lets only one of two people in',
  '$second' = 'P0003' and test.role_of('e1') = 'member' and test.role_of('e2') is null)"

# An admin opens a link again and again while the owner removes them.
new_link again
echo "select test.accept($(person f1), 'again');" > "$dir/again.sql"
pgbench -n -h "$dir" -U postgres -c 4 -j 2 -T 4 -f "$dir/again.sql" postgres >/dev/null 2>&1 &
again=$!
removed=0
for _ in 1 2 3 4 5 6 7 8 9 10; do
  sleep 0.2
  if sql -c begin -c "delete from organization_members where user_id = $(person f1)" \
    -c rollback 2>/dev/null; then removed=$((removed + 1)); fi
done
wait "$again"
sql -o /dev/null -c "select test.check('opening a link can''t block a removal',
  $removed = 10 and test.open('again'))"

sql -At -c "select case when ok then 'ok      ' else 'FAILED  ' end || name
  from test.results order by id"
failed="$(sql -At -c "select count(*) from test.results where not ok")"
echo "$failed failed"
[[ "$failed" == 0 ]]
