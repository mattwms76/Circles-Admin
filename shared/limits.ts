/**
 * Input limits shared by the browser and the server so a form and the API it
 * posts to can never disagree. Lengths are code points on the server where the
 * request is validated; the profile name limit instead matches the mobile app's
 * UTF-16 `String#length` rule (see parity-input).
 */

/** Reason / audit note attached to a state-changing request. */
export const NOTE_MIN_LENGTH = 5;
export const NOTE_MAX_LENGTH = 500;
/** Free-text search box. */
export const SEARCH_MAX_LENGTH = 128;
/** Profile and operator display names (server side). */
export const DISPLAY_NAME_MAX_LENGTH = 120;
/** Operator sign-in identity (OpenID). */
export const OPERATOR_OPEN_ID_MAX_LENGTH = 64;
