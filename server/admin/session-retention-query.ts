/**
 * The one place that defines what "a live session" and "awaiting retention
 * purge" mean, so the purge and the posture strip can never disagree about
 * which rows they are counting.
 */
export function circlesAdminSessionsLiveSql(): string {
  return `
    SELECT
      count(*) FILTER (
        WHERE revoked_at IS NULL AND expires_at > now()
      )::int AS active,
      count(*) FILTER (
        WHERE expires_at < now() - interval '30 days'
           OR revoked_at < now() - interval '30 days'
      )::int AS pending_purge
    FROM circles_admin.sessions
  `;
}

/** The retention window the purge uses, kept beside the predicate above. */
export const SESSION_RETENTION_DAYS = 30;
