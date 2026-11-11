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

function dataPath({ table, q, offset, limit, scope }: DataRequest) {
  const params = new URLSearchParams({
    table,
    q,
    offset: String(offset),
    limit: String(Math.min(50, Math.max(1, limit))),
    scope,
  });
  return `/api/admin/data?${params.toString()}`;
}

export interface UseDataWorkspaceOptions {
  mode: AdminSnapshot["connection"]["mode"];
  actorId: string;
  /** Parent view affinity only; never substitutes for backend authority. */
  scopeKey?: string;
}

/**
 * Isolated state for parity data. The identity key (mode + actor) is checked
 * before every state update so a response or a draft cannot leak across a
 * connection/account switch.
 */
export function useDataWorkspace({
  mode,
  actorId,
  scopeKey,
}: UseDataWorkspaceOptions) {
  const identity = `${mode}:${actorId}`;
  const identityRef = useRef(identity);
  // Update during render as well as inside requests: a response that resolves
  // before the connection-change effect runs cannot populate the next view.
  identityRef.current = identity;
  const mountedRef = useRef(false);
  const scopeRef = useRef({ identity, scopeKey, generation: 0 });
  if (
    scopeRef.current.identity !== identity ||
    scopeRef.current.scopeKey !== scopeKey
  ) {
    scopeRef.current = {
      identity,
      scopeKey,
      generation: scopeRef.current.generation + 1,
    };
  }
  const scopeGeneration = scopeRef.current.generation;
  const schemaController = useRef<AbortController | null>(null);
  const dataController = useRef<AbortController | null>(null);
  const schemaSequence = useRef(0);
  const dataSequence = useRef(0);

  const [schema, setSchema] = useState<
    SourceParityStatus & { diagnostics?: SourceParityDiagnostics }
  >(() => capturedStatus());
  const [schemaState, setSchemaState] = useState<DataLoadState>("idle");
  const [schemaError, setSchemaError] = useState("");
  const [page, setPage] = useState<DataPage | null>(null);
  const [pageState, setPageState] = useState<DataLoadState>("idle");
  const [pageError, setPageError] = useState("");

  const refreshSchema = useCallback(async () => {
    const requestIdentity = `${mode}:${actorId}`;
    if (!mountedRef.current || identityRef.current !== requestIdentity) return;
    const sequence = ++schemaSequence.current;
    schemaController.current?.abort();
    dataController.current?.abort();
    dataSequence.current++;
    setPage(null);
    setPageState("idle");
    setPageError("");

    if (mode === "demo") {
      setSchema(capturedStatus());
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
        mountedRef.current &&
        schemaSequence.current === sequence &&
        identityRef.current === requestIdentity
      ) {
        setSchema({
          ...next,
          issues: next.diagnostics?.issues.map(issue => issue.summary) ?? [],
        });
        setSchemaState("ready");
      }
    } catch (error) {
      if (isAbortError(error)) return;
      if (
        mountedRef.current &&
        schemaSequence.current === sequence &&
        identityRef.current === requestIdentity
      ) {
        // Preserve the captured contract for schema education while being explicit
        // that live status did not load.
        setSchema(capturedStatus());
        setSchemaError(
          errorMessage(error, "The request could not be completed.")
        );
        setSchemaState("error");
      }
    }
  }, [actorId, mode]);

  useEffect(() => {
    mountedRef.current = true;
    void refreshSchema();
    return () => {
      mountedRef.current = false;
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
      // An old callback must not abort a newer operator/circle request.
      const inCurrentScope = () =>
        mountedRef.current &&
        identityRef.current === requestIdentity &&
        scopeRef.current.generation === scopeGeneration;
      if (!inCurrentScope()) {
        if (throwOnError) throw stalePageError();
        return undefined;
      }
      if (mode !== "live") {
        setPage(null);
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
      setPageState("loading");
      setPageError("");
      try {
        const next = await adminDataFetch<DataPage>(dataPath(request), {
          signal: controller.signal,
        });
        if (dataSequence.current === sequence && inCurrentScope()) {
          setPage(next);
          setPageState("ready");
          return next;
        }
        if (throwOnError) throw stalePageError();
        return undefined;
      } catch (error) {
        const current = dataSequence.current === sequence && inCurrentScope();
        if (isAbortError(error)) {
          if (current) {
            setPage(null);
            setPageError(
              "The source page request was cancelled. Reload before using source rows."
            );
            setPageState("error");
          }
          if (throwOnError) throw stalePageError();
          return undefined;
        }
        if (current) {
          setPage(null);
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
    [actorId, mode, scopeGeneration]
  );

  const clearPage = useCallback(() => {
    dataController.current?.abort();
    dataSequence.current++;
    setPage(null);
    setPageState("idle");
    setPageError("");
  }, []);

  const runNativeAction = useCallback(
    async (action: NativeAction, requestId: string): Promise<NativeResult> => {
      if (mode !== "live") {
        throw new AdminDataError(
          "Native source actions are unavailable in the metadata-only demo."
        );
      }
      return adminDataFetch<NativeResult>("/api/admin/native-action", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-circles-admin": "1",
          "x-request-id": requestId,
        },
        body: JSON.stringify(action),
      });
    },
    [mode]
  );

  return {
    schema,
    schemaState,
    schemaError,
    page,
    pageState,
    pageError,
    refreshSchema,
    requestPage,
    clearPage,
    runNativeAction,
  };
}
