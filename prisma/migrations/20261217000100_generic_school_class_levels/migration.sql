-- Make education group values configurable by each institution.
-- Existing class labels and records are deliberately left unchanged.
ALTER TABLE public."SchoolClass"
  DROP CONSTRAINT IF EXISTS "SchoolClass_education_stage_check";

ALTER TABLE public."SchoolClass"
  ALTER COLUMN "educationStage" SET DEFAULT 'GENERAL';

COMMENT ON COLUMN public."SchoolClass"."educationStage"
  IS 'Institution-defined educational stage or grouping; not tied to a country-specific curriculum.';
