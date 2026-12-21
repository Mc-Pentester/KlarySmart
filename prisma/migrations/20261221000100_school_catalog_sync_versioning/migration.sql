-- Additive replication metadata for the school catalog.
ALTER TABLE public."SchoolClass"
  ADD COLUMN "syncVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "deletedAt" TIMESTAMP(3),
  ADD CONSTRAINT "SchoolClass_syncVersion_check" CHECK ("syncVersion" >= 1);

ALTER TABLE public."Subject"
  ADD COLUMN "syncVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "deletedAt" TIMESTAMP(3),
  ADD CONSTRAINT "Subject_syncVersion_check" CHECK ("syncVersion" >= 1);

ALTER TABLE public."ClassSubject"
  ADD COLUMN "syncVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "deletedAt" TIMESTAMP(3),
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD CONSTRAINT "ClassSubject_syncVersion_check" CHECK ("syncVersion" >= 1);

CREATE INDEX "SchoolClass_organizationId_updatedAt_id_idx"
  ON public."SchoolClass" ("organizationId", "updatedAt", "id");
CREATE INDEX "SchoolClass_organizationId_deletedAt_id_idx"
  ON public."SchoolClass" ("organizationId", "deletedAt", "id")
  WHERE "deletedAt" IS NOT NULL;
CREATE INDEX "Subject_organizationId_updatedAt_id_idx"
  ON public."Subject" ("organizationId", "updatedAt", "id");
CREATE INDEX "Subject_organizationId_deletedAt_id_idx"
  ON public."Subject" ("organizationId", "deletedAt", "id")
  WHERE "deletedAt" IS NOT NULL;
CREATE INDEX "ClassSubject_organizationId_updatedAt_idx"
  ON public."ClassSubject" ("organizationId", "updatedAt", "schoolClassId", "academicYearId", "subjectId");
CREATE INDEX "ClassSubject_organizationId_deletedAt_idx"
  ON public."ClassSubject" ("organizationId", "deletedAt", "schoolClassId", "academicYearId", "subjectId")
  WHERE "deletedAt" IS NOT NULL;
