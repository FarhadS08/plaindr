-- Writing in shared conversations, and invite links that stay open.  [SECURITY]
--
--   1. Somebody who is no longer in an organization can't change its shared
--      conversations, also not those they started: no adding, editing or
--      deleting messages, no deleting the conversation, and no taking it out
--      of the organization to do any of that there. They still see the ones
--      they started, and their personal conversations stay theirs.
--   2. A member who opens an invite link of their own organization gets in,
--      but doesn't use the link up for the person it was made for. An invite
--      to an email address is for that person alone, so it is used up as
--      before.
--   3. Because links stay open now, removing somebody else from an
--      organization deletes its unused links. Otherwise the removed person
--      could come back with one. 016 did that only for admins. Whoever leaves
--      on their own as an ordinary member changes no links.
--   4. Two people who open the same link at the same moment can't both use it.
--   5. accept_invite() answers with the role the person really has, not with
--      the one in the invite.
--   6. Somebody who isn't signed in can't create conversations or messages.
--
-- Run it after 016. It is safe to run more than once, and running it changes no
-- data. If it stops with a lock timeout, nothing has changed: run it again. If
-- an older file is ever run again, run all later ones again too, in order.
--
-- To undo it: run only the drop and create statements for "conversation scope
-- write" and "message scope write" from 009, and those for accept_invite() from 008 and for
-- _drop_admin_invites() from 016 again.
--
-- supabase/tests/run.sh checks it on a local database.

begin;

-- Changing a rule waits for open transactions, and everybody else waits behind
-- it. Rather give up than hold up the site.
set local lock_timeout = '5s';
-- In the order in which saving a message locks them.
lock table messages, conversations;

-- These come back when 006 is run again, and would allow what this file forbids.
drop policy if exists "conversation owner" on conversations;
drop policy if exists "message owner"      on messages;

drop policy if exists "conversation scope write" on conversations;
create policy "conversation scope write" on conversations
  for all using (
    user_id = current_user_id()
    and user_id <> ''
    and (organization_id is null or is_org_member(organization_id))
  )
  with check (
    user_id = current_user_id()
    and user_id <> ''
    and (organization_id is null or is_org_member(organization_id))
  );

drop policy if exists "message scope write" on messages;
create policy "message scope write" on messages
  for all using (
    exists (
      select 1 from conversations c
      where c.id = messages.conversation_id
        and c.user_id = current_user_id()
        and c.user_id <> ''
        and (c.organization_id is null or is_org_member(c.organization_id))
    )
  )
  with check (
    exists (
      select 1 from conversations c
      where c.id = messages.conversation_id
        and c.user_id = current_user_id()
        and c.user_id <> ''
        and (c.organization_id is null or is_org_member(c.organization_id))
    )
  );

create or replace function accept_invite(p_code text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_temp
as $$
declare
  uid       text;
  mail      text;
  inv       org_invites%rowtype;
  joined    boolean;
  real_role text;
begin
  uid := auth.uid()::text;
  if uid is null or uid = '' then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  -- Removing a member locks the membership first and then the invites. Taking
  -- the locks of a member in the same order here keeps them from blocking their
  -- own removal.
  select * into inv from org_invites where code = p_code;
  perform 1 from organizations
    where id = inv.organization_id for key share;
  perform 1 from organization_members
    where organization_id = inv.organization_id and user_id = uid
    for no key update;

  -- Whoever comes second waits here, and then sees that the invite is used.
  select * into inv from org_invites where code = p_code for update;
  if not found then
    raise exception 'invite not found' using errcode = 'P0002';
  end if;

  if inv.accepted_at is not null then
    raise exception 'invite already used' using errcode = 'P0003';
  end if;
  if inv.expires_at < now() then
    raise exception 'invite expired' using errcode = 'P0004';
  end if;

  if inv.email is not null then
    select email into mail from auth.users where id = uid::uuid;
    if lower(mail) is distinct from lower(inv.email) then
      raise exception 'invite is for a different email' using errcode = 'P0005';
    end if;
  end if;

  insert into organization_members (organization_id, user_id, role)
  values (inv.organization_id, uid, inv.role)
  on conflict (organization_id, user_id) do nothing;
  joined := found;

  if joined or inv.email is not null then
    update org_invites
       set accepted_at = now(), accepted_by = uid
     where id = inv.id;
  end if;

  select role into real_role from organization_members
   where organization_id = inv.organization_id and user_id = uid;

  return jsonb_build_object(
    'organization_id', inv.organization_id,
    'role', real_role
  );
end;
$$;

revoke all on function accept_invite(text) from public;
grant execute on function accept_invite(text) to authenticated;

create or replace function _drop_admin_invites()
  returns trigger language plpgsql security definer
  set search_path = public as $$
begin
  if old.role in ('owner', 'admin')
     and (tg_op = 'DELETE' or new.role = 'member') then
    delete from org_invites
      where organization_id = old.organization_id
        and accepted_at is null
        and (role = 'admin' or email is null);
  elsif tg_op = 'DELETE' and old.user_id <> current_user_id() then
    delete from org_invites
      where organization_id = old.organization_id
        and accepted_at is null
        and email is null;
  end if;
  return null;
end;
$$;

commit;
