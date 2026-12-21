BEGIN;

INSERT INTO public."ClassSubject" ("organizationId","schoolClassId","academicYearId","subjectId")
VALUES (
  '10000000-0000-4000-8000-000000000001'::uuid,
  '51000000-0000-4000-8000-000000000001'::uuid,
  '50000000-0000-4000-8000-000000000001'::uuid,
  '52000000-0000-4000-8000-000000000001'::uuid
);

UPDATE public."ClassSubject"
   SET "deletedAt" = now()
 WHERE "organizationId" = '10000000-0000-4000-8000-000000000001'::uuid
   AND "schoolClassId" = '51000000-0000-4000-8000-000000000001'::uuid
   AND "academicYearId" = '50000000-0000-4000-8000-000000000001'::uuid
   AND "subjectId" = '52000000-0000-4000-8000-000000000001'::uuid;

INSERT INTO public."ClassSubject" AS existing
  ("organizationId","schoolClassId","academicYearId","subjectId")
VALUES (
  '10000000-0000-4000-8000-000000000001'::uuid,
  '51000000-0000-4000-8000-000000000001'::uuid,
  '50000000-0000-4000-8000-000000000001'::uuid,
  '52000000-0000-4000-8000-000000000001'::uuid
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
     WHERE "organizationId" = '10000000-0000-4000-8000-000000000001'::uuid
       AND "schoolClassId" = '51000000-0000-4000-8000-000000000001'::uuid
       AND "academicYearId" = '50000000-0000-4000-8000-000000000001'::uuid
       AND "subjectId" = '52000000-0000-4000-8000-000000000001'::uuid
       AND "syncVersion" = 2
       AND "deletedAt" IS NULL
  ) THEN
    RAISE EXCEPTION 'ClassSubject reactivation did not advance its version and clear its tombstone';
  END IF;
END $$;

ROLLBACK;
