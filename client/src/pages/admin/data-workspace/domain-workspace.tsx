import * as React from "react";
import type { AdminRole } from "@shared/admin";
import type {
  DataPage,
  MobileTable,
  SourceTable,
  TablePolicy,
} from "@shared/parity";
import { api } from "../../../admin/useAdmin";
import {
  actionAvailableForRow,
  actionLabel,
  actionRoleAllowed,
  formatValue,
  positiveInteger,
  readableField,
  stringValue,
  type NativeActionType,
  type Row,
} from "./model";

export interface DomainWorkspaceDefinition {
  title: string;
  record: string;
  description: string;
  searchLabel: string;
  placeholder: string;
  columns: readonly string[];
}

/** Presentation only: columns are intersected with the current safe projection. */
export const DOMAIN_WORKSPACES: Partial<
  Record<MobileTable, DomainWorkspaceDefinition>
> = {
  users: {
    title: "Users",
    record: "user",
    description:
      "Find source accounts by public name or handle. Account safety controls appear only when their source state is returned; private identity and behavior are not available.",
    searchLabel: "Search users",
    placeholder: "Name or handle",
    columns: [
      "handle",
      "role",
      "suspended",
      "postCount",
      "circleCount",
      "lastSignedIn",
    ],
  },
  circles: {
    title: "Circles",
    record: "circle",
    description:
      "Find public circles, then verify an exact circle to manage its home or pinned post. Private circles are not listed in discovery.",
    searchLabel: "Search circles",
    placeholder: "Circle name or description",
    columns: ["description", "category", "privacy", "memberCount", "postCount"],
  },
  posts: {
    title: "Content",
    record: "post",
    description:
      "Review permitted post text and source safety state. Exact-circle access is checked separately; private messages and media locators are not requested.",
    searchLabel: "Search content",
    placeholder: "Post text",
    columns: [
      "circleId",
      "authorId",
      "mediaType",
      "takenDown",
      "reactionCount",
      "commentCount",
      "createdAt",
    ],
  },
  moderationCases: {
    title: "Reports",
    record: "case",
    description:
      "Review source moderation cases in one authorized circle. This queue is not a global report feed and does not disclose reporter identities.",
    searchLabel: "Filter case status",
    placeholder: "open, kept, or removed",
    columns: [
      "postId",
      "sourcePostId",
      "status",
      "reportCount",
      "reasons",
      "lastReportedAt",
    ],
  },
  streams: {
    title: "Live",
    record: "stream",
    description:
      "Find permitted streams by title. The record includes the primary host, co-hosts, and chat mutes when those tables are installed. Historical source status is not proof of a current host lease; viewer counts are aggregate-only.",
    searchLabel: "Search live streams",
    placeholder: "Stream title",
    columns: [
      "circleId",
      "status",
      "activeViewerCount",
      "createdAt",
      "endedAt",
    ],
  },
};

export function domainColumns(
  definition: DomainWorkspaceDefinition,
  fields: readonly string[]
) {
  return definition.columns.filter(field => fields.includes(field));
}

/** Human context is drawn only from already-permitted row values, never joined. */
export function domainRecordIdentity(table: MobileTable, row: Row) {
  const definition = DOMAIN_WORKSPACES[table];
  const id = stringValue(row, table === "profiles" ? "userId" : "id");
  const name =
    table === "users"
      ? stringValue(row, "profileName") ||
        stringValue(row, "name") ||
        stringValue(row, "handle")
      : table === "circles"
        ? stringValue(row, "name")
        : table === "streams"
          ? stringValue(row, "title")
          : table === "posts"
            ? stringValue(row, "text")
            : "";
  return {
    id,
    label:
      name || `${definition?.record ?? "Record"} ${id || "(ID unavailable)"}`,
  };
}

/** Source IDs are decimal int32 IDs, not console operator IDs or UUIDs. */
export function exactScopeId(value: string) {
  const trimmed = value.trim();
  if (!/^[1-9]\d*$/.test(trimmed)) return "";
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed <= 2147483647 ? trimmed : "";
}

/** A navigation hint must always pass normal live readiness and resource checks. */
export function scopeFromNavigation(search: string) {
  return exactScopeId(new URLSearchParams(search).get("scope") ?? "");
}

/** Defense in depth for exact parent containment; never reveal foreign rows. */
export function scopePageMatches(
  page: DataPage,
  table: SourceTable,
  scope: string
) {
  if (page.table !== table) return false;
  const exact = exactScopeId(scope);
  if (!scope.trim()) return !page.scope || page.scope === "global";
  if (!exact || page.scope !== exact) return false;
  const parentFields: Partial<Record<SourceTable, string>> = {
    circles: "id",
    streams: "id",
    posts: "circleId",
    memberships: "circleId",
    moderationCases: "circleId",
    comments: "postId",
    reports: "postId",
    reactions: "postId",
    bookmarks: "postId",
    moderationActions: "caseId",
    liveChat: "streamId",
    liveViewers: "streamId",
    circleEvents: "circleId",
    postMediaAlts: "postId",
  };
  const field = parentFields[table];
  return (
    !field ||
    page.rows.every(row => exactScopeId(stringValue(row, field)) === exact)
  );
}

/** Editors receive safe fields plus the source's explicit removal-mode hint. */
export function sourceActionRow(
  table: SourceTable,
  projected: Row,
  source: Row
): Row {
  return {
    ...projected,
    ...(table === "moderationCases" &&
    ["hold", "delete"].includes(stringValue(source, "removalMode"))
      ? { removalMode: source.removalMode }
      : {}),
  };
}

export function scopeNavigation(
  path: "/circles" | "/content" | "/reports" | "/live",
  id: string
) {
  const exact = exactScopeId(id);
  return exact ? `${path}?scope=${encodeURIComponent(exact)}` : path;
}

export function workspacePagination(
  page: DataPage | null,
  position = page?.offset ?? 0
) {
  const cursorPage = Boolean(
    page &&
    ["users", "posts"].includes(page.table) &&
    Object.hasOwn(page, "nextCursor")
  );
  const cursor =
    cursorPage && typeof page?.nextCursor === "string" && page.nextCursor.trim()
      ? page.nextCursor
      : undefined;
  const count = page?.rows.length ?? 0;
  const hasNext = Boolean(
    page &&
    count > 0 &&
    (cursorPage
      ? cursor
      : page.total !== null
        ? position + count < page.total
        : count >= page.limit && page.limit > 0)
  );
  return {
    hasNext,
    hasPrevious: Boolean(page && position > 0),
    cursor,
    exhausted: Boolean(page && !hasNext),
  };
}

export function sourceActionDisabledReason({
  action,
  row,
  role,
  writesReady,
  pending,
  scope,
  table,
}: {
  action: NativeActionType;
  row: Row;
  role: AdminRole;
  writesReady: boolean;
  pending: boolean;
  scope: string;
  table: SourceTable;
}): string | null {
  const label = actionLabel(action);
  if (pending)
    return `${label} is unavailable while a source action is pending.`;
  if (!actionRoleAllowed(role, action))
    return `${label} is not permitted for your current console role.`;
  if (!writesReady)
    return `${label} requires a ready live source write connection.`;
  if (
    ["circle.home", "circle.pin"].includes(action) &&
    (!exactScopeId(scope) || exactScopeId(scope) !== positiveInteger(row.id))
  )
    return `${label} requires an exact authorized circle read. Select the circle ID and load it first.`;
  if (
    scope &&
    ["memberships", "moderationCases"].includes(table) &&
    exactScopeId(scope) !== positiveInteger(row.circleId)
  )
    return `${label} is unavailable for this scope. Reload the authorized circle.`;
  if (!actionAvailableForRow(action, row)) {
    if (action === "circle.home" || action === "circle.pin")
      return `${label} requires home fields returned by an exact source-circle owner/moderator read. A console role does not grant circle authority.`;
    if (action === "user.suspend" || action === "user.unsuspend")
      return `${label} requires a returned source suspension state and a compatible account state.`;
    if (action === "post.takedown" || action === "post.restore")
      return `${label} requires a returned source takedown state and a compatible post state.`;
    return `${label} is unavailable in this record’s current source state.`;
  }
  return null;
}

type ScopeDiscoveryKind = "circleId" | "postId" | "streamId";

type ScopeDiscoveryResult = {
  kind: ScopeDiscoveryKind;
  id: number;
  exists: boolean;
  accessible: boolean;
  privacy?: "public" | "private" | "unknown";
};

function discoveryKindFor(
  kind: NonNullable<TablePolicy["scope"]>
): ScopeDiscoveryKind | null {
  if (kind === "circleId" || kind === "postId" || kind === "streamId")
    return kind;
  return null;
}

function describeDiscovery(result: ScopeDiscoveryResult): string {
  if (!result.exists || !result.accessible) {
    return "No accessible record for this ID (missing and inaccessible private scopes look the same).";
  }
  if (result.privacy === "private") {
    return "Private record confirmed — you have current scoped authority.";
  }
  if (result.privacy === "public") {
    return "Public record confirmed.";
  }
  return "Record confirmed.";
}

export function ScopeGuidance({
  kind,
  required,
  scope,
  onChange,
  context,
  recentIds = [],
}: {
  kind: NonNullable<TablePolicy["scope"]>;
  required: boolean;
  scope: string;
  onChange: (scope: string) => void;
  context?: string;
  /**
   * IDs already returned by an authorized page in this session. They are
   * navigation hints only: selecting one still reloads through ordinary
   * scoped authorization and discloses no private fields beyond the ID.
   */
  recentIds?: readonly string[];
}) {
  const label = `${readableField(kind).replace(/Id$/, "ID")} (exact ${required ? "required" : "optional"} scope)`;
  const circle = kind === "circleId";
  const post = kind === "postId" || kind === "caseId";
  const discoveryKind = discoveryKindFor(kind);
  const [discoveryBusy, setDiscoveryBusy] = React.useState(false);
  const [discoveryNote, setDiscoveryNote] = React.useState<string | null>(null);
  const suggestions = Array.from(
    new Set(
      recentIds
        .map(value => String(value).trim())
        .filter(value => /^\d{1,10}$/.test(value))
    )
  ).slice(0, 8);

  React.useEffect(() => {
    setDiscoveryNote(null);
  }, [scope, kind]);

  async function confirmExactScope() {
    if (!discoveryKind) return;
    const id = scope.trim();
    if (!/^\d{1,12}$/.test(id)) {
      setDiscoveryNote("Enter an exact positive source ID first.");
      return;
    }
    setDiscoveryBusy(true);
    setDiscoveryNote(null);
    try {
      const result = await api<ScopeDiscoveryResult>(
        "/api/admin/scope-discovery",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-circles-admin": "1",
          },
          body: JSON.stringify({ kind: discoveryKind, id }),
        }
      );
      setDiscoveryNote(describeDiscovery(result));
    } catch (error) {
      setDiscoveryNote(
        error instanceof Error ? error.message : "Scope confirmation failed."
      );
    } finally {
      setDiscoveryBusy(false);
    }
  }

  return (
    <div className="workspace-scope-guide">
      <label className="field workspace-scope-entry">
        <span>{label}</span>
        <input
          className="input"
          value={scope}
          onChange={event => onChange(event.target.value)}
          inputMode="numeric"
          aria-describedby="workspace-scope-help"
          placeholder="Exact source ID"
        />
      </label>
      {discoveryKind ? (
        <div className="workspace-scope-confirm">
          <button
            type="button"
            className="btn btn-ghost"
            disabled={discoveryBusy || !scope.trim()}
            onClick={() => void confirmExactScope()}
          >
            {discoveryBusy ? "Confirming…" : "Confirm ID access"}
          </button>
          {discoveryNote ? (
            <p className="page-note" role="status">
              {discoveryNote}
            </p>
          ) : null}
        </div>
      ) : null}
      <p id="workspace-scope-help" className="page-note">
        {circle ? (
          <>
            <a className="text-link" href="/circles">
              Find a circle
            </a>{" "}
            in the permitted public directory. Private circle IDs must come from
            an existing authorized source context; they are not discoverable
            here.{" "}
          </>
        ) : post ? (
          <>
            <a className="text-link" href="/content">
              Find a post
            </a>{" "}
            in permitted Content.{" "}
            {kind === "caseId"
              ? "Find its case in the exact-circle Reports queue. "
              : "Use its post ID, not its circle ID. "}
          </>
        ) : (
          <>
            <a className="text-link" href="/live">
              Find a stream
            </a>{" "}
            in the permitted stream directory. Use its stream ID, not its circle
            ID.{" "}
          </>
        )}
        Enter the exact ID, then load to verify current access. Missing,
        foreign, and inaccessible scopes disclose no record context. Console
        roles do not grant source-circle authority.
      </p>
      {suggestions.length ? (
        <div
          className="workspace-scope-suggestions"
          aria-label="Recently authorized scope IDs"
        >
          <p className="field-help">
            Recently authorized IDs from the current results. Choosing one only
            fills the exact ID field; access is rechecked on load.
          </p>
          <div className="workspace-scope-suggestion-row">
            {suggestions.map(id => (
              <button
                key={id}
                type="button"
                className="btn btn-ghost"
                aria-pressed={scope === id}
                onClick={() => onChange(id)}
              >
                {id}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {scope ? (
        <p className="page-note workspace-scope-context">
          Selected {readableField(kind).replace(/Id$/, "ID")}:{" "}
          <strong>{scope}</strong> ·{" "}
          {context || "Not verified in the current results"}
        </p>
      ) : null}
    </div>
  );
}

export function DomainRecordTable({
  table,
  definition,
  rows,
  fields,
  actions,
  role,
  writesReady,
  pending,
  scope,
  onView,
  onAction,
  onSelectScope,
}: {
  table: MobileTable;
  definition: DomainWorkspaceDefinition;
  rows: Row[];
  fields: string[];
  actions: NativeActionType[];
  role: AdminRole;
  writesReady: boolean;
  pending: boolean;
  scope: string;
  onView: (index: number) => void;
  onAction: (action: NativeActionType, index: number) => void;
  onSelectScope: (id: string) => void;
}) {
  const columns = domainColumns(definition, fields);
  return (
    <div className="table-wrap domain-record-wrap">
      <table className="data-table domain-record-table">
        <thead>
          <tr>
            <th>{readableField(definition.record)}</th>
            {columns.map(field => (
              <th key={field}>
                {field === "role" && table === "users"
                  ? "Source role"
                  : readableField(field)}
              </th>
            ))}
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const identity = domainRecordIdentity(table, row);
            return (
              <tr key={`${identity.id}-${index}`}>
                <td data-label={readableField(definition.record)}>
                  <strong className="domain-record-identity">
                    {identity.label}
                  </strong>
                  <span className="domain-record-id">
                    {readableField(definition.record)} ID:{" "}
                    {identity.id || "Unavailable"}
                  </span>
                </td>
                {columns.map(field => (
                  <td key={field} data-label={readableField(field)}>
                    {(field === "suspended" || field === "takenDown") &&
                    row[field] == null
                      ? "Source state unavailable"
                      : formatValue(row[field])}
                  </td>
                ))}
                <td data-label="Actions">
                  <div className="table-action domain-record-actions">
                    <button
                      className="btn btn-secondary"
                      type="button"
                      onClick={() => onView(index)}
                    >
                      View {definition.record}
                    </button>
                    {(table === "circles" || table === "streams") &&
                    exactScopeId(identity.id) ? (
                      <button
                        className="btn btn-secondary"
                        type="button"
                        onClick={() => onSelectScope(identity.id)}
                      >
                        Use {table === "circles" ? "circle" : "stream"} ID
                      </button>
                    ) : null}
                    {table === "circles" && exactScopeId(identity.id) ? (
                      <>
                        <a
                          className="btn btn-ghost"
                          href={scopeNavigation("/reports", identity.id)}
                        >
                          Review circle reports
                        </a>
                        <a
                          className="btn btn-ghost"
                          href={scopeNavigation("/content", identity.id)}
                        >
                          View circle content
                        </a>
                      </>
                    ) : null}
                    {table === "posts" &&
                    exactScopeId(stringValue(row, "circleId")) ? (
                      <a
                        className="btn btn-ghost"
                        href={scopeNavigation(
                          "/reports",
                          stringValue(row, "circleId")
                        )}
                      >
                        Review circle reports
                      </a>
                    ) : null}
                    {actions.map(action => {
                      const reason = sourceActionDisabledReason({
                        action,
                        row,
                        role,
                        writesReady,
                        pending,
                        scope,
                        table,
                      });
                      const reasonId = `workspace-${index}-${action.replace(/\./g, "-")}-reason`;
                      return (
                        <div
                          className="workspace-action-availability"
                          key={action}
                        >
                          <button
                            className="btn btn-secondary"
                            type="button"
                            disabled={Boolean(reason)}
                            aria-describedby={reason ? reasonId : undefined}
                            onClick={() => onAction(action, index)}
                          >
                            {actionLabel(action)}
                          </button>
                          {reason ? (
                            <p className="page-note" id={reasonId}>
                              {reason}
                            </p>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function DomainRecordDetail({
  table,
  row,
  fields,
}: {
  table: MobileTable;
  row: Row;
  fields: string[];
}) {
  const identity = domainRecordIdentity(table, row);
  return (
    <>
      <p className="page-note">
        <strong>{identity.label}</strong> · Exact{" "}
        {DOMAIN_WORKSPACES[table]?.record ?? "record"} ID:{" "}
        {identity.id || "Unavailable"}
      </p>
      <dl className="detail-grid parity-row-detail">
        {fields.map(field => (
          <div key={field}>
            <dt>{readableField(field)}</dt>
            <dd>{formatValue(row[field])}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
