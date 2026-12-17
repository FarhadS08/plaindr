-- Base chat tables that predate this migrations folder.
--
-- conversations / messages / tags / conversation_tags were originally
-- created by hand in the Supabase dashboard, so no migration created them —
-- yet 002 alters `messages` and 006 enables RLS on all four. Without this
-- file a fresh environment fails at 002.
--
-- Everything is `if not exists`, so running this against the existing
-- production database is a no-op. Columns added later (messages.sources in
-- 002, conversations.organization_id in 009) are intentionally left to
-- those migrations. RLS + policies are added in 006/009.
--
-- user_id is TEXT (not uuid) to match current_user_id() = auth.uid()::text
-- used by every policy in 006.
--
-- Verified 2026-11-04: 000 → 014 apply cleanly, in order, on an empty
-- Postgres 14 with Supabase's auth.uid() stubbed.

create table if not exists conversations (
  id          uuid primary key default gen_random_uuid(),
  user_id     text not null,
  title       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists conversations_user_updated_idx
  on conversations (user_id, updated_at desc);

create table if not exists messages (
  id               uuid primary key default gen_random_uuid(),
  conversation_id  uuid not null references conversations(id) on delete cascade,
  role             text not null check (role in ('user', 'assistant')),
  content          text not null default '',
  created_at       timestamptz not null default now()
);
create index if not exists messages_conversation_created_idx
  on messages (conversation_id, created_at);

create table if not exists tags (
  id          uuid primary key default gen_random_uuid(),
  user_id     text not null,
  name        text not null,
  color       text not null default 'blue',
  created_at  timestamptz not null default now(),
  -- tags.create maps the 23505 from this constraint to "already exists"
  unique (user_id, name)
);

create table if not exists conversation_tags (
  conversation_id  uuid not null references conversations(id) on delete cascade,
  tag_id           uuid not null references tags(id) on delete cascade,
  created_at       timestamptz not null default now(),
  -- required by the `onConflict` upsert and the `tags(*)` embed
  primary key (conversation_id, tag_id)
);
