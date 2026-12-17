-- Remove hand-made policies that let anyone read and change every chat.  [SECURITY]
--
-- The base chat tables were created in the Supabase dashboard with
-- "allow everyone" policies. Postgres ORs policies together, so they
-- cancelled the per-user rules from 006 and 009: anyone with the public
-- anon key could read, edit or delete all conversations and messages
-- without signing in.

drop policy if exists "Enable all for conversations"       on conversations;
drop policy if exists "Enable all for messages"            on messages;
drop policy if exists "Users can manage conversation tags" on conversation_tags;
drop policy if exists "Users can manage their own tags"    on tags;

-- The tag rules below repeat 006. Production never got them, so without
-- the open policies nobody could use tags there.
alter table tags              enable row level security;
alter table conversation_tags enable row level security;

drop policy if exists "tag owner" on tags;
create policy "tag owner" on tags
  for all using (user_id = current_user_id())
  with check (user_id = current_user_id());

drop policy if exists "conversation_tag owner" on conversation_tags;
create policy "conversation_tag owner" on conversation_tags
  for all using (
    exists (
      select 1 from conversations c
      where c.id = conversation_tags.conversation_id
        and c.user_id = current_user_id()
    )
  )
  with check (
    exists (
      select 1 from conversations c
      where c.id = conversation_tags.conversation_id
        and c.user_id = current_user_id()
    )
  );
