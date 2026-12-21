BEGIN;

INSERT INTO public."Organization" ("id","name","slug","updatedAt")
VALUES ('21000000-0000-4000-8000-000000000001','Catalog Sync School','catalog-sync-school',now());

INSERT INTO public."AcademicYear" ("id","organizationId","name","startsOn","endsOn","status")
VALUES ('22000000-0000-4000-8000-000000000001','21000000-0000-4000-8000-000000000001','2026-2027','2026-09-01','2027-06-30','ACTIVE');

INSERT INTO public."SchoolClass" ("id","organizationId","academicYearId","name","code","gradeLevel")
VALUES ('23000000-0000-4000-8000-000000000001','21000000-0000-4000-8000-000000000001','22000000-0000-4000-8000-000000000001','Sixième A','6A','6');

INSERT INTO public."Subject" ("id","organizationId","code","name")
VALUES ('24000000-0000-4000-8000-000000000001','21000000-0000-4000-8000-000000000001','MAT','Mathématiques');

INSERT INTO public."ClassSubject" ("organizationId","schoolClassId","academicYearId","subjectId")
VALUES (
  '21000000-0000-4000-8000-000000000001'::uuid,
  '23000000-0000-4000-8000-000000000001'::uuid,
  '22000000-0000-4000-8000-000000000001'::uuid,
  '24000000-0000-4000-8000-000000000001'::uuid
);

UPDATE public."ClassSubject"
   SET "deletedAt" = now()
 WHERE "organizationId" = '21000000-0000-4000-8000-000000000001'::uuid
   AND "schoolClassId" = '23000000-0000-4000-8000-000000000001'::uuid
   AND "academicYearId" = '22000000-0000-4000-8000-000000000001'::uuid
   AND "subjectId" = '24000000-0000-4000-8000-000000000001'::uuid;

INSERT INTO public."ClassSubject" AS existing
  ("organizationId","schoolClassId","academicYearId","subjectId")
VALUES (
  '21000000-0000-4000-8000-000000000001'::uuid,
  '23000000-0000-4000-8000-000000000001'::uuid,
  '22000000-0000-4000-8000-000000000001'::uuid,
  '24000000-0000-4000-8000-000000000001'::uuid
)
ON CONFLICT ("organizationId","schoolClassId","academicYearId","subjectId")
DO UPDATE SET
  "deletedAt" = NULL,
  "syncVersion" = existing."syncVersion" + 1,
  "updatedAt" = now()
WHERE existing."deletedAt" IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public."ClassSubject"
     WHERE "organizationId" = '21000000-0000-4000-8000-000000000001'::uuid
       AND "schoolClassId" = '23000000-0000-4000-8000-000000000001'::uuid
       AND "academicYearId" = '22000000-0000-4000-8000-000000000001'::uuid
       AND "subjectId" = '24000000-0000-4000-8000-000000000001'::uuid
       AND "syncVersion" = 2
       AND "deletedAt" IS NULL
  ) THEN
    RAISE EXCEPTION 'ClassSubject reactivation did not advance its version and clear its tombstone';
  END IF;
END $$;

ROLLBACK;
