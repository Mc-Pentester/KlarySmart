-- Phase 8: create in-app notifications from committed school events.
-- The trigger functions execute in the same transaction as the source event.
CREATE OR REPLACE FUNCTION public.notify_student_portal_event(
  p_organization_id uuid, p_student_id uuid, p_category varchar,
  p_title varchar, p_body varchar, p_event_key varchar,
  p_href varchar DEFAULT '/portail'
) RETURNS void LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO public."Notification"
    ("id","organizationId","userId","category","title","body","href","dedupeKey")
  SELECT gen_random_uuid(), p_organization_id, recipients."userId",
         p_category, p_title, p_body, p_href,
         left(p_event_key, 130) || ':' || recipients."userId"::text
  FROM (
    SELECT spl."userId" FROM public."StudentPortalLink" spl
    WHERE spl."organizationId"=p_organization_id AND spl."studentId"=p_student_id AND spl."status"='ACTIVE'
    UNION
    SELECT ppl."userId" FROM public."ParentPortalLink" ppl
    JOIN public."StudentGuardian" sg ON sg."organizationId"=ppl."organizationId" AND sg."guardianId"=ppl."guardianId"
    WHERE ppl."organizationId"=p_organization_id AND sg."studentId"=p_student_id AND ppl."status"='ACTIVE'
  ) recipients
  JOIN public."Membership" m ON m."organizationId"=p_organization_id
    AND m."userId"=recipients."userId" AND m."status"='ACTIVE'
  ON CONFLICT ("organizationId","userId","dedupeKey") WHERE "dedupeKey" IS NOT NULL DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public.notify_absence_event()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE student_id uuid;
BEGIN
  IF NEW."status" <> 'ABSENT' OR
     (TG_OP='UPDATE' AND OLD."status" IS NOT DISTINCT FROM NEW."status") THEN RETURN NEW; END IF;
  SELECT e."studentId" INTO student_id FROM public."StudentEnrollment" e
  WHERE e."organizationId"=NEW."organizationId" AND e."id"=NEW."enrollmentId";
  IF student_id IS NOT NULL THEN
    PERFORM public.notify_student_portal_event(
      NEW."organizationId",student_id,'ATTENDANCE','Absence enregistrée',
      'Une absence a été enregistrée dans votre espace scolaire. Connectez-vous pour consulter les informations.',
      'attendance:'||NEW."id"::text||':'||extract(epoch FROM NEW."updatedAt")::bigint::text,
      '/portail/parents');
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "AttendanceRecord_notify_absence"
AFTER INSERT OR UPDATE OF "status" ON public."AttendanceRecord"
FOR EACH ROW EXECUTE FUNCTION public.notify_absence_event();

CREATE OR REPLACE FUNCTION public.notify_published_assessment()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE item record;
BEGIN
  IF NEW."status"<>'PUBLISHED' OR
     (TG_OP='UPDATE' AND OLD."status" IS NOT DISTINCT FROM NEW."status") THEN RETURN NEW; END IF;
  FOR item IN
    SELECT DISTINCT e."studentId",g."enrollmentId"
    FROM public."Grade" g
    JOIN public."StudentEnrollment" e ON e."organizationId"=g."organizationId" AND e."id"=g."enrollmentId"
    WHERE g."organizationId"=NEW."organizationId" AND g."assessmentId"=NEW."id" AND e."status"='ACTIVE'
  LOOP
    PERFORM public.notify_student_portal_event(
      NEW."organizationId",item."studentId",'GRADE','Résultats disponibles',
      'De nouveaux résultats sont publiés dans votre espace scolaire sécurisé.',
      'assessment:'||NEW."id"::text||':enrollment:'||item."enrollmentId"::text,
      '/portail/eleves');
  END LOOP;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Assessment_notify_published"
AFTER UPDATE OF "status" ON public."Assessment"
FOR EACH ROW EXECUTE FUNCTION public.notify_published_assessment();

CREATE OR REPLACE FUNCTION public.notify_issued_report_card()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE student_id uuid;
BEGIN
  IF NEW."status"<>'ISSUED' THEN RETURN NEW; END IF;
  SELECT e."studentId" INTO student_id FROM public."StudentEnrollment" e
  WHERE e."organizationId"=NEW."organizationId" AND e."id"=NEW."enrollmentId";
  IF student_id IS NOT NULL THEN
    PERFORM public.notify_student_portal_event(
      NEW."organizationId",student_id,'GRADE','Bulletin disponible',
      'Un bulletin scolaire a été émis. Connectez-vous à votre espace sécurisé pour le consulter.',
      'report-card:'||NEW."id"::text,'/portail/parents');
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "ReportCard_notify_issued"
AFTER INSERT ON public."ReportCard"
FOR EACH ROW EXECUTE FUNCTION public.notify_issued_report_card();
