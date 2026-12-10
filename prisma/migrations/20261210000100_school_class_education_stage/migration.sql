-- Add explicit educational stage classification without rewriting applied migrations.
ALTER TABLE public."SchoolClass"
  ADD COLUMN "educationStage" varchar(30) NOT NULL DEFAULT 'FUNDAMENTAL_1';

ALTER TABLE public."SchoolClass"
  ADD CONSTRAINT "SchoolClass_education_stage_check"
  CHECK ("educationStage" IN ('PRESCHOOL','FUNDAMENTAL_1','FUNDAMENTAL_2','FUNDAMENTAL_3','SECONDARY','OTHER'));

COMMENT ON COLUMN public."SchoolClass"."educationStage"
  IS 'Educational cycle: preschool, Haitian fundamental cycles 1-3, secondary, or other.';
