import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "./_core/trpc";

// Personal company watchlist — one row per (user, company).
// Keeps the Overview's CompanyWatchlist widget simple: no JSONB
// arrays, no ordering drama, just list/add/remove.
export const watchlistRouter = router({
  // List entries in the given scope. Personal (null) returns only
  // the caller's private entries; an org id returns entries tagged
  // with that org (RLS enforces membership).
  list: protectedProcedure
    .input(
      z.object({ organization_id: z.string().uuid().nullable() })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const orgId = input?.organization_id ?? null;
      let query = ctx.supabase
        .from('watchlist_entries')
        .select('id, user_id, company_id, added_at, organization_id')
        .order('added_at', { ascending: false });

      if (orgId) {
        query = query.eq('organization_id', orgId);
      } else {
        query = query.eq('user_id', ctx.user.id).is('organization_id', null);
      }

      const { data, error } = await query;
      if (error) throw new Error(error.message);
      return data || [];
    }),

  add: protectedProcedure
    .input(z.object({
      company_id: z.string().uuid(),
      organization_id: z.string().uuid().nullable().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      // Manual upsert — the unique index in migration 009 includes
      // organization_id, so (user, null, company) and (user, org,
      // company) are distinct rows. We pre-check to avoid a 23505
      // when the same scope already has the entry.
      const orgId = input.organization_id ?? null;
      let existingQuery = ctx.supabase
        .from('watchlist_entries')
        .select('id')
        .eq('user_id', ctx.user.id)
        .eq('company_id', input.company_id);
      existingQuery = orgId
        ? existingQuery.eq('organization_id', orgId)
        : existingQuery.is('organization_id', null);
      const existing = await existingQuery.maybeSingle();

      if (existing.data) {
        // Same-scope dup — just refresh added_at.
        const { data, error } = await ctx.supabase
          .from('watchlist_entries')
          .update({ added_at: new Date().toISOString() })
          .eq('id', existing.data.id)
          .select()
          .single();
        if (error) throw new Error(error.message);
        return data;
      }

      const { data, error } = await ctx.supabase
        .from('watchlist_entries')
        .insert({
          user_id: ctx.user.id,
          company_id: input.company_id,
          organization_id: orgId,
          added_at: new Date().toISOString(),
        })
        .select()
        .single();

      if (error) throw new Error(error.message);
      return data;
    }),

  remove: protectedProcedure
    .input(z.object({
      company_id: z.string().uuid(),
      organization_id: z.string().uuid().nullable().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const orgId = input.organization_id ?? null;
      let query = ctx.supabase
        .from('watchlist_entries')
        .delete()
        .eq('user_id', ctx.user.id)
        .eq('company_id', input.company_id);
      query = orgId
        ? query.eq('organization_id', orgId)
        : query.is('organization_id', null);

      const { data: removed, error } = await query.select('id');
      if (error) throw new Error(error.message);
      if (!removed?.length) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'This company is no longer on your watchlist.',
        });
      }
      return { success: true };
    }),
});
