// Author: Grok
import type { AdminAction, AdminActor, AdminRole } from "@shared/admin";

export type QueryResult<
  Row extends Record<string, unknown> = Record<string, unknown>,
> = {
  rows: Row[];
  rowCount?: number | null;
};

/** Narrow query interface keeps all repository SQL parameterized and easy to mock. */
export interface AdminQueryClient {
  query<Row extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[]
  ): Promise<QueryResult<Row>>;
}

export interface AdminTransactionClient extends AdminQueryClient {
  release(): void;
}

export interface AdminTransactionalPool extends AdminQueryClient {
  connect(): Promise<AdminTransactionClient>;
}

export type AdminOperatorRecord = {
  id: string;
  name: string;
  email: string;
  openId: string;
  role: AdminRole;
  status: "active" | "revoked";
  lastActiveAt: Date | string | null;
};

export type AdminIdentity = AdminActor & {
  /** UUID in circles_admin.operators; never expose it as a mobile user ID. */
  operatorId: string;
  email: string;
  isPlatformAdmin: boolean;
  sessionFingerprint: string;
  expiresAt: Date;
};

export type ParsedActionRequest = {
  action: AdminAction;
  requestId: string;
};

export type AdminActionResult = {
  action: AdminAction["type"];
  targetId: string;
  idempotent: boolean;
  enforcement: "not-applicable" | "disabled" | "awaiting-mobile-adapter";
};
