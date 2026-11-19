-- PROPOSED - NOT APPLIED ANYWHERE - needs confirmation by the mobile database owner.
--
-- Teen Space (16-17) and Adult Space (18+) must never mix and under-16s are
-- excluded. The pinned mobile schema (captured 2026-10-24) and the live
-- circles_app schema (inspected read-only 2026-11-19) contain no age or space
-- field, so the admin console assumes this minimal contract (shared/age-space.ts):
--
--   circles_app.profiles."ageSpace"  -- the person's space: 'teen' | 'adult'
--   circles_app.circles."ageSpace"   -- the circle's space: 'teen' | 'adult'
--
-- The console treats NULL or any other label (including an under-16 marker) as
-- UNKNOWN and denies/filters it, so the columns are nullable with no default:
-- no one is admitted to a space by accident. Backfill only from a verified
-- age signal owned by the mobile app. If the mobile app already stores this
-- under other names (for example a date of birth), either add these columns as
-- derived/maintained values or tell us the real names so the contract in
-- shared/age-space.ts and server/admin/age-space.ts can be changed.
--
-- Run (if approved) as the circles_app schema owner, BEFORE
-- drizzle/migrations/0007_age_space_read_grants.sql. Rehearse locally first.
BEGIN;
ALTER TABLE circles_app.profiles ADD COLUMN IF NOT EXISTS "ageSpace" varchar(8);
ALTER TABLE circles_app.circles ADD COLUMN IF NOT EXISTS "ageSpace" varchar(8);

-- NOT VALID is unnecessary: both columns start NULL, which the CHECK allows.
ALTER TABLE circles_app.profiles
  ADD CONSTRAINT profiles_age_space_check
  CHECK ("ageSpace" IS NULL OR "ageSpace" IN ('teen', 'adult'));
ALTER TABLE circles_app.circles
  ADD CONSTRAINT circles_age_space_check
  CHECK ("ageSpace" IS NULL OR "ageSpace" IN ('teen', 'adult'));
COMMIT;
