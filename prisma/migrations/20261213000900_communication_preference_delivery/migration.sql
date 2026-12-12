-- Read only the requested preference bit for a recipient. SECURITY DEFINER is required
-- because NotificationPreference RLS intentionally hides every other user's row.
CREATE OR REPLACE FUNCTION public.notification_preference_enabled(
  p_organization_id uuid, p_user_id uuid, p_category text
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT CASE p_category
    WHEN 'ANNOUNCEMENT' THEN COALESCE((SELECT np."announcements" FROM public."NotificationPreference" np WHERE np."organizationId"=p_organization_id AND np."userId"=p_user_id),true)
    WHEN 'ATTENDANCE' THEN COALESCE((SELECT np."attendance" FROM public."NotificationPreference" np WHERE np."organizationId"=p_organization_id AND np."userId"=p_user_id),true)
    WHEN 'GRADE' THEN COALESCE((SELECT np."grades" FROM public."NotificationPreference" np WHERE np."organizationId"=p_organization_id AND np."userId"=p_user_id),true)
    WHEN 'FINANCE' THEN COALESCE((SELECT np."finance" FROM public."NotificationPreference" np WHERE np."organizationId"=p_organization_id AND np."userId"=p_user_id),true)
    ELSE COALESCE((SELECT np."system" FROM public."NotificationPreference" np WHERE np."organizationId"=p_organization_id AND np."userId"=p_user_id),true)
  END;
$$;
GRANT SELECT ON public."NotificationPreference" TO klarysmart_auth_definer;
ALTER FUNCTION public.notification_preference_enabled(uuid,uuid,text) OWNER TO klarysmart_auth_definer;

-- Apply the function ACL as its new owner; the migrator is SET-only.
SET ROLE klarysmart_auth_definer;
REVOKE ALL ON FUNCTION public.notification_preference_enabled(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.notification_preference_enabled(uuid,uuid,text) TO klarysmart_runtime;
RESET ROLE;

-- Phase 8 functional hardening: honor notification preferences for event-generated notifications.
CREATE OR REPLACE FUNCTION public.notify_student_portal_event(
  p_organization_id uuid, p_student_id uuid, p_category varchar,
  p_title varchar, p_body varchar, p_event_key varchar,
  p_href varchar DEFAULT '/portail'
) RETURNS void LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO public."Notification" ("id","organizationId","userId","category","title","body","href","dedupeKey")
  SELECT gen_random_uuid(),p_organization_id,recipients."userId",p_category,p_title,p_body,recipients."href",
    left(p_event_key,130)||':'||recipients."userId"::text
  FROM (
    SELECT DISTINCT ON (targets."userId") targets."userId",targets."href"
    FROM (
      SELECT ppl."userId",'/portail/parents'::text AS "href",1 AS priority
      FROM public."ParentPortalLink" ppl JOIN public."StudentGuardian" sg
        ON sg."organizationId"=ppl."organizationId" AND sg."guardianId"=ppl."guardianId"
      WHERE ppl."organizationId"=p_organization_id AND sg."studentId"=p_student_id AND ppl."status"='ACTIVE'
      UNION ALL
      SELECT spl."userId",'/portail/eleves'::text AS "href",2 AS priority
      FROM public."StudentPortalLink" spl
      WHERE spl."organizationId"=p_organization_id AND spl."studentId"=p_student_id AND spl."status"='ACTIVE'
    ) targets ORDER BY targets."userId",targets.priority
  ) recipients
  JOIN public."Membership" m ON m."organizationId"=p_organization_id AND m."userId"=recipients."userId" AND m."status"='ACTIVE'
  WHERE public.notification_preference_enabled(p_organization_id,recipients."userId",p_category)
  ON CONFLICT ("organizationId","userId","dedupeKey") WHERE "dedupeKey" IS NOT NULL DO NOTHING;
END;
$$;
