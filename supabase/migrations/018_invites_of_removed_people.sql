-- Whoever is removed from an organization doesn't come back on their own.
-- [SECURITY]
--
--   1. Removing somebody else from an organization also deletes its unused
--      invites to that person's current email address. 017 did that for links.
--      Whoever leaves on their own can still use an invite to their address.
--   2. An admin who is removed or demoted at the moment of creating a link, an
--      admin invite or (when removed) an invite to their own address can't keep
--      it: either it is there first and is deleted with the others, or creating
--      it is refused.
--   3. Nobody adds themselves as a member directly, as an admin could at the
--      moment of being removed. People join with accept_invite() or by creating
--      an organization.
--
-- As in 016, invites for ordinary members to other people's addresses stay when
-- an admin goes. The owner sees them in the list and can revoke them.
--
-- Run it after 017. It is safe to run more than once, and running it changes no
-- data. If it stops with a lock timeout, nothing has changed: run it again. If
-- an older file is ever run again, run all later ones again too, in order.
--
-- To undo it: run only the statement for _drop_admin_invites() from 017 again,
-- then
--   drop trigger trg_invite_needs_admin on org_invites;
--   drop function _invite_needs_admin();
--   drop trigger trg_no_self_join on organization_members;
--   drop function _no_self_join();
--
-- supabase/tests/run.sh checks it on a local database.

begin;

set local lock_timeout = '5s';

-- One delete for everything: with two, removals at the same moment could block
-- each other.
create or replace function _drop_admin_invites()
  returns trigger language plpgsql security definer
  set search_path = public, pg_temp as $$
declare
  lost_admin boolean := old.role in ('owner', 'admin')
    and (tg_op = 'DELETE' or new.role = 'member');
  was_removed boolean := tg_op = 'DELETE' and old.user_id <> current_user_id();
  address text;
begin
  -- When the organization is deleted, its invites go with it.
  if not (lost_admin or was_removed)
     or not exists (select 1 from organizations where id = old.organization_id) then
    return null;
  end if;
  -- Waits for invites that are being created, so that the delete sees them. Not
  -- for ordinary members: they create none, and an admin who removes members
  -- without a break could hold up their own removal.
  if lost_admin then
    perform pg_advisory_xact_lock(
      hashtext('org_invites'), hashtext(old.organization_id::text));
  end if;
  if was_removed then
    select lower(u.email) into address from auth.users u
      where u.id::text = old.user_id;
  end if;
  delete from org_invites
    where organization_id = old.organization_id
      and accepted_at is null
      and (email is null
           or (lost_admin and role = 'admin')
           or lower(email) = address);
  return null;
end;
$$;

-- The policy for new invites looks at the membership as it was when the request
-- began, so a removal at the same moment would miss the new invite. This looks
-- again at the end. Creating an invite never waits for the lock: otherwise
-- somebody could hold up their own removal, or the deletion of the
-- organization, by creating invites without a break.
create or replace function _invite_needs_admin()
  returns trigger language plpgsql security definer
  set search_path = public, pg_temp as $$
declare
  org uuid;
begin
  -- The SQL editor and the server's own key have no user. The policy refuses
  -- everybody else who isn't signed in.
  if current_user_id() = '' then
    return null;
  end if;
  -- The app sends one. Thousands would use up the locks of the whole server.
  if (select count(distinct organization_id) from added) > 20 then
    raise exception 'too many organizations in one request' using errcode = '54000';
  end if;
  for org in select distinct organization_id from added loop
    -- Also fails while a removal is waiting, so that it gets its turn.
    if not pg_try_advisory_xact_lock_shared(
      hashtext('org_invites'), hashtext(org::text)) then
      raise exception 'somebody is being removed right now, please try again'
        using errcode = '55P03';
    end if;
    if not is_org_admin(org) then
      raise exception 'only admins can invite people' using errcode = '42501';
    end if;
  end loop;
  return null;
end;
$$;

drop trigger if exists trg_invite_needs_admin on org_invites;
create trigger trg_invite_needs_admin
  after insert on org_invites
  referencing new table as added
  for each statement execute function _invite_needs_admin();

-- accept_invite() and create_organization() run as their owner, so this only
-- meets direct requests.
create or replace function _no_self_join()
  returns trigger language plpgsql
  set search_path = public, pg_temp as $$
begin
  if current_user in ('authenticated', 'anon')
     and new.user_id = current_user_id() then
    raise exception 'people join with an invite' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_no_self_join on organization_members;
create trigger trg_no_self_join
  before insert on organization_members
  for each row execute function _no_self_join();

commit;
