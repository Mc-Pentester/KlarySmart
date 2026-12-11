-- Phase 8 hardening: restrict thread updates to the intended lifecycle fields.
-- Runtime may update timestamps and close an open thread, but cannot rewrite ownership,
-- organization, subject, creation time, or reopen/change lifecycle state.
CREATE OR REPLACE FUNCTION public.guard_school_message_thread_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."parentUserId" IS DISTINCT FROM OLD."parentUserId"
     OR NEW."subject" IS DISTINCT FROM OLD."subject"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'School message thread identity fields are immutable'
      USING ERRCODE = '42501';
  END IF;

  IF NEW."status" IS DISTINCT FROM OLD."status" THEN
    IF OLD."status" <> 'OPEN' OR NEW."status" <> 'CLOSED'
       OR NULLIF(current_setting('app.current_user_id', true), '')::uuid = OLD."parentUserId"
       OR NOT EXISTS (
         SELECT 1
         FROM public."MembershipRole" mr
         JOIN public."Role" r
           ON r."id" = mr."roleId"
          AND (r."organizationId" IS NULL OR r."organizationId" = mr."organizationId")
         JOIN public."RolePermission" rp ON rp."roleId" = r."id"
         JOIN public."Permission" p
           ON p."id" = rp."permissionId"
          AND p."key" = 'message.reply'
         WHERE mr."organizationId" = OLD."organizationId"
           AND mr."membershipId" =
             NULLIF(current_setting('app.current_membership_id', true), '')::uuid
       ) THEN
      RAISE EXCEPTION 'Only authorized staff may close an open conversation'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  NEW."updatedAt" := GREATEST(OLD."updatedAt", statement_timestamp());
  RETURN NEW;
END;
$$;

GRANT USAGE ON SCHEMA public TO klarysmart_auth_definer;
GRANT SELECT ON public."MembershipRole", public."Role",
  public."RolePermission", public."Permission" TO klarysmart_auth_definer;

-- Create the trigger while the migrator still owns the new function and has
-- its default EXECUTE right. Ownership transfer and PUBLIC revocation follow.
DROP TRIGGER IF EXISTS "SchoolMessageThread_guard_update"
  ON public."SchoolMessageThread";
CREATE TRIGGER "SchoolMessageThread_guard_update"
  BEFORE UPDATE ON public."SchoolMessageThread"
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_school_message_thread_update();

ALTER FUNCTION public.guard_school_message_thread_update()
  OWNER TO klarysmart_auth_definer;

-- The owner, not the former creator, applies the function ACL.
SET ROLE klarysmart_auth_definer;
REVOKE ALL ON FUNCTION public.guard_school_message_thread_update() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.guard_school_message_thread_update() TO klarysmart_runtime;
RESET ROLE;

REVOKE UPDATE ON public."SchoolMessageThread" FROM klarysmart_runtime;
GRANT UPDATE ("status", "updatedAt")
  ON public."SchoolMessageThread" TO klarysmart_runtime;
