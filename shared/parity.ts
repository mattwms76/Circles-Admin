import type { AdminRole } from "./admin";
import { MOBILE_SCHEMA } from "./mobile-schema.generated";

export type MobileTable = (typeof MOBILE_SCHEMA.tables)[number]["table_name"];
export type CoverageClass =
  | "directory"
  | "scoped"
  | "aggregate"
  | "protected"
  | "operational";
export interface TablePolicy {
  classification: CoverageClass;
  description: string;
  readRoles: AdminRole[];
  fields: string[];
  /** Returned only for an exact source-circle editor scope. */
  scopedFields?: string[];
  scope?: "circleId" | "postId" | "caseId" | "streamId";
  nativeActions: NativeAction["type"][];
}
export interface DataPage {
  table: MobileTable;
  fields: string[];
  rows: Record<string, unknown>[];
  total: number | null;
  offset: number;
  limit: number;
  scope: string;
  aggregate?: Record<string, number>;
  notice: string;
  /** Present only for cursor-paginated requests; null means no further page. */
  nextCursor?: string | null;
}
export interface SourceParityStatus {
  schema: "circles_app";
  projectRef: string;
  checkedAt: string | null;
  capturedAt: string;
  source: "captured" | "live";
  ready: boolean;
  sourceWritesReady: boolean;
  issues: string[];
  policies: Record<MobileTable, TablePolicy>;
  tableCount: number;
}
export type NativeAction =
  | {
      type: "profile.correct";
      id: string;
      value: { name: string; handle: string; bio: string };
      note: string;
    }
  | {
      type: "circle.home";
      circleId: string;
      value: { welcomeMessage: string; rules: string[] };
      note: string;
    }
  | { type: "circle.pin"; circleId: string; value: string | null; note: string }
  | {
      type: "membership.approve";
      circleId: string;
      userId: string;
      note: string;
    }
  | {
      type: "membership.role";
      circleId: string;
      userId: string;
      value: "member" | "moderator";
      note: string;
    }
  | {
      type: "membership.remove";
      circleId: string;
      userId: string;
      note: string;
    }
  | {
      type: "moderation.resolve";
      circleId: string;
      id: string;
      value: "keep" | "remove";
      note: string;
    }
  | { type: "stream.forceEnd"; id: string; note: string };
export interface NativeResult {
  action: NativeAction["type"];
  targetId: string;
  requestId: string;
  idempotent: boolean;
  sourceApplied: true;
}

export { MOBILE_SCHEMA };
