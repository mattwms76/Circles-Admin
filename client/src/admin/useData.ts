import { stepUpHeaders } from "./step-up";
import { awaitNativeStepUp } from "./native-step-up";
import { STEP_UP_MESSAGES } from "@shared/const";
import type {
  DecoratedSourceParityStatus,
  SourceParityDiagnostics,
} from "@shared/enhancements/schema-drift";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AdminSnapshot } from "@shared/admin";
import {
  MOBILE_SCHEMA,
  type DataPage,
  type MobileTable,
  type NativeAction,
  type NativeResult,
  type SourceParityStatus,
  type TablePolicy,
} from "@shared/parity";
import { TABLE_POLICIES } from "@shared/parity-policy";
import { errorMessage, isAbortError } from "./request-errors";
import { authHeaders } from "./useAdmin";

export type DataLoadState = "idle" | "loading" | "ready" | "error";

export interface DataRequest {
  table: MobileTable;
  q: string;
  offset: number;
  limit: number;
  scope: string;
  /** Opaque server-signed continuation cursor (users/posts tables). */
  cursor?: string;
}

export interface DataRequestOptions {
  /**
   * Normal explorer interactions render failures through workspace state. A
   * caller coordinating another UI action can opt in to the same failure.
   */
  throwOnError?: boolean;
}

export class AdminDataError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "AdminDataError";
    this.status = status;
  }
}

/**
 * The parity routes use the same cookie/OAuth session as the rest of the admin
 * console. It is exported separately so this workspace does not depend on the
 * legacy prototype action API.
 */
export async function adminDataFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const response = await fetch(path, {
    ...options,
    credentials: "include",
    headers: { ...authHeaders(), ...options.headers },
  });
  const payload: unknown = await response
    .json()
    .catch(() => ({ error: "The server returned an unreadable response." }));

  if (!response.ok) {
    const message =
      payload && typeof payload === "object" && "error" in payload
        ? String(payload.error)
        : payload && typeof payload === "object" && "message" in payload
          ? String(payload.message)
          : `Request failed (${response.status}).`;
    throw new AdminDataError(message, response.status);
  }
  return payload as T;
}

function capturedStatus(): SourceParityStatus {
  return {
    schema: "circles_app",
    projectRef: MOBILE_SCHEMA.projectRef,
    checkedAt: null,
    capturedAt: MOBILE_SCHEMA.capturedAt,
    source: "captured",
    ready: false,
    sourceWritesReady: false,
    issues: [
      "Captured schema metadata only. It is not a current runtime inspection.",
      "Demo workspace records are not mobile source rows; live source access is required to browse data.",
    ],
    policies: TABLE_POLICIES as Record<MobileTable, TablePolicy>,
    tableCount: MOBILE_SCHEMA.tables.length,
  };
}

function stalePageError() {
  return new AdminDataError(
    "The source page request is no longer current for this operator, role, or connection."
  );
}

function dataPath({ table, q, offset, limit, scope, cursor }: DataRequest) {
  const params = new URLSearchParams({
    table,
    q,
    // Cursor reads require offset zero, including the empty first-page cursor.
    offset: String(cursor !== undefined ? 0 : offset),
    limit: String(Math.min(50, Math.max(1, limit))),
    scope,
  });
  // Cursor paging (users/posts) is preferred when a continuation cursor is
  // available: keyset reads stay O(limit) regardless of page depth.
  if (cursor !== undefined) params.set("cursor", cursor);
  return `/api/admin/data?${params.toString()}`;
}

export interface UseDataWorkspaceOptions {
  mode: AdminSnapshot["connection"]["mode"];
  actorId: string;
}

/**
 * Isolated state for parity data. The identity key (mode + actor) is checked
 * before every state update so a response or a draft cannot leak across a
 * connection/account switch.
 */
export function useDataWorkspace({ mode, actorId }: UseDataWorkspaceOptions) {
  const identity = `${mode}:${actorId}`;
  const identityRef = useRef(identity);
  // Update during render as well as inside requests: a response that resolves
  // before the connection-change effect runs cannot populate the next view.
  identityRef.current = identity;
  const schemaController = useRef<AbortController | null>(null);
  const dataController = useRef<AbortController | null>(null);
  const schemaSequence = useRef(0);
  const dataSequence = useRef(0);
  const nativeContextRef = useRef({ identity });
  const nativeMountedRef = useRef(true);
  const nativeMountGeneration = useRef(0);
  const nativeControllers = useRef(new Set<AbortController>());
  if (nativeContextRef.current.identity !== identity) {
    // Replace the context, not just its identity string: A -> B -> A must not
    // revive a callback or waiter created for the first A generation.
    nativeContextRef.current = { identity };
    for (const controller of nativeControllers.current) controller.abort();
    nativeControllers.current.clear();
  }
  const nativeContext = nativeContextRef.current;

  useEffect(() => {
    nativeMountedRef.current = true;
    return () => {
      nativeMountedRef.current = false;
      nativeMountGeneration.current++;
      for (const controller of nativeControllers.current) controller.abort();
      nativeControllers.current.clear();
    };
  }, []);

  const [schema, setSchema] = useState<
    SourceParityStatus & { diagnostics?: SourceParityDiagnostics }
  >(() => capturedStatus());
  const [schemaIdentity, setSchemaIdentity] = useState(identity);
  const [pageIdentity, setPageIdentity] = useState(identity);
  const [schemaState, setSchemaState] = useState<DataLoadState>("idle");
  const [schemaError, setSchemaError] = useState("");
  const [page, setPage] = useState<DataPage | null>(null);
  const [lastCursor, setLastCursor] = useState<string | null>(null);
  const [pageState, setPageState] = useState<DataLoadState>("idle");
  const [pageError, setPageError] = useState("");

  const refreshSchema = useCallback(async () => {
    const requestIdentity = `${mode}:${actorId}`;
    identityRef.current = requestIdentity;
    const sequence = ++schemaSequence.current;
    schemaController.current?.abort();
    dataController.current?.abort();
    dataSequence.current++;
    setPage(null);
    setLastCursor(null);
    setPageState("idle");
    setPageError("");

    if (mode === "demo") {
      setSchema(capturedStatus());
      setSchemaIdentity(requestIdentity);
      setSchemaError("");
      setSchemaState("ready");
      return;
    }

    const controller = new AbortController();
    schemaController.current = controller;
    setSchemaState("loading");
    setSchemaError("");
    try {
      const next = await adminDataFetch<DecoratedSourceParityStatus>(
        "/api/admin/schema",
        {
          signal: controller.signal,
        }
      );
      if (
        schemaSequence.current === sequence &&
        identityRef.current === requestIdentity
      ) {
        setSchema({
          ...next,
          issues: next.diagnostics?.issues.map(issue => issue.summary) ?? [],
        });
        setSchemaIdentity(requestIdentity);
        setSchemaState("ready");
      }
    } catch (error) {
      if (isAbortError(error)) return;
      if (
        schemaSequence.current === sequence &&
        identityRef.current === requestIdentity
      ) {
        // Preserve the captured contract for schema education while being explicit
        // that live status did not load.
        setSchema(capturedStatus());
        setSchemaIdentity(requestIdentity);
        setSchemaError(
          errorMessage(error, "The request could not be completed.")
        );
        setSchemaState("error");
      }
    }
  }, [actorId, mode]);

  useEffect(() => {
    void refreshSchema();
    return () => {
      schemaController.current?.abort();
      dataController.current?.abort();
      schemaSequence.current++;
      dataSequence.current++;
    };
  }, [refreshSchema]);

  const requestPage = useCallback(
    async (
      request: DataRequest,
      { throwOnError = false }: DataRequestOptions = {}
    ): Promise<DataPage | undefined> => {
      const requestIdentity = `${mode}:${actorId}`;
      if (mode !== "live") {
        setPage(null);
        setLastCursor(null);
        setPageState("idle");
        setPageError(
          "Demo is metadata-only. Current mobile source rows are available only in an authorized live source connection."
        );
        if (throwOnError) {
          throw new AdminDataError(
            "Demo is metadata-only. No live source page request was made."
          );
        }
        return undefined;
      }

      const sequence = ++dataSequence.current;
      dataController.current?.abort();
      const controller = new AbortController();
      dataController.current = controller;
      setPage(null);
      setPageIdentity(requestIdentity);
      setPageState("loading");
      setLastCursor(null);
      setPageError("");
      try {
        const next = await adminDataFetch<DataPage>(dataPath(request), {
          signal: controller.signal,
        });
        if (
          dataSequence.current === sequence &&
          identityRef.current === requestIdentity
        ) {
          setPage(next);
          setPageIdentity(requestIdentity);
          // Remember the continuation cursor so the next-page control can use
          // keyset paging instead of deep OFFSET scans on users/posts.
          setLastCursor(
            request.table === "users" || request.table === "posts"
              ? (next.nextCursor ?? null)
              : null
          );
          setPageState("ready");
          return next;
        }
        if (throwOnError) throw stalePageError();
        return undefined;
      } catch (error) {
        const current =
          dataSequence.current === sequence &&
          identityRef.current === requestIdentity;
        if (isAbortError(error)) {
          if (throwOnError && !current) throw stalePageError();
          return undefined;
        }
        if (current) {
          setPage(null);
          setLastCursor(null);
          setPageError(
            errorMessage(error, "The request could not be completed.")
          );
          setPageState("error");
        }
        if (throwOnError) {
          if (!current) throw stalePageError();
          throw error;
        }
        return undefined;
      }
    },
    [actorId, mode]
  );

  const clearPage = useCallback(() => {
    dataController.current?.abort();
    dataSequence.current++;
    setPage(null);
    setLastCursor(null);
    setPageState("idle");
    setPageError("");
  }, []);

  const runNativeAction = useCallback(
    async (
      action: NativeAction,
      requestId: string,
      signal?: AbortSignal
    ): Promise<NativeResult> => {
      const generation = nativeMountGeneration.current;
      const controller = new AbortController();
      const assertCurrent = () => {
        if (
          !nativeMountedRef.current ||
          nativeMountGeneration.current !== generation ||
          nativeContextRef.current !== nativeContext ||
          signal?.aborted ||
          controller.signal.aborted
        ) {
          throw new DOMException(
            "The native source action is no longer current for this operator or connection. Cancellation does not undo an already accepted source action.",
            "AbortError"
          );
        }
      };
      assertCurrent();
      if (mode !== "live") {
        throw new AdminDataError(
          "Native source actions are unavailable in the metadata-only demo."
        );
      }
      const onAbort = () => controller.abort();
      signal?.addEventListener("abort", onAbort, { once: true });
      nativeControllers.current.add(controller);
      // Only suspension carries the fresh provider token. Other native
      // operations never send it.
      const needsStepUp =
        action.type === "user.suspend" || action.type === "user.unsuspend";
      try {
        // Capture the exact DTO once, preserving payload/request-id idempotency
        // even if the caller later changes its draft object.
        const body = JSON.stringify(action);
        const send = (token?: string) => {
          assertCurrent();
          return adminDataFetch<NativeResult>("/api/admin/native-action", {
            method: "POST",
            signal: controller.signal,
            headers: {
              "Content-Type": "application/json",
              "x-circles-admin": "1",
              "x-request-id": requestId,
              ...(token
                ? { "x-admin-step-up": token }
                : needsStepUp
                  ? stepUpHeaders()
                  : {}),
            },
            body,
          });
        };
        try {
          return await send();
        } catch (error) {
          assertCurrent();
          const message = error instanceof Error ? error.message : "";
          if (
            needsStepUp &&
            (STEP_UP_MESSAGES as readonly string[]).includes(message)
          ) {
            // Keep this owner's controller alive until its waiter settles.
            // send checks the same context again immediately before replay.
            return await awaitNativeStepUp(
              token => send(token),
              controller.signal
            );
          }
          throw error;
        }
      } finally {
        signal?.removeEventListener("abort", onAbort);
        nativeControllers.current.delete(controller);
      }
    },
    [mode, nativeContext]
  );

  return {
    schema: schemaIdentity === identity ? schema : capturedStatus(),
    schemaState:
      schemaIdentity === identity ? schemaState : ("loading" as const),
    schemaError: schemaIdentity === identity ? schemaError : "",
    page: pageIdentity === identity ? page : null,
    pageState: pageIdentity === identity ? pageState : ("idle" as const),
    pageError: pageIdentity === identity ? pageError : "",
    refreshSchema,
    requestPage,
    clearPage,
    runNativeAction,
    /** Continuation cursor from the last users/posts page, for keyset paging. */
    lastCursor: pageIdentity === identity && page ? lastCursor : null,
  };
}
