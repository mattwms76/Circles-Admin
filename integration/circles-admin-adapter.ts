/**
 * Retired overlay adapter.
 *
 * Live `user.status`, `user.verify`, `circle.status`, `post.status`, and
 * `stream.end` return HTTP 410 before any database write. Do not copy this
 * file into the mobile API, and do not apply `circles_admin.entity_state` as
 * mobile enforcement. Source changes use the named native operations.
 */
export const RETIRED_ADMIN_OVERLAY_ADAPTER = true;
