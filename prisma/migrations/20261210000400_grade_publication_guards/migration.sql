-- Enforce grade limits and publication immutability in PostgreSQL itself.
-- The assessment row lock serializes grade writes with publication.
CREATE OR REPLACE FUNCTION public.klarysmart_guard_grade_write()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  assessment_status public."AssessmentStatus";
  assessment_max numeric(7,2);
BEGIN
  IF TG_OP = 'UPDATE' AND (
    NEW."organizationId" <> OLD."organizationId"
    OR NEW."assessmentId" <> OLD."assessmentId"
    OR NEW."enrollmentId" <> OLD."enrollmentId"
    OR NEW."schoolClassId" <> OLD."schoolClassId"
    OR NEW."academicYearId" <> OLD."academicYearId"
  ) THEN
    RAISE EXCEPTION 'Grade ownership and academic scope are immutable' USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'DELETE' THEN
    SELECT a."status", a."maxPoints"
      INTO assessment_status, assessment_max
      FROM public."Assessment" a
     WHERE a."organizationId" = OLD."organizationId"
       AND a."id" = OLD."assessmentId"
     FOR UPDATE;
    IF assessment_status = 'PUBLISHED' THEN
      RAISE EXCEPTION 'Published assessment grades are immutable' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;

  SELECT a."status", a."maxPoints"
    INTO assessment_status, assessment_max
    FROM public."Assessment" a
   WHERE a."organizationId" = NEW."organizationId"
     AND a."id" = NEW."assessmentId"
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assessment not found in this organization' USING ERRCODE = '23503';
  END IF;
  IF assessment_status <> 'DRAFT' THEN
    RAISE EXCEPTION 'Published assessment grades are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW."points" < 0 OR NEW."points" > assessment_max THEN
    RAISE EXCEPTION 'Grade points must be between zero and the assessment maximum' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "Grade_guard_write"
BEFORE INSERT OR UPDATE OR DELETE ON public."Grade"
FOR EACH ROW EXECUTE FUNCTION public.klarysmart_guard_grade_write();

CREATE OR REPLACE FUNCTION public.klarysmart_guard_published_assessment()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD."status" = 'PUBLISHED' THEN
    RAISE EXCEPTION 'Published assessments are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW."status" = 'PUBLISHED' AND (
    NEW."publishedAt" IS NULL OR NEW."publishedByUserId" IS NULL
  ) THEN
    RAISE EXCEPTION 'Publication metadata is required' USING ERRCODE = '23514';
  END IF;
  IF NEW."status" = 'DRAFT' AND (
    NEW."publishedAt" IS NOT NULL OR NEW."publishedByUserId" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Draft assessments cannot have publication metadata' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "Assessment_guard_update"
BEFORE UPDATE ON public."Assessment"
FOR EACH ROW EXECUTE FUNCTION public.klarysmart_guard_published_assessment();

CREATE OR REPLACE FUNCTION public.klarysmart_guard_published_assessment_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD."status" = 'PUBLISHED' THEN
    RAISE EXCEPTION 'Published assessments cannot be deleted' USING ERRCODE = '23514';
  END IF;
  RETURN OLD;
END
$$;

CREATE TRIGGER "Assessment_guard_delete"
BEFORE DELETE ON public."Assessment"
FOR EACH ROW EXECUTE FUNCTION public.klarysmart_guard_published_assessment_delete();
