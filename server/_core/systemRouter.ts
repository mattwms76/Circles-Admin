import { z } from "zod";
import { publicProcedure, router } from "./trpc";

// Kept only for starter type compatibility; the standalone server exposes REST.
export const systemRouter = router({
  health: publicProcedure
    .input(z.object({ timestamp: z.number().min(0) }))
    .query(() => ({ ok: true })),
});
