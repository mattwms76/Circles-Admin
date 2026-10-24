import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AdminActor, AdminRole } from "@shared/admin";
import { api } from "./useAdmin";

export type ControlLoadState = "idle" | "loading" | "ready" | "error";

export interface ControlPage<T> {
  items: T[];
  page: number;
  pageSize: number;
  hasNext: boolean;
}

export interface UseControlPageOptions {
  active: boolean;
  endpoint: "/api/admin/team" | "/api/admin/audit";
  actor: AdminActor;
  q: string;
  role: "all" | AdminRole;
  pageSize?: number;
}

const MAX_QUERY_LENGTH = 128;
const MAX_PAGE = 100000;
const MAX_PAGE_SIZE = 100;
const ROLES: readonly AdminRole[] = ["owner", "admin", "moderator", "analyst"];

function clampPage(value: number) {
  if (!Number.isFinite(value)) return 1;
  return Math.min(MAX_PAGE, Math.max(1, Math.trunc(value)));
}

function clampPageSize(value: number | undefined) {
  if (!value || !Number.isFinite(value)) return 25;
  return Math.min(MAX_PAGE_SIZE, Math.max(1, Math.trunc(value)));
}

function isAbort(error: unknown) {
  return error instanceof DOMException && error.name === "AbortError";
}

function messageFor(error: unknown) {
  return error instanceof Error
    ? error.message
    : "The requested records could not be loaded. Please try again.";
}

function isControlPage<T>(value: unknown): value is ControlPage<T> {
  if (!value || typeof value !== "object") return false;
  const page = value as Partial<ControlPage<T>>;
  return (
    Array.isArray(page.items) &&
    typeof page.page === "number" &&
    typeof page.pageSize === "number" &&
    typeof page.hasNext === "boolean"
  );
}

/**
 * Loads a single server-paginated control page. It is intentionally called in
 * both live and demo workspaces; `active: false` makes demo local-only without
 * breaking hook ordering. A mode/account/role key and request sequence prevent
 * an in-flight response from populating the next administrator's workspace.
 */
export function useControlPage<T>({
  active,
  endpoint,
  actor,
  q,
  role,
  pageSize: requestedPageSize,
}: UseControlPageOptions) {
  const pageSize = clampPageSize(requestedPageSize);
  const normalizedQuery = useMemo(
    () => q.trim().slice(0, MAX_QUERY_LENGTH),
    [q]
  );
  const normalizedRole = ROLES.includes(role as AdminRole) ? role : "all";
  const accountKey = `${actor.id}:${actor.openId ?? ""}:${actor.role}`;
  const contextKey = `${active ? "live" : "local"}:${endpoint}:${accountKey}`;
  const filterKey = `${contextKey}:${normalizedQuery}:${normalizedRole}:${pageSize}`;
  const contextRef = useRef(contextKey);
  // Update during render so a response that wins the race before effects run
  // cannot populate a newly selected account or role.
  contextRef.current = contextKey;
  const controllerRef = useRef<AbortController | null>(null);
  const sequenceRef = useRef(0);
  const [page, setPageState] = useState(1);
  const [result, setResult] = useState<ControlPage<T> | null>(null);
  const [state, setState] = useState<ControlLoadState>("idle");
  const [error, setError] = useState("");
  const [retryKey, setRetryKey] = useState(0);

  // Filters and any account identity/role context change always return to page
  // one. The request effect below aborts the short-lived old-page request.
  useEffect(() => {
    controllerRef.current?.abort();
    sequenceRef.current++;
    setPageState(1);
    setResult(null);
    setError("");
  }, [filterKey]);

  useEffect(() => {
    const requestContext = contextKey;
    const requestSequence = ++sequenceRef.current;
    controllerRef.current?.abort();

    if (!active) {
      controllerRef.current = null;
      setResult(null);
      setState("idle");
      setError("");
      return;
    }

    const controller = new AbortController();
    controllerRef.current = controller;
    setResult(null);
    setState("loading");
    setError("");

    const params = new URLSearchParams({
      q: normalizedQuery,
      page: String(clampPage(page)),
      pageSize: String(pageSize),
    });
    if (normalizedRole !== "all") params.set("role", normalizedRole);

    void api<unknown>(`${endpoint}?${params.toString()}`, {
      signal: controller.signal,
      headers: { "x-circles-admin": "1" },
    })
      .then(payload => {
        if (!isControlPage<T>(payload))
          throw new Error("The server returned an invalid paginated response.");
        if (
          sequenceRef.current !== requestSequence ||
          contextRef.current !== requestContext
        )
          return;
        setResult({
          items: payload.items,
          page: clampPage(payload.page),
          pageSize: clampPageSize(payload.pageSize),
          hasNext: payload.hasNext,
        });
        setState("ready");
      })
      .catch(cause => {
        if (isAbort(cause)) return;
        if (
          sequenceRef.current !== requestSequence ||
          contextRef.current !== requestContext
        )
          return;
        setResult(null);
        setState("error");
        setError(messageFor(cause));
      });

    return () => controller.abort();
  }, [
    active,
    contextKey,
    endpoint,
    normalizedQuery,
    normalizedRole,
    page,
    pageSize,
    retryKey,
  ]);

  useEffect(
    () => () => {
      controllerRef.current?.abort();
      sequenceRef.current++;
    },
    []
  );

  const setPage = useCallback((nextPage: number) => {
    setPageState(clampPage(nextPage));
  }, []);
  const retry = useCallback(() => {
    setRetryKey(current => current + 1);
  }, []);

  return {
    items: result?.items ?? [],
    page: result?.page ?? page,
    pageSize: result?.pageSize ?? pageSize,
    hasNext: result?.hasNext ?? false,
    state,
    error,
    setPage,
    retry,
  };
}
