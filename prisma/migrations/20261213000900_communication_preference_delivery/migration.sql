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
  LEFT JOIN public."NotificationPreference" pref ON pref."organizationId"=m."organizationId" AND pref."userId"=m."userId"
  WHERE CASE p_category
    WHEN 'ATTENDANCE' THEN COALESCE(pref."attendance",true)
    WHEN 'GRADE' THEN COALESCE(pref."grades",true)
    WHEN 'FINANCE' THEN COALESCE(pref."finance",true)
    WHEN 'ANNOUNCEMENT' THEN COALESCE(pref."announcements",true)
    ELSE COALESCE(pref."system",true)
  END
  ON CONFLICT ("organizationId","userId","dedupeKey") WHERE "dedupeKey" IS NOT NULL DO NOTHING;
END;
$$;
