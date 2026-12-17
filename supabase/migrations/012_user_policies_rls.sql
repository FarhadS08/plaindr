-- Enable Row-Level Security on user_policies.  [SECURITY]
--
-- 011 shipped this table with RLS disabled, on the theory that only the
-- API (tRPC + FastAPI) ever touches it. That assumption is false: the
-- browser holds the public anon key and can reach PostgREST directly, so
-- RLS — not the API — is the real trust boundary. With RLS off, any
-- authenticated user could read, delete, or forge every tenant's rows via
-- `/rest/v1/user_policies`. This migration closes that hole.
--
-- The service-role FastAPI backend bypasses RLS and is unaffected; these
-- policies only constrain the anon/authenticated PostgREST path.

alter table user_policies enable row level security;

drop policy if exists "user_policies read"   on user_policies;
drop policy if exists "user_policies insert"  on user_policies;
drop policy if exists "user_policies update"  on user_policies;
drop policy if exists "user_policies delete"  on user_policies;

-- Read: your own personal rows, plus rows owned by an org you belong to.
create policy "user_policies read" on user_policies
  for select using (
    user_id = current_user_id()
    OR (organization_id is not null AND is_org_member(organization_id))
  );

-- No INSERT / UPDATE / DELETE policies, deliberately: browsers are read-only.
-- Every legitimate write goes through the service-role FastAPI backend,
-- which validates the URL (SSRF guard), enforces the daily cap, derives
-- storage_path itself, and cleans up the Storage object on delete. Letting
-- the browser write rows directly would bypass all of that — e.g. a forged
-- `url` (stored SSRF via the weekly rescrape) or `storage_path` (overwrite
-- another tenant's object). With RLS on and no write policy, PostgREST
-- rejects every anon/authenticated write.
