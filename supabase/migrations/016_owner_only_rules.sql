-- Only the owner manages admins and edits the organization profile.
--
-- The app has these rules already, but the browser can also reach the
-- database directly, so they have to hold here too:
--   1. Admins manage ordinary members. Only an owner changes or removes an
--      admin. Everybody can still leave on their own.
--   2. Only an owner edits the profile columns of an organization. Admins can
--      still rename it. Nobody changes its slug or creator.
--   3. Somebody who stops being an admin can't come back with an old invite:
--      the organization's unused invite links and admin invites are deleted
--      then. Invites to an email address for ordinary members stay.
--   4. A member always has an id. An empty one would match everybody who isn't
--      signed in.
--   5. A membership never moves to another person or organization. That would
--      go around the guards for the last owner and for invites.
--
-- Run it after 013. If 013 is ever run again, run this again too. Safe to run
-- more than once, and running it changes no data.
--
-- To undo it: run only the statement for "admins update non-owner" from 013
-- and only the one for "admins or self remove" from 006 again (not the whole
-- files), then
--   drop trigger trg_owner_only_org_profile on organizations;
--   drop trigger trg_drop_admin_invites on organization_members;
--   drop trigger trg_membership_stays on organization_members;
--   alter table organization_members drop constraint organization_members_has_user;

begin;

alter table organization_members
  drop constraint if exists organization_members_has_user;
alter table organization_members
  add constraint organization_members_has_user check (user_id <> '');

-- `using` looks at the row as it is, `with check` at the row as it will be.
drop policy if exists "admins update non-owner" on organization_members;
drop policy if exists "admins update member"    on organization_members;
create policy "admins update member" on organization_members
  for update using (
    is_org_admin(organization_id) and role = 'member'
  )
  with check (
    is_org_admin(organization_id) and role <> 'owner'
  );

drop policy if exists "admins or self remove" on organization_members;
create policy "admins or self remove" on organization_members
  for delete using (
    user_id = current_user_id()
    or is_org_owner(organization_id)
    or (is_org_admin(organization_id) and role = 'member')
  );

-- A policy can't tell which columns change, so a trigger does.
create or replace function _owner_only_org_profile()
  returns trigger language plpgsql security definer
  set search_path = public as $$
begin
  -- The SQL editor has no role here, and the server's own key has this one.
  if coalesce(auth.role(), '') in ('', 'service_role') then
    return new;
  end if;
  if (new.slug, new.created_by) is distinct from (old.slug, old.created_by) then
    raise exception 'the slug and creator of an organization never change'
      using errcode = '42501';
  end if;
  if (new.industry, new.organization_size, new.compliance_requirements,
      new.data_residency, new.notes)
     is distinct from
     (old.industry, old.organization_size, old.compliance_requirements,
      old.data_residency, old.notes)
     and not is_org_owner(old.id) then
    raise exception 'only the owner can edit the organization profile'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_owner_only_org_profile on organizations;
create trigger trg_owner_only_org_profile
  before update on organizations
  for each row execute function _owner_only_org_profile();

create or replace function _membership_stays()
  returns trigger language plpgsql
  set search_path = public as $$
begin
  raise exception 'a membership can''t move to another person or organization'
    using errcode = '42501';
end;
$$;

drop trigger if exists trg_membership_stays on organization_members;
create trigger trg_membership_stays
  before update on organization_members
  for each row
  when ((new.organization_id, new.user_id)
        is distinct from (old.organization_id, old.user_id))
  execute function _membership_stays();

-- Invites don't reliably say who made them, and every admin can read them, so
-- all unused admin invites of the organization go. So do open links, which
-- would let somebody who is removed come back as a member.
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
  end if;
  return null;
end;
$$;

drop trigger if exists trg_drop_admin_invites on organization_members;
create trigger trg_drop_admin_invites
  after update or delete on organization_members
  for each row execute function _drop_admin_invites();

commit;
