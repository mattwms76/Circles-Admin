/**
 * UNMOUNTED: this tRPC router is intentionally not registered by the Express
 * app. It is load-bearing anyway — scripts/generate-app-parity-manifest.mjs
 * statically inspects it and auth.logout.test.ts exercises it — so do not
 * delete it and do not wire it up without re-reviewing its auth checks
 * against the REST surface (they can drift silently).
 */
import { TRPCError } from "@trpc/server";
import { sdk } from "./_core/sdk";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, router } from "./_core/trpc";
import { isAllowedAdminOrigin } from "./admin/config";

export const appRouter = router({
  system: systemRouter,
  auth: router({
    // Context authentication maps only a validated circles_admin operator to the
    // legacy shape; it no longer auto-provisions any mobile/MySQL user.
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(async ({ ctx }) => {
      if (
        !isAllowedAdminOrigin(ctx.req.headers.origin) ||
        ctx.req.headers["x-circles-admin"] !== "1"
      ) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Logout request was not accepted",
        });
      }
      try {
        await sdk.revokeRequestSessions(ctx.req);
      } catch {
        throw new TRPCError({
          code: "SERVICE_UNAVAILABLE",
          message: "Logout is temporarily unavailable",
        });
      }
      // Never let a delayed old response invalidate a newer same-name cookie.
      // Durable revocation, not a browser cookie deletion, is the auth boundary.
      return { success: true } as const;
    }),
  }),
});

export type AppRouter = typeof appRouter;
