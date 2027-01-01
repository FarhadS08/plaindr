-- Who may write in a shared conversation, and what opening an invite does.
create schema test;
create table test.results (id serial primary key, name text, ok boolean);
create function test.check(name text, ok boolean) returns void language sql as
  $$ insert into test.results (name, ok) values (name, coalesce(ok, false)) $$;

-- Runs a statement as somebody who is signed in (or not, without an id).
-- Gives back the number of rows it changed, or the error code. The code of an
-- expired invite is also that of a failed assert, which `others` leaves out.
create function test.as_user(who uuid, statement text) returns text
  language plpgsql as $$
declare
  n bigint;
begin
  perform set_config('request.jwt.claim.sub', coalesce(who::text, ''), true);
  perform set_config('role',
    case when who is null then 'anon' else 'authenticated' end, true);
  execute statement;
  get diagnostics n = row_count;
  perform set_config('role', 'none', true);
  return n::text;
exception when others or assert_failure then
  return sqlstate;
end $$;

create function test.accept(who uuid, code text) returns text
  language plpgsql as $$
declare
  answer jsonb;
begin
  perform set_config('request.jwt.claim.sub', coalesce(who::text, ''), true);
  perform set_config('role',
    case when who is null then 'anon' else 'authenticated' end, true);
  answer := accept_invite(code);
  perform set_config('role', 'none', true);
  return (answer->>'organization_id') || ' ' || (answer->>'role');
exception when others or assert_failure then
  return sqlstate;
end $$;

-- a: owner, b: member, c: removed member, d: never in the organization
insert into auth.users
  select ('00000000-0000-0000-0000-0000000000' || x)::uuid, x || '@example.com'
  from unnest(array['a1','b1','c1','d1','e1','e2','f1','f2','a2']) x;
insert into organizations (id, name, slug, created_by) values
  ('10000000-0000-0000-0000-000000000000', 'One', 'one',
   '00000000-0000-0000-0000-0000000000a1');
insert into organization_members (organization_id, user_id, role)
  select '10000000-0000-0000-0000-000000000000',
         '00000000-0000-0000-0000-0000000000' || x, r
  from (values ('a1','owner'), ('b1','member'), ('c1','member')) v(x, r);

-- Everybody started a shared (2…) and a personal (3…) conversation.
insert into conversations (id, user_id, organization_id)
  select (p || '0000000-0000-0000-0000-0000000000' || x)::uuid,
         '00000000-0000-0000-0000-0000000000' || x,
         case p when '2' then '10000000-0000-0000-0000-000000000000'::uuid end
  from unnest(array['a1','b1','c1']) x, unnest(array['2','3']) p;
insert into messages (conversation_id, role, content)
  select id, 'user', 'before' from conversations;

delete from organization_members
  where user_id = '00000000-0000-0000-0000-0000000000c1';

-- ── messages ────────────────────────────────────────────────
create function test.messages(who text, chat text, allowed boolean, label text)
  returns void language plpgsql as $$
declare
  me uuid := ('00000000-0000-0000-0000-0000000000' || who)::uuid;
  n text := case when allowed then '1' else '0' end;
begin
  perform test.check(label || ': add', test.as_user(me, format(
    'insert into messages (conversation_id, role, content) values (%L, ''user'', ''new'')',
    chat)) = case when allowed then '1' else '42501' end);
  perform test.check(label || ': edit', test.as_user(me, format(
    'update messages set content = ''changed'' where conversation_id = %L and content = ''before''',
    chat)) = n);
  perform test.check(label || ': delete', test.as_user(me, format(
    'delete from messages where conversation_id = %L and content in (''before'', ''changed'')',
    chat)) = n);
end $$;

select test.messages('b1', '20000000-0000-0000-0000-0000000000b1', true,
  'member, own shared conversation');
select test.messages('b1', '30000000-0000-0000-0000-0000000000b1', true,
  'member, own personal conversation');
select test.messages('b1', '20000000-0000-0000-0000-0000000000a1', false,
  'member, shared conversation of a colleague');
select test.messages('c1', '20000000-0000-0000-0000-0000000000c1', false,
  'removed member, shared conversation they started');
select test.messages('c1', '30000000-0000-0000-0000-0000000000c1', true,
  'removed member, own personal conversation');
select test.messages('d1', '20000000-0000-0000-0000-0000000000a1', false,
  'stranger, shared conversation');
select test.messages('d1', '30000000-0000-0000-0000-0000000000a1', false,
  'stranger, personal conversation of somebody else');
select test.check('not signed in: add', test.as_user(null,
  'insert into messages (conversation_id, role, content)
   values (''20000000-0000-0000-0000-0000000000a1'', ''user'', ''new'')') = '42501');
insert into conversations (id, user_id) values
  ('40000000-0000-0000-0000-000000000000', '');
select test.check('not signed in: add to a conversation without an owner',
  test.as_user(null, 'insert into messages (conversation_id, role, content)
   values (''40000000-0000-0000-0000-000000000000'', ''user'', ''new'')') = '42501');
select test.check('removed member can''t move a message into the shared conversation',
  test.as_user('00000000-0000-0000-0000-0000000000c1',
    'update messages set conversation_id = ''20000000-0000-0000-0000-0000000000c1''
     where conversation_id = ''30000000-0000-0000-0000-0000000000c1''') = '42501');
select test.check('member still reads the shared conversation of a colleague',
  test.as_user('00000000-0000-0000-0000-0000000000b1',
    'select 1 from messages where conversation_id = ''20000000-0000-0000-0000-0000000000a1''') = '1');

-- ── conversations ───────────────────────────────────────────
create function test.chats(who text, chat text, allowed boolean, label text)
  returns void language plpgsql as $$
declare
  me uuid := ('00000000-0000-0000-0000-0000000000' || who)::uuid;
  n text := case when allowed then '1' else '0' end;
begin
  perform test.check(label || ': rename', test.as_user(me, format(
    'update conversations set title = ''new'' where id = %L', chat)) = n);
  perform test.check(label || ': make personal', test.as_user(me, format(
    'update conversations set organization_id = null where id = %L', chat)) = n);
  perform test.check(label || ': delete', test.as_user(me, format(
    'delete from conversations where id = %L', chat)) = n);
end $$;

select test.chats('c1', '20000000-0000-0000-0000-0000000000c1', false,
  'removed member, shared conversation they started');
select test.check('removed member still sees the shared conversation they started',
  test.as_user('00000000-0000-0000-0000-0000000000c1',
    'select 1 from conversations where id = ''20000000-0000-0000-0000-0000000000c1''') = '1');
select test.check('its message is untouched', (select count(*) = 1 from messages
  where conversation_id = '20000000-0000-0000-0000-0000000000c1' and content = 'before'));
select test.chats('b1', '20000000-0000-0000-0000-0000000000a1', false,
  'member, shared conversation of a colleague');
select test.chats('c1', '30000000-0000-0000-0000-0000000000c1', true,
  'removed member, own personal conversation');
select test.chats('b1', '20000000-0000-0000-0000-0000000000b1', true,
  'member, own shared conversation');

select test.check('member starts a shared conversation',
  test.as_user('00000000-0000-0000-0000-0000000000b1',
    'insert into conversations (user_id, organization_id) values
     (''00000000-0000-0000-0000-0000000000b1'', ''10000000-0000-0000-0000-000000000000'') returning id') = '1');
select test.check('removed member can''t start a shared conversation',
  test.as_user('00000000-0000-0000-0000-0000000000c1',
    'insert into conversations (user_id, organization_id) values
     (''00000000-0000-0000-0000-0000000000c1'', ''10000000-0000-0000-0000-000000000000'')') = '42501');
select test.check('anybody signed in starts a personal conversation',
  test.as_user('00000000-0000-0000-0000-0000000000d1',
    'insert into conversations (user_id) values
     (''00000000-0000-0000-0000-0000000000d1'') returning id') = '1');
select test.check('not signed in: start a conversation', test.as_user(null,
  'insert into conversations (user_id) values ('''')') = '42501');

-- ── invites ─────────────────────────────────────────────────
insert into org_invites (organization_id, code, email, role, invited_by, expires_at, accepted_at)
  select '10000000-0000-0000-0000-000000000000', code, email, role, 'a1',
         now() + days * interval '1 day', accepted
  from (values
    ('link',        null,             'member', 7, null),
    ('admin-link',  null,             'admin',  7, null),
    ('for-b',       'B1@example.com', 'admin',  7, null),
    ('for-f1',      'F1@example.com', 'admin',  7, null),
    ('old',         null,             'member', -1, null),
    ('used',        null,             'member', 7, now())
  ) v(code, email, role, days, accepted);

create function test.open(c text) returns boolean language sql as
  $$ select accepted_at is null and accepted_by is null from org_invites where code = c $$;
create function test.role_of(x text) returns text language sql as
  $$ select role from organization_members
     where user_id = '00000000-0000-0000-0000-0000000000' || x $$;

select test.check('member opens a link: gets in with their real role',
  test.accept('00000000-0000-0000-0000-0000000000b1', 'admin-link')
    = '10000000-0000-0000-0000-000000000000 member');
select test.check('member opens a link: it stays usable', test.open('admin-link'));
select test.check('member opens a link: role is unchanged', test.role_of('b1') = 'member');
select test.check('owner opens a link: gets in as owner',
  test.accept('00000000-0000-0000-0000-0000000000a1', 'link')
    = '10000000-0000-0000-0000-000000000000 owner');
select test.check('owner opens a link: it stays usable', test.open('link'));
select test.check('owner opens a link: still the owner', test.role_of('a1') = 'owner');
select test.check('the next person can use the link',
  test.accept('00000000-0000-0000-0000-0000000000d1', 'link')
    = '10000000-0000-0000-0000-000000000000 member');
select test.check('the link is used up then',
  (select accepted_at is not null
      and accepted_by = '00000000-0000-0000-0000-0000000000d1'
   from org_invites where code = 'link'));
select test.check('a used link lets nobody else in',
  test.accept('00000000-0000-0000-0000-0000000000f2', 'link') = 'P0003');

-- It is for one person. Left open, they could come back with it after being
-- removed.
select test.check('member accepts an invite to their address: real role',
  test.accept('00000000-0000-0000-0000-0000000000b1', 'for-b')
    = '10000000-0000-0000-0000-000000000000 member');
select test.check('member accepts an invite to their address: it is used up',
  not test.open('for-b'));
select test.check('an invite to another address is refused',
  test.accept('00000000-0000-0000-0000-0000000000f2', 'for-f1') = 'P0005');
select test.check('a refused invite stays usable', test.open('for-f1'));
select test.check('an invite to an address lets its owner in with the role',
  test.accept('00000000-0000-0000-0000-0000000000f1', 'for-f1')
    = '10000000-0000-0000-0000-000000000000 admin'
  and test.role_of('f1') = 'admin');
select test.check('an expired link is refused',
  test.accept('00000000-0000-0000-0000-0000000000f2', 'old') = 'P0004');
select test.check('a used link is refused, for members too',
  test.accept('00000000-0000-0000-0000-0000000000b1', 'used') = 'P0003');
select test.check('an unknown code is refused',
  test.accept('00000000-0000-0000-0000-0000000000f2', 'nothing') = 'P0002');
select test.check('somebody who isn''t signed in is refused',
  test.accept(null, 'admin-link') = '42501');
select test.check('nobody got in by a refused invite', test.role_of('f2') is null);

-- An account without an address doesn't match anybody's invite.
insert into auth.users values ('00000000-0000-0000-0000-0000000000f3', null);
insert into org_invites (organization_id, code, email, role, invited_by)
  values ('10000000-0000-0000-0000-000000000000', 'for-e1', 'e1@example.com', 'admin', 'a1');
select test.check('an account without an address is refused',
  test.accept('00000000-0000-0000-0000-0000000000f3', 'for-e1') = 'P0005');

-- The role comes from the organization of the invite, not from another one.
insert into organizations (id, name, slug, created_by) values
  ('10000000-0000-0000-0000-000000000002', 'Two', 'two',
   '00000000-0000-0000-0000-0000000000a2');
insert into organization_members (organization_id, user_id, role) values
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a2', 'owner'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000b1', 'admin');
insert into org_invites (organization_id, code, role, invited_by) values
  ('10000000-0000-0000-0000-000000000002', 'two', 'member', 'a2');
select test.check('the answer is the role in the organization of the invite',
  test.accept('00000000-0000-0000-0000-0000000000b1', 'two')
    = '10000000-0000-0000-0000-000000000002 admin');

-- ── links after somebody is gone ────────────────────────────
insert into organization_members (organization_id, user_id, role) values
  ('10000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-0000000000f2', 'member');
insert into org_invites (organization_id, code, role, invited_by) values
  ('10000000-0000-0000-0000-000000000000', 'second', 'member', 'a1');
select test.accept('00000000-0000-0000-0000-0000000000d1', 'second');
select test.check('a member leaves on their own',
  test.as_user('00000000-0000-0000-0000-0000000000f2',
    'delete from organization_members where user_id = ''00000000-0000-0000-0000-0000000000f2''') = '1');
select test.check('the links stay then', test.open('second'));
select test.check('the owner removes a member',
  test.as_user('00000000-0000-0000-0000-0000000000a1',
    'delete from organization_members where user_id = ''00000000-0000-0000-0000-0000000000d1''') = '1');
select test.check('they can''t come back with a link they opened before',
  test.accept('00000000-0000-0000-0000-0000000000d1', 'second') = 'P0002');
select test.check('invites to an address stay', test.open('for-e1'));
select test.check('links of other organizations stay', test.open('two'));
select test.check('used links stay as a record',
  (select count(*) = 1 from org_invites where code = 'link'));

select test.check('accept_invite looks for tables in its own schema first',
  (select proconfig from pg_proc where proname = 'accept_invite')
    = array['search_path=public, pg_temp']);

-- ── invites to the address of somebody who is removed ───────
create function test.join(x text, r text) returns void language sql as
  $$ insert into organization_members (organization_id, user_id, role) values
     ('10000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-0000000000' || x, r)
     on conflict (organization_id, user_id) do update set role = excluded.role $$;
create function test.invite(org text, c text, address text, r text) returns void language sql as
  $$ insert into org_invites (organization_id, code, email, role, invited_by)
     values (('10000000-0000-0000-0000-00000000000' || org)::uuid, c, address, r, 'a1') $$;
create function test.leaves(x text, remover text) returns text language sql as
  $$ select test.as_user(('00000000-0000-0000-0000-0000000000' || remover)::uuid, format(
     'delete from organization_members where organization_id = ''10000000-0000-0000-0000-000000000000'' and user_id = %L',
     '00000000-0000-0000-0000-0000000000' || x)) $$;

select test.join('d1', 'member'), test.join('e2', 'admin'), test.join('f2', 'member');
select test.invite('0', 'd-admin',  'D1@Example.com', 'admin'),
       test.invite('0', 'd-member', 'd1@example.com', 'member'),
       test.invite('2', 'd-two',    'd1@example.com', 'member'),
       test.invite('0', 'e-member', 'e2@example.com', 'member'),
       test.invite('0', 'f-member', 'f2@example.com', 'member');
select test.check('an admin removes a member with open invites to their address',
  test.leaves('d1', 'e2') = '1');
select test.check('the removed member can''t use an admin invite to their address',
  test.accept('00000000-0000-0000-0000-0000000000d1', 'd-admin') = 'P0002');
select test.check('the removed member can''t use a member invite to their address',
  test.accept('00000000-0000-0000-0000-0000000000d1', 'd-member') = 'P0002');
select test.check('invites to other people stay', test.open('e-member') and test.open('f-member'));
select test.check('they can still join another organization',
  test.accept('00000000-0000-0000-0000-0000000000d1', 'd-two')
    = '10000000-0000-0000-0000-000000000002 member');
select test.check('the owner removes an admin', test.leaves('e2', 'a1') = '1');
select test.check('the removed admin can''t use an invite to their address',
  test.accept('00000000-0000-0000-0000-0000000000e2', 'e-member') = 'P0002');
select test.check('whoever left on their own can use an invite to their address',
  test.leaves('f2', 'f2') = '1'
  and test.accept('00000000-0000-0000-0000-0000000000f2', 'f-member')
    = '10000000-0000-0000-0000-000000000000 member');
select test.invite('0', 'd-again', 'd1@example.com', 'member');
select test.check('a new invite after the removal works',
  test.accept('00000000-0000-0000-0000-0000000000d1', 'd-again')
    = '10000000-0000-0000-0000-000000000000 member');
select test.join('f3', 'member'), test.invite('0', 'e1-member', 'e1@example.com', 'member');
select test.check('removing an account without an address works',
  test.leaves('f3', 'a1') = '1');
select test.check('no other invite goes with it', test.open('e1-member'));

-- ── who creates invites ─────────────────────────────────────
create function test.creates(who uuid, org text, c text) returns text language sql as
  $$ select test.as_user(who, format(
     'insert into org_invites (organization_id, code, role, invited_by) values (%L, %L, ''member'', ''x'') returning id',
     '10000000-0000-0000-0000-00000000000' || org, c)) $$;
select test.check('the owner creates an invite',
  test.creates('00000000-0000-0000-0000-0000000000a1', '0', 'by-a') = '1');
select test.check('an admin creates an invite',
  test.creates('00000000-0000-0000-0000-0000000000f1', '0', 'by-f') = '1');
select test.check('a member can''t create an invite',
  test.creates('00000000-0000-0000-0000-0000000000d1', '0', 'by-d') = '42501');
select test.check('an admin of another organization can''t create an invite',
  test.creates('00000000-0000-0000-0000-0000000000f1', '2', 'by-f2') = '42501');
select test.check('not signed in: create an invite',
  test.creates(null, '0', 'by-nobody') = '42501');

select test.check('somebody has very many organizations',
  test.as_user('00000000-0000-0000-0000-0000000000a1',
    'select create_organization(''Many'', ''many-'' || n) from generate_series(1, 21) n') = '21');
select test.check('one request can''t invite to all of them',
  test.as_user('00000000-0000-0000-0000-0000000000a1',
    'insert into org_invites (organization_id, code, role, invited_by)
     select id, ''many-'' || id, ''member'', ''x'' from organizations where slug like ''many-%''') = '54000');

-- ── who joins directly ──────────────────────────────────────
create function test.joins_directly(x text, who_adds text) returns text language sql as
  $$ select test.as_user(('00000000-0000-0000-0000-0000000000' || who_adds)::uuid, format(
     'insert into organization_members (organization_id, user_id, role) values
      (''10000000-0000-0000-0000-000000000000'', %L, ''member'') on conflict do nothing',
     '00000000-0000-0000-0000-0000000000' || x)) $$;
create function test.becomes_member(x text) returns text language sql as
  $$ select test.as_user('00000000-0000-0000-0000-0000000000a1', format(
     'update organization_members set role = ''member'' where organization_id = ''10000000-0000-0000-0000-000000000000'' and user_id = %L',
     '00000000-0000-0000-0000-0000000000' || x)) $$;
select test.check('nobody adds themselves', test.joins_directly('f1', 'f1') = '42501'
  and test.joins_directly('f3', 'f3') = '42501');
select test.check('the owner adds somebody else', test.joins_directly('f3', 'a1') = '1');
select test.check('anybody signed in creates an organization',
  test.as_user('00000000-0000-0000-0000-0000000000f3',
    'select create_organization(''Three'', ''three'')') = '1');
select test.check('they own it', (select m.role = 'owner'
  from organization_members m join organizations o on o.id = m.organization_id
  where o.slug = 'three' and m.user_id = '00000000-0000-0000-0000-0000000000f3'));

-- ── admins who are demoted or removed ───────────────────────
insert into auth.users values ('00000000-0000-0000-0000-0000000000e3', 'E3@Example.com');
select test.join('e3', 'admin'),
       test.invite('0', 'x-link', null, 'member'),
       test.invite('0', 'x-admin', 'x@example.com', 'admin'),
       test.invite('0', 'x-member', 'x@example.com', 'member'),
       test.invite('0', 'e3-member', 'e3@example.com', 'member');
select test.check('the owner demotes an admin', test.becomes_member('e3') = '1');
select test.check('links and admin invites go then',
  not exists (select 1 from org_invites where code in ('x-link', 'x-admin')));
select test.check('invites for ordinary members stay then',
  test.open('x-member') and test.open('e3-member'));
select test.join('e3', 'admin'), test.invite('0', 'y-admin', 'x@example.com', 'admin');
select test.check('the owner removes an admin whose address has capitals',
  test.leaves('e3', 'a1') = '1');
select test.check('admin invites and those to their address go then',
  not exists (select 1 from org_invites where code in ('y-admin', 'e3-member')));
select test.check('the functions look for tables in their own schema first',
  (select count(*) = 3 from pg_proc
   where proname in ('_drop_admin_invites', '_invite_needs_admin', '_no_self_join')
     and proconfig = array['search_path=public, pg_temp']));

-- For run.sh: waits until the named session waits for a lock or has finished.
create table test.done (yes boolean);
create procedure test.wait_for(session text) language plpgsql as $$
begin
  for i in 1..100 loop
    perform pg_stat_clear_snapshot();
    exit when exists (select 1 from test.done)
      or exists (select 1 from pg_stat_activity
      where application_name = session and wait_event_type = 'Lock');
    perform pg_sleep(0.1);
  end loop;
end $$;
