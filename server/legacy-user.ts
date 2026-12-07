// Author: Grok
/**
 * Legacy user shape kept for the retired tRPC context compatibility layer.
 *
 * This is intentionally a plain interface, not a drizzle table: the standalone
 * admin console has no MySQL database and never runs drizzle-kit. The only
 * consumer is `operatorToLegacyUser`, which maps a provisioned
 * `circles_admin.operators` identity into the shape the starter API compiled
 * against. The underlying table does not exist in this system and must never
 * be created; authentication is provisioned through the reviewed SQL workflow
 * only.
 */
export type LegacyUser = {
  id: number;
  openId: string;
  name: string | null;
  email: string | null;
  loginMethod: string | null;
  role: "user" | "admin";
  createdAt: Date;
  updatedAt: Date;
  lastSignedIn: Date;
};
