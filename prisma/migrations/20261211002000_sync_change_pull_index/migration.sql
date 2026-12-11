CREATE INDEX "SyncChange_org_type_created_id_idx"
  ON public."SyncChange" ("organizationId", "entityType", "createdAt", "id");
