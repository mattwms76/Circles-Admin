// Author: Grok
/**
 * The one place that defines what "a live session" and "awaiting retention
 * purge" mean, so the purge and the posture strip can never disagree about
 * which rows they are counting. The window below is interpolated into that
 * predicate rather than repeated in it.
 */
export const SESSION_RETENTION_DAYS = 30;

export function circlesAdminSessionsLiveSql(): string {
  return `
    SELECT
      count(*) FILTER (
        WHERE revoked_at IS NULL AND expires_at > now()
      )::int AS active,
      count(*) FILTER (
        WHERE expires_at < now() - interval '${SESSION_RETENTION_DAYS} days'
           OR revoked_at < now() - interval '${SESSION_RETENTION_DAYS} days'
      )::int AS pending_purge
    FROM circles_admin.sessions
  `;
}
