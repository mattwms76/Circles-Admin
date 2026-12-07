// Author: Grok
import { changesToday, summariseChanges } from "./today-changes";
import * as React from "react";
import { EmptyState } from "@/admin/ui";
import type { AdminOperator, AuditEntry } from "@shared/admin";
import {
  LoadedPageCsvButton,
  PAGE_SIZE,
  PageHeader,
  PageProps,
  Pagination,
  ROLE_DESCRIPTIONS,
  SearchField,
  ServerPagination,
  formatDate,
  matches,
  pageItems,
  titleCase,
  useIdentityReset,
} from "./shared";
import AuditExportPanel from "@/admin/AuditExportPanel";
import { Link } from "wouter";
import { auditTargetLink } from "@shared/audit-links";
import { useControlPage } from "@/admin/useControlPage";

/**
 * Renders an audit target. A row that names a record the console can open is a
 * link; a row whose record has since been deleted says so rather than dead-ending
 * in an empty page; anything with no console surface stays plain text.
 */
const AuditTarget = ({ entry }: { entry: AuditEntry }) => {
  const link = auditTargetLink(entry.target, entry.targetId);
  if (!link)
    return (
      <>
        <strong>{entry.target}</strong>
        <small>{entry.targetId}</small>
      </>
    );
  if (entry.targetExists === false)
    return (
      <>
        <strong>{entry.target}</strong>
        <small>
          {entry.targetId} · <span className="muted">deleted</span>
        </small>
      </>
    );
  return (
    <Link
      href={link.href}
      className="text-link"
      aria-label={`Open ${link.label} ${entry.targetId}`}
    >
      <strong>{entry.target}</strong>
      <small>{entry.targetId}</small>
    </Link>
  );
};

const AuditPage = ({ data, search }: Pick<PageProps, "data" | "search">) => {
  const [query, setQuery] = React.useState("");
  const [role, setRole] = React.useState<"all" | AdminOperator["role"]>("all");
  const isLive = data.connection.mode === "live";
  const rawAuditRestricted = isLive && data.actor.role === "analyst";
  const canReadLiveAudit = isLive && !rawAuditRestricted;
  const controlQuery = React.useMemo(
    () => [search, query].filter(Boolean).join(" "),
    [query, search]
  );
  const auditControl = useControlPage<{
    id: string;
    actor: string;
    actorRole: AdminOperator["role"];
    action: string;
    target: string;
    targetId: string;
    note: string;
    createdAt: string;
    targetExists?: boolean;
  }>({
    active: canReadLiveAudit,
    endpoint: "/api/admin/audit",
    actor: data.actor,
    q: controlQuery,
    role,
    pageSize: PAGE_SIZE,
  });
  const reset = React.useCallback(() => {
    setQuery("");
    setRole("all");
  }, []);
  useIdentityReset(reset, data.actor.id, data.connection.mode);
  const filtered = React.useMemo(
    () =>
      data.audit.filter(
        entry =>
          (role === "all" || entry.actorRole === role) &&
          matches(
            controlQuery,
            entry.actor,
            entry.action,
            entry.target,
            entry.targetId,
            entry.note,
            entry.actorRole
          )
      ),
    [controlQuery, data.audit, role]
  );
  const pageData = pageItems(filtered, auditControl.page);
  const rows = isLive
    ? canReadLiveAudit
      ? auditControl.items
      : []
    : pageData.items;
  const loading = canReadLiveAudit && auditControl.state === "loading";
  const controlError = canReadLiveAudit ? auditControl.error : "";
  const exportRows = rows.map(entry => ({
    timestamp: formatDate(entry.createdAt, true),
    actor: entry.actor,
    role: entry.actorRole,
    action: entry.action,
    target: entry.target,
    targetId: entry.targetId,
    note: entry.note,
  }));
  return (
    <section className="panel operations-page">
      <PageHeader
        title="Audit log"
        description={
          rawAuditRestricted
            ? "Aggregate operational counts remain available elsewhere; raw audit entries are restricted for analyst roles."
            : isLive
              ? "Read-only administrative records loaded one server-paginated page at a time; this is not a full-history export."
              : "Read-only administrative records from the local demo workspace."
        }
        data={data}
        count={isLive ? undefined : filtered.length}
        actions={
          rawAuditRestricted ? null : (
            <>
              {canReadLiveAudit ? (
                <span className="summary-count">
                  Page {auditControl.page} loaded
                </span>
              ) : null}
              <LoadedPageCsvButton
                filename={`circles-admin-audit-page-${isLive ? auditControl.page : pageData.currentPage}-loaded-only.csv`}
                rows={exportRows}
              />
            </>
          )
        }
      />
      {!rawAuditRestricted && isLive ? (
        <p className="page-note" role="status" aria-label="Changes made today">
          {summariseChanges(
            changesToday(data.audit, Date.now(), data.actor.name)
          )}
        </p>
      ) : null}
      <details className="audit-export-disclosure">
        <summary>Export audit review period</summary>
        <AuditExportPanel data={data} />
      </details>
      {!rawAuditRestricted ? (
        <div className="toolbar">
          <SearchField
            value={query}
            onChange={setQuery}
            label="Search audit actor, action, target, or note"
          />
          <label className="filter-group">
            <span className="sr-only">Actor role</span>
            <select
              className="input"
              value={role}
              onChange={event => setRole(event.target.value as typeof role)}
            >
              <option value="all">All roles</option>
              {(Object.keys(ROLE_DESCRIPTIONS) as AdminOperator["role"][]).map(
                item => (
                  <option key={item} value={item}>
                    {titleCase(item)}
                  </option>
                )
              )}
            </select>
          </label>
        </div>
      ) : null}
      {rawAuditRestricted ? (
        <p className="page-note" role="status">
          Raw audit entries can identify operators and targets, so they are not
          available to analyst roles. Use the analytics workspace for aggregate
          retained-record counts; no raw audit page was requested.
        </p>
      ) : null}
      {loading ? (
        <p className="page-note" role="status">
          Loading the requested audit page…
        </p>
      ) : null}
      {controlError ? (
        <div className="page-note page-note-error" role="alert">
          <p>{controlError}</p>
          <button
            className="btn btn-secondary"
            type="button"
            onClick={auditControl.retry}
          >
            Retry audit page
          </button>
        </div>
      ) : null}
      {rows.length ? (
        <>
          <div className="table-wrap">
            <table className="data-table responsive-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Target</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(entry => (
                  <tr key={entry.id}>
                    <td className="primary-cell">
                      {formatDate(entry.createdAt, true)}
                    </td>
                    <td data-label="Actor">
                      <strong>{entry.actor}</strong>
                      <small>{titleCase(entry.actorRole)}</small>
                    </td>
                    <td data-label="Action">{entry.action}</td>
                    <td data-label="Target">
                      <AuditTarget entry={entry} />
                    </td>
                    <td data-label="Note" className="table-note">
                      {entry.note || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {isLive ? (
            <ServerPagination
              page={auditControl.page}
              hasNext={auditControl.hasNext}
              loading={loading}
              onPageChange={auditControl.setPage}
            />
          ) : (
            <Pagination
              page={pageData.currentPage}
              totalPages={pageData.totalPages}
              count={filtered.length}
              onPageChange={auditControl.setPage}
            />
          )}
        </>
      ) : !loading && !controlError && (!isLive || canReadLiveAudit) ? (
        <EmptyState
          title="No audit entries match"
          description={
            isLive
              ? "No audit records were returned for this server-paginated search."
              : "Try another role or broaden the search terms."
          }
        />
      ) : null}
    </section>
  );
};

export { AuditPage };
