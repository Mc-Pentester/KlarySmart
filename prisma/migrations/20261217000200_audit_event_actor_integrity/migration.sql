-- Enforce tenant integrity for audit actor attribution at the database boundary.
-- Invoker security is deliberate: Membership RLS remains active for the runtime role.
CREATE OR REPLACE FUNCTION public.enforce_audit_event_actor_membership()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW."actorUserId" IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
       FROM public."Membership" AS m
       WHERE m."organizationId" = NEW."organizationId"
         AND m."userId" = NEW."actorUserId"
     ) THEN
    RAISE EXCEPTION 'Audit actor must belong to the event organization'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION public.enforce_audit_event_actor_membership() FROM PUBLIC;

CREATE TRIGGER "AuditEvent_actor_membership_guard"
BEFORE INSERT OR UPDATE OF "organizationId", "actorUserId"
ON public."AuditEvent"
FOR EACH ROW
EXECUTE FUNCTION public.enforce_audit_event_actor_membership();

COMMENT ON FUNCTION public.enforce_audit_event_actor_membership() IS
  'Rejects audit events attributed to users without a membership in the same organization. Invoker-security preserves tenant RLS; membership status is intentionally not evaluated so historical attribution remains valid.';
