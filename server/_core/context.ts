import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import type { LegacyUser } from "../legacy-user";

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: LegacyUser | null;
};
