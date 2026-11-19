/**
 * Age-space contract (ASSUMED - needs confirmation against the mobile database).
 *
 * Circles keeps Teen Space (ages 16-17) and Adult Space (18+) strictly apart
 * and excludes anyone under 16. The pinned mobile schema captured on
 * 2026-10-24 has NO age or space field, and the live `circles_app` schema
 * inspected on 2026-11-19 has none either. This console therefore defines the
 * smallest contract it needs and fails closed until the mobile database
 * provides it:
 *
 *   circles_app.profiles."ageSpace" varchar(8)  -- 'teen' | 'adult' (the person)
 *   circles_app.circles."ageSpace"  varchar(8)  -- 'teen' | 'adult' (the circle)
 *
 * Anything other than exactly 'teen' or 'adult' (NULL, '', 'under16', any other
 * label) is "unknown": it is never shown, never counted, and never the target
 * of an admin action. The column names, value labels and the choice to store
 * the space on both tables are assumptions, documented in
 * docs/age-space-separation.md and integration/proposed-mobile-age-space.sql.
 */
export const AGE_SPACES = ["teen", "adult"] as const;
export type AgeSpace = (typeof AGE_SPACES)[number];

export const AGE_SPACE_COLUMN = "ageSpace";

export const AGE_SPACE_CONTRACT = {
  column: AGE_SPACE_COLUMN,
  tables: ["profiles", "circles"],
  type: "character varying",
  udtName: "varchar",
  maxLength: 8,
  /** Optional CHECK constraints a mobile migration may add without tripping drift. */
  allowedConstraints: {
    profiles: ["profiles_age_space_check"],
    circles: ["circles_age_space_check"],
  } as Record<string, string[]>,
} as const;

export function isKnownAgeSpace(value: unknown): value is AgeSpace {
  return value === "teen" || value === "adult";
}
