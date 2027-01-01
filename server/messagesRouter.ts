import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "./_core/trpc";
import { limitedList } from "./_core/limitedList";

/**
 * The database changes nothing, without an error, when somebody has left the
 * organization a conversation belongs to. They can still read it.
 */
export const NO_LONGER_A_MEMBER = {
  code: 'FORBIDDEN',
  message: "You're no longer in the organization this conversation belongs to.",
} as const;

/** The questions and answers of a conversation. */
export const messagesRouter = router({
  // Add a message to a conversation. Assistant messages are created
  // empty and then filled in by `messages.update` once the stream
  // completes — so this mutation never writes `sources`.
  add: protectedProcedure
    .input(z.object({
      conversationId: z.string().uuid(),
      role: z.enum(['user', 'assistant']),
      content: z.string(),
    }))
    .mutation(async ({ ctx, input }) => {
      const { data: conv, error: convError } = await ctx.supabase
        .from('conversations')
        .select('id')
        .eq('id', input.conversationId)
        .eq('user_id', ctx.user.id)
        .single();

      if (convError || !conv) {
        throw new Error('Conversation not found');
      }

      const { data, error } = await ctx.supabase
        .from('messages')
        .insert({
          conversation_id: input.conversationId,
          role: input.role,
          content: input.content,
        })
        .select()
        .single();

      if (error) {
        console.error('[messages.add] insert failed', { error, role: input.role });
        throw new Error(error.message);
      }

      await ctx.supabase
        .from('conversations')
        .update({ updated_at: new Date().toISOString() })
        .eq('id', input.conversationId);

      return data;
    }),

  // Update a message's content + sources. Called once per assistant
  // answer, when the SSE stream finishes.
  update: protectedProcedure
    .input(z.object({
      id: z.string().uuid(),
      content: z.string(),
      sources: limitedList(z.object({
        text: z.string(),
        source_url: z.string(),
        section_heading: z.string().nullable().optional(),
        policy_summary: z.string().nullable().optional(),
        relevance_score: z.number(),
        company_name: z.string().optional(),
        source_kind: z.string().optional(),
      }), 200).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      // Verify the message belongs to a conversation owned by the user.
      const { data: existing, error: fetchError } = await ctx.supabase
        .from('messages')
        .select('id, conversation_id')
        .eq('id', input.id)
        .single();

      if (fetchError || !existing) throw new Error('Message not found');

      const { data: conv, error: convError } = await ctx.supabase
        .from('conversations')
        .select('id')
        .eq('id', existing.conversation_id)
        .eq('user_id', ctx.user.id)
        .single();

      if (convError || !conv) throw new Error('Conversation not found');

      const patch: Record<string, unknown> = { content: input.content };
      if (input.sources !== undefined) patch.sources = input.sources;

      let { data: saved, error } = await ctx.supabase
        .from('messages')
        .update(patch)
        .eq('id', input.id)
        .select('id');

      // If the `sources` column doesn't exist yet (migration 002 not
      // applied), retry with only the content so the answer still saves.
      const mentionsSources = (e: { code?: string; message?: string } | null) =>
        !!e && (
          e.code === '42703' ||
          e.code === 'PGRST204' ||
          (typeof e.message === 'string' && /sources/i.test(e.message))
        );
      if (error && mentionsSources(error) && 'sources' in patch) {
        const retry = await ctx.supabase
          .from('messages')
          .update({ content: input.content })
          .eq('id', input.id)
          .select('id');
        ({ data: saved, error } = retry);
      }

      if (error) {
        console.error('[messages.update] failed', error);
        throw new Error(error.message);
      }
      if (!saved?.length) throw new TRPCError(NO_LONGER_A_MEMBER);

      await ctx.supabase
        .from('conversations')
        .update({ updated_at: new Date().toISOString() })
        .eq('id', existing.conversation_id);

      return { success: true };
    }),

  // Delete a single message. Used to remove an empty assistant shell
  // when a stream aborts before any tokens arrive.
  delete: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const { data: existing } = await ctx.supabase
        .from('messages')
        .select('id, conversation_id')
        .eq('id', input.id)
        .single();
      if (!existing) return { success: true };

      const { data: conv } = await ctx.supabase
        .from('conversations')
        .select('id')
        .eq('id', existing.conversation_id)
        .eq('user_id', ctx.user.id)
        .single();
      if (!conv) throw new Error('Conversation not found');

      const { data: deleted, error } = await ctx.supabase
        .from('messages')
        .delete()
        .eq('id', input.id)
        .select('id');
      if (error) throw new Error(error.message);
      if (!deleted?.length) throw new TRPCError(NO_LONGER_A_MEMBER);
      return { success: true };
    }),

  // Get messages for a conversation
  list: protectedProcedure
    .input(z.object({ conversationId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      // Verify conversation belongs to user
      const { data: conv, error: convError } = await ctx.supabase
        .from('conversations')
        .select('id')
        .eq('id', input.conversationId)
        .eq('user_id', ctx.user.id)
        .single();

      if (convError || !conv) {
        throw new Error('Conversation not found');
      }

      const { data, error } = await ctx.supabase
        .from('messages')
        .select('*')
        .eq('conversation_id', input.conversationId)
        .order('created_at', { ascending: true });

      if (error) throw new Error(error.message);
      return data || [];
    }),
});
