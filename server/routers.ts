import { TRPCError } from "@trpc/server";
import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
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
      const cookieOptions = getSessionCookieOptions(ctx.req);
      try {
        await sdk.revokeRequestSessions(ctx.req);
      } catch {
        ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
        throw new TRPCError({
          code: "SERVICE_UNAVAILABLE",
          message: "Logout is temporarily unavailable",
        });
      }
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),
});

export type AppRouter = typeof appRouter;
