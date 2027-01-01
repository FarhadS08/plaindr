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

# Runs two statements at the same moment. The first one only finishes when the
# second one is seen waiting or has finished, or after ten seconds.
first_and_second() {
  sql -c "delete from test.done"
  sql -o /dev/null <<SQL &
begin;
$1;
select pg_advisory_lock(1);
call test.wait_for('second');
commit;
SQL
  local first=$!
  until [[ "$(sql -At -c "select count(*) from pg_locks where locktype = 'advisory' and classid = 0 and objid = 1")" == 1 ]]; do
    sleep 0.1
  done
  second="$(PGAPPNAME=second sql -At -c "$2" -c "insert into test.done values (true)")"
  wait "$first"
}

# Two people open the same link at the same moment.
new_link at-once
first_and_second "select test.accept($(person e1), 'at-once')" \
  "select test.accept($(person e2), 'at-once')"
sql -o /dev/null -c "select test.check('one link lets only one of two people in',
  '$second' = 'P0003' and test.role_of('e1') = 'member' and test.role_of('e2') is null)"

# An admin creates an invite while the owner removes them.
sql -o /dev/null -c "select test.join('e2', 'admin')"
first_and_second "select test.creates($(person e2), '0', 'last-minute')" \
  "select test.leaves('e2', 'a1')"
sql -o /dev/null -c "select test.check('an invite made during the removal is gone too',
  '$second' = '1' and not exists (select 1 from org_invites where code = 'last-minute'))"

# The other way round: the removal is first.
sql -o /dev/null -c "select test.join('e2', 'admin')"
first_and_second "select test.leaves('e2', 'a1')" \
  "select test.creates($(person e2), '0', 'too-late')"
sql -o /dev/null -c "select test.check('a removed admin is refused when the removal is first',
  '$second' = '55P03' and not exists (select 1 from org_invites where code = 'too-late'))"

# An admin creates a link while the owner makes them a member, in both orders.
demote="select test.becomes_member('e2')"
sql -o /dev/null -c "select test.join('e2', 'admin')"
first_and_second "select test.creates($(person e2), '0', 'demoted-1')" "$demote"
sql -o /dev/null -c "select test.check('a link made during the demotion is gone too',
  '$second' = '1' and not exists (select 1 from org_invites where code = 'demoted-1'))"
sql -o /dev/null -c "select test.join('e2', 'admin')"
first_and_second "$demote" "select test.creates($(person e2), '0', 'demoted-2')"
sql -o /dev/null -c "select test.check('a demoted admin is refused when the demotion is first',
  '$second' = '55P03' and not exists (select 1 from org_invites where code = 'demoted-2'))"

# An admin's request begins before the removal and ends after it.
sql -o /dev/null -c "select test.join('e2', 'admin')"
sql -At -c "select test.as_user($(person e2), 'insert into org_invites
  (organization_id, code, role, invited_by)
  select ''10000000-0000-0000-0000-000000000000'', ''long'', ''member'', ''x''
  from pg_sleep(1.5)')" > "$dir/long" &
long=$!
sleep 0.5
sql -o /dev/null -c "select test.leaves('e2', 'a1')"
wait "$long"
sql -o /dev/null -c "select test.check('a request that ends after the removal is refused',
  '$(cat "$dir/long")' = '42501' and not exists (select 1 from org_invites where code = 'long'))"

# Two admins create invites at the same moment.
first_and_second "select test.creates($(person a1), '0', 'both-1')" \
  "select test.creates($(person f1), '0', 'both-2')"
sql -o /dev/null -c "select test.check('two people can create invites at once',
  '$second' = '1' and test.open('both-1') and test.open('both-2'))"

# An admin adds themselves again while the owner removes them.
sql -o /dev/null -c "select test.join('e2', 'admin')"
first_and_second "select test.leaves('e2', 'a1')" "select test.joins_directly('e2', 'e2')"
sql -o /dev/null -c "select test.check('a removed admin can''t add themselves again',
  '$second' = '42501' and test.role_of('e2') is null)"

# An admin creates masses of invites without a break, and there are many already.
# They go on when they are refused. The owner's attempts are rolled back, so they
# all meet the same situation.
sql -o /dev/null -c "select test.join('e2', 'admin')" \
  -c "insert into org_invites (organization_id, code, email, role, invited_by)
    select '10000000-0000-0000-0000-000000000000', gen_random_uuid(),
           n || '@many.example', 'member', 'x' from generate_series(1, 100000) n" \
  -c "insert into organization_members (organization_id, user_id)
    select '10000000-0000-0000-0000-000000000000', gen_random_uuid()
    from generate_series(1, 40)"
cat > "$dir/flood.sql" <<SQL
begin;
select test.as_user($(person e2), 'insert into org_invites (organization_id, code, role, invited_by)
  select ''10000000-0000-0000-0000-000000000000'', gen_random_uuid(), ''member'', ''x''
  from generate_series(1, 20000)');
rollback;
SQL
# One invite per request, and these are saved.
echo "select test.creates($(person e2), '0', gen_random_uuid()::text);" > "$dir/single.sql"
# They add and remove made-up members.
cat > "$dir/members.sql" <<SQL
\\set n random(1, 1000000000)
select test.as_user($(person e2), 'insert into organization_members (organization_id, user_id, role)
  select ''10000000-0000-0000-0000-000000000000'', ''made-up-:n-'' || i, ''member''
  from generate_series(1, 50) i');
select test.as_user($(person e2),
  'delete from organization_members where user_id like ''made-up-:n-%''');
SQL
under_flood() {
  local done=yes
  sql -c begin -c "set local statement_timeout = '5s'" -c "$2" -c rollback 2>/dev/null || done=no
  sql -o /dev/null -c "select test.check('masses of requests can''t block $1 ($kind)', '$done' = 'yes')"
}
for kind in flood:10 single:5 single:10 members:10; do
  pgbench -n -h "$dir" -U postgres -c "${kind#*:}" -j 2 -T 30 -f "$dir/${kind%:*}.sql" postgres >/dev/null 2>&1 &
  flood=$!
  sleep 1
  under_flood "a removal" "delete from organization_members where user_id = $(person e2)"
  under_flood "a demotion" "update organization_members set role = 'member' where user_id = $(person e2)"
  # Made-up members can hold this up for a while, also without these rules.
  if [[ "$kind" != members:* ]]; then
    under_flood "deleting the organization" \
      "delete from organizations where id = '10000000-0000-0000-0000-000000000000'"
  fi
  sql -o /dev/null -c "select test.check('the masses of requests went on until the end ($kind)',
    (select count(*) = ${kind#*:} from pg_stat_activity where application_name = 'pgbench'))"
  kill "$flood" 2>/dev/null || true
  wait "$flood" 2>/dev/null || true
  # Their sessions end only after the request they are in.
  until [[ "$(sql -At -c "select count(*) from pg_stat_activity where application_name = 'pgbench'")" == 0 ]]; do
    sleep 0.1
  done
done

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
