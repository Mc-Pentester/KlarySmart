-- Add soft deletion for attendance aggregates and a dedicated least-privilege grant.
BEGIN;

ALTER TABLE public."AttendanceSheet"
  ADD COLUMN "deletedAt" timestamptz;

CREATE INDEX "AttendanceSheet_tenant_deleted_idx"
  ON public."AttendanceSheet" ("organizationId", "deletedAt", "id");

CREATE POLICY "Permission_catalog_migration_insert"
  ON public."Permission"
  FOR INSERT
  TO klarysmart_migrator
  WITH CHECK (true);

INSERT INTO public."Permission" ("id", "key", "description")
VALUES ('61000000-0000-4000-8000-000000000066', 'attendance.delete', 'Supprimer logiquement une feuille de présence.')
ON CONFLICT ("key") DO NOTHING;

DROP POLICY "Permission_catalog_migration_insert" ON public."Permission";

COMMIT;
