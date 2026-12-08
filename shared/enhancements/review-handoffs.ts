// Author: Grok
export const REVIEW_HANDOFFS_MAX_LIMIT = 50;

/**
 * Open claims one operator may hold at once. Claiming is an advisory workset,
 * not a source mutation, but without a cap a single operator can sweep every
 * open case in every circle, leaving nothing for anyone else to pick up.
 */
export const REVIEW_HANDOFF_MAX_OPEN_CLAIMS = 25;

export type ReviewHandoffAction = "claim" | "release" | "assign";
export type ReviewHandoffOrigin = "legacy" | "self" | "assigned";

/**
 * A deliberately narrow workset projection. It contains neither source-case
 * content nor a durable operator identity; an assignment remains advisory.
 */
export interface ReviewHandoffItem {
  caseId: string;
  circleId: string;
  assigneeName: string | null;
  claimedByCurrentActor: boolean;
  claimedAt: string | null;
  /** Server-derived only; legacy origin is explicitly not reconstructed. */
  claimOrigin: ReviewHandoffOrigin | null;
}

export interface ReviewHandoffListInput {
  circleId: string;
  limit?: string | number;
}

export interface ReviewHandoffListResponse {
  circleId: string;
  limit: number;
  hasMore: boolean;
  items: ReviewHandoffItem[];
}

export interface ReviewHandoffUpdateInput {
  circleId: string;
  caseId: string;
  action: ReviewHandoffAction;
  /**
   * Only with "assign". A candidate reviewer id, checked by the server against
   * the database. It is never trusted as an identity: the server decides whether
   * that operator can take the case.
   */
  assigneeOperatorId?: string;
}

export interface ReviewHandoffUpdateResponse {
  action: ReviewHandoffAction;
  item: ReviewHandoffItem;
  idempotent: boolean;
}
