-- Monotonic, commit-ordered per-tenant journal positions.
ALTER TABLE public."SyncChange" ADD COLUMN "sequence" BIGINT;
WITH ranked AS (
  SELECT "id", row_number() OVER (PARTITION BY "organizationId" ORDER BY "createdAt", "id") AS position
  FROM public."SyncChange"
)
UPDATE public."SyncChange" AS change SET "sequence" = ranked.position
FROM ranked WHERE ranked."id" = change."id";
ALTER TABLE public."SyncChange" ALTER COLUMN "sequence" SET NOT NULL;
CREATE UNIQUE INDEX "SyncChange_organizationId_sequence_key" ON public."SyncChange" ("organizationId", "sequence");

CREATE TABLE public."SyncJournalState" (
  "organizationId" UUID PRIMARY KEY REFERENCES public."Organization"("id") ON DELETE CASCADE,
  "lastSequence" BIGINT NOT NULL DEFAULT 0 CHECK ("lastSequence" >= 0)
);
INSERT INTO public."SyncJournalState" ("organizationId", "lastSequence")
SELECT organization."id", COALESCE(MAX(change."sequence"), 0)
FROM public."Organization" organization
LEFT JOIN public."SyncChange" change ON change."organizationId" = organization."id"
GROUP BY organization."id";
ALTER TABLE public."SyncJournalState" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "SyncJournalState_tenant_isolation" ON public."SyncJournalState"
  USING ("organizationId" = app_current_organization_id())
  WITH CHECK ("organizationId" = app_current_organization_id());

CREATE OR REPLACE FUNCTION public.assign_sync_change_sequence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE assigned BIGINT;
BEGIN
  INSERT INTO public."SyncJournalState" ("organizationId", "lastSequence")
  VALUES (NEW."organizationId", 1)
  ON CONFLICT ("organizationId") DO UPDATE
    SET "lastSequence" = public."SyncJournalState"."lastSequence" + 1
  RETURNING "lastSequence" INTO assigned;
  NEW."sequence" := assigned;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "SyncChange_assign_sequence"
BEFORE INSERT ON public."SyncChange"
FOR EACH ROW EXECUTE FUNCTION public.assign_sync_change_sequence();

CREATE OR REPLACE FUNCTION public.lock_sync_journal_state(p_organization_id UUID) RETURNS BIGINT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE current_sequence BIGINT;
BEGIN
  IF p_organization_id IS DISTINCT FROM app_current_organization_id() THEN
    RAISE EXCEPTION USING MESSAGE = 'tenant context mismatch';
  END IF;
  INSERT INTO public."SyncJournalState" ("organizationId", "lastSequence")
  VALUES (p_organization_id, 0) ON CONFLICT ("organizationId") DO NOTHING;
  SELECT "lastSequence" INTO current_sequence
  FROM public."SyncJournalState"
  WHERE "organizationId" = p_organization_id FOR UPDATE;
  RETURN current_sequence;
END;
$$;
REVOKE ALL ON FUNCTION public.lock_sync_journal_state(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_sync_journal_state(UUID) TO klarysmart_runtime;

-- The state table is accessed only by the SECURITY DEFINER trigger/lock functions.
REVOKE ALL ON TABLE public."SyncJournalState" FROM PUBLIC;
