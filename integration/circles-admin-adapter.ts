/**
 * Integration contract for the Circles mobile/API repository.
 *
 * This file is intentionally not imported by the standalone admin server and
 * does not decrypt media or access direct-message bodies. Copy/adapt it into a
 * reviewed mobile API integration only after the production activation runbook
 * is complete. The standalone service merely records desired state in
 * circles_admin.entity_state; CIRCLES_ADMIN_ENFORCEMENT_READY does not execute
 * this adapter automatically.
 */
export type AdminEntityState = {
  entityKind: "user" | "circle" | "post" | "stream";
  entityId: string;
  state: Record<string, string | boolean>;
  enforcementRequested: boolean;
  updatedAt: string;
};

export interface CirclesAdminEnforcementPort {
  /** Must use the mobile API’s current resource authorization/transaction boundary. */
  setUserAccountState(input: {
    userId: number;
    status?: "active" | "suspended";
    verified?: boolean;
  }): Promise<void>;
  setCircleState(input: {
    circleId: number;
    status: "active" | "paused";
  }): Promise<void>;
  setPostState(input: {
    postId: number;
    status: "published" | "removed";
  }): Promise<void>;
  endStream(input: { streamId: number }): Promise<void>;
}

function numericId(value: string): number {
  if (!/^[1-9][0-9]{0,9}$/.test(value))
    throw new Error("Invalid admin entity id");
  const id = Number(value);
  if (!Number.isSafeInteger(id)) throw new Error("Invalid admin entity id");
  return id;
}

/**
 * Applies one already-authorized state record through mobile API code. The
 * caller must authenticate a platform admin, preserve self-protection and
 * circle-owner rules, and only mark `enforced_at` after this resolves. This
 * helper intentionally does not query PostgreSQL or grant database access.
 */
export async function applyRequestedAdminState(
  port: CirclesAdminEnforcementPort,
  record: AdminEntityState
): Promise<void> {
  if (!record.enforcementRequested) return;
  const id = numericId(record.entityId);
  if (record.entityKind === "user") {
    const status = record.state.status;
    const verified = record.state.verified;
    if (
      (status !== undefined && status !== "active" && status !== "suspended") ||
      (verified !== undefined && typeof verified !== "boolean")
    )
      throw new Error("Invalid user admin state");
    await port.setUserAccountState({
      userId: id,
      ...(status ? { status } : {}),
      ...(typeof verified === "boolean" ? { verified } : {}),
    });
    return;
  }
  if (record.entityKind === "circle") {
    if (record.state.status !== "active" && record.state.status !== "paused")
      throw new Error("Invalid circle admin state");
    await port.setCircleState({ circleId: id, status: record.state.status });
    return;
  }
  if (record.entityKind === "post") {
    if (
      record.state.status !== "published" &&
      record.state.status !== "removed"
    )
      throw new Error("Invalid post admin state");
    await port.setPostState({ postId: id, status: record.state.status });
    return;
  }
  if (record.entityKind === "stream") {
    if (record.state.status !== "ended")
      throw new Error("Invalid stream admin state");
    await port.endStream({ streamId: id });
    return;
  }
  throw new Error("Unsupported admin entity state");
}
