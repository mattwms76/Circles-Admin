export const REVIEW_HANDOFFS_MAX_LIMIT = 50;

export type ReviewHandoffAction = "claim" | "release";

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
}

export interface ReviewHandoffUpdateResponse {
  action: ReviewHandoffAction;
  item: ReviewHandoffItem;
  idempotent: boolean;
}
