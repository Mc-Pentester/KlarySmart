-- Add explicit educational stage classification without rewriting applied migrations.
ALTER TABLE public."SchoolClass"
  ADD COLUMN "educationStage" varchar(30) NOT NULL DEFAULT 'FUNDAMENTAL_1';

-- Preserve recognizable legacy grade classifications when introducing the structured field.
UPDATE public."SchoolClass"
SET "educationStage" = CASE
  WHEN "gradeLevel" ~* '(préscol|prescol|petite section|moyenne section|grande section)' THEN 'PRESCHOOL'
  WHEN "gradeLevel" ~* '(ns[1-4]|secondaire|seconde|terminale|philo)' THEN 'SECONDARY'
  WHEN "gradeLevel" ~* '(^|[^0-9])(7|8|9)([^0-9]|$)' THEN 'FUNDAMENTAL_3'
  WHEN "gradeLevel" ~* '(^|[^0-9])(5|6)([^0-9]|$)' THEN 'FUNDAMENTAL_2'
  ELSE 'FUNDAMENTAL_1'
END;

ALTER TABLE public."SchoolClass"
  ADD CONSTRAINT "SchoolClass_education_stage_check"
  CHECK ("educationStage" IN ('PRESCHOOL','FUNDAMENTAL_1','FUNDAMENTAL_2','FUNDAMENTAL_3','SECONDARY','OTHER'));

COMMENT ON COLUMN public."SchoolClass"."educationStage"
  IS 'Educational cycle: preschool, Haitian fundamental cycles 1-3, secondary, or other.';
