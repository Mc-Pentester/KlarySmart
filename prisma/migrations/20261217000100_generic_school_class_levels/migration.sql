-- Make education group values configurable by each institution.
-- The previous migration assigned a fixed Haitian curriculum to known grade labels.
-- Neutralize only those generated classification codes; keep class names and grade labels intact.
ALTER TABLE public."SchoolClass"
  DROP CONSTRAINT IF EXISTS "SchoolClass_education_stage_check";

UPDATE public."SchoolClass"
SET "educationStage" = 'GENERAL'
WHERE "educationStage" IN (
  'PRESCHOOL',
  'FUNDAMENTAL_1',
  'FUNDAMENTAL_2',
  'FUNDAMENTAL_3',
  'SECONDARY',
  'OTHER'
);

ALTER TABLE public."SchoolClass"
  ALTER COLUMN "educationStage" SET DEFAULT 'GENERAL';

COMMENT ON COLUMN public."SchoolClass"."educationStage"
  IS 'Institution-defined educational stage or grouping; not tied to a country-specific curriculum.';
