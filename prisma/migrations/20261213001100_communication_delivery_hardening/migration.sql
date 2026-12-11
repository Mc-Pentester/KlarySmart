-- Independent private-message preference and reliable report-card event delivery.
ALTER TABLE public."NotificationPreference"
  ADD COLUMN "messages" boolean NOT NULL DEFAULT true;

-- The function was transferred to auth_definer in migration 009.
-- Replace it and update its ACL while acting as its actual owner.
SET ROLE klarysmart_auth_definer;
CREATE OR REPLACE FUNCTION public.notification_preference_enabled(
  p_organization_id uuid, p_user_id uuid, p_category text
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
  SELECT CASE p_category
    WHEN 'ANNOUNCEMENT' THEN COALESCE((SELECT np."announcements" FROM public."NotificationPreference" np WHERE np."organizationId"=p_organization_id AND np."userId"=p_user_id),true)
    WHEN 'ATTENDANCE' THEN COALESCE((SELECT np."attendance" FROM public."NotificationPreference" np WHERE np."organizationId"=p_organization_id AND np."userId"=p_user_id),true)
    WHEN 'GRADE' THEN COALESCE((SELECT np."grades" FROM public."NotificationPreference" np WHERE np."organizationId"=p_organization_id AND np."userId"=p_user_id),true)
    WHEN 'FINANCE' THEN COALESCE((SELECT np."finance" FROM public."NotificationPreference" np WHERE np."organizationId"=p_organization_id AND np."userId"=p_user_id),true)
    WHEN 'MESSAGE' THEN COALESCE((SELECT np."messages" FROM public."NotificationPreference" np WHERE np."organizationId"=p_organization_id AND np."userId"=p_user_id),true)
    ELSE COALESCE((SELECT np."system" FROM public."NotificationPreference" np WHERE np."organizationId"=p_organization_id AND np."userId"=p_user_id),true)
  END;
$$;
-- auth_definer already has SELECT from migration 009; only the function
-- owner ACL is changed in this owner context.
REVOKE ALL ON FUNCTION public.notification_preference_enabled(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.notification_preference_enabled(uuid,uuid,text) TO klarysmart_runtime;
RESET ROLE;

-- ReportCardStatus currently supports ISSUED and VOIDED; there is no draft state.
-- Handle initial issuance and a future transition back to ISSUED. The existing
-- per-report-card dedupe key prevents duplicate deliveries.
CREATE OR REPLACE FUNCTION public.notify_issued_report_card()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $report_card$
DECLARE
  student_id uuid;
BEGIN
  IF NEW."status" <> 'ISSUED' OR
     (TG_OP = 'UPDATE' AND OLD."status" IS NOT DISTINCT FROM NEW."status") THEN
    RETURN NEW;
  END IF;

  SELECT e."studentId"
    INTO student_id
    FROM public."StudentEnrollment" e
   WHERE e."organizationId" = NEW."organizationId"
     AND e."id" = NEW."enrollmentId";

  IF student_id IS NOT NULL THEN
    PERFORM public.notify_student_portal_event(
      NEW."organizationId", student_id, 'GRADE', 'Bulletin disponible',
      'Un bulletin scolaire a été émis. Connectez-vous à votre espace sécurisé pour le consulter.',
      'report-card:' || NEW."id"::text, '/portail'
    );
  END IF;

  RETURN NEW;
END;
$report_card$;
DROP TRIGGER IF EXISTS "ReportCard_notify_issued" ON public."ReportCard";
CREATE TRIGGER "ReportCard_notify_issued"
AFTER INSERT OR UPDATE OF "status" ON public."ReportCard"
FOR EACH ROW EXECUTE FUNCTION public.notify_issued_report_card();
