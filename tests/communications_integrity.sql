DO $communications_integrity$
DECLARE trigger_definition text;
DECLARE preference_definition text;
DECLARE report_card_function text;
BEGIN
  SELECT pg_get_triggerdef(t.oid) INTO trigger_definition
  FROM pg_trigger t
  WHERE t.tgrelid='public."ReportCard"'::regclass
    AND t.tgname='ReportCard_notify_issued' AND NOT t.tgisinternal;
  IF trigger_definition IS NULL OR trigger_definition NOT ILIKE '%INSERT OR UPDATE OF status%' THEN
    RAISE EXCEPTION 'Report-card notifications must cover initial issue and status transitions';
  END IF;

  SELECT pg_get_functiondef('public.notification_preference_enabled(uuid,uuid,text)'::regprocedure)
    INTO preference_definition;
  IF preference_definition NOT ILIKE '%WHEN ''MESSAGE''%' OR
     preference_definition NOT ILIKE '%np."messages"%' THEN
    RAISE EXCEPTION 'Private-message notifications must use their independent preference';
  END IF;

  SELECT pg_get_functiondef('public.notify_issued_report_card()'::regprocedure)
    INTO report_card_function;
  IF report_card_function !~* 'TG_OP[[:space:]]*=[[:space:]]*''UPDATE''' OR
     report_card_function NOT ILIKE '%OLD."status"%' THEN
    RAISE EXCEPTION 'Report-card event handler must ignore unchanged status updates';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_class c WHERE c.oid='public."SchoolMessageThread"'::regclass
      AND c.relrowsecurity AND c.relforcerowsecurity
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_class c WHERE c.oid='public."SchoolMessage"'::regclass
      AND c.relrowsecurity AND c.relforcerowsecurity
  ) THEN
    RAISE EXCEPTION 'Private-message tables must enforce row-level security';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid='public."SchoolMessageThread"'::regclass
      AND tgname='SchoolMessageThread_guard_update' AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'Private-message thread lifecycle guard is missing';
  END IF;

  IF has_table_privilege('klarysmart_runtime','public."SchoolMessageThread"','UPDATE') THEN
    RAISE EXCEPTION 'Runtime role must not have broad UPDATE on message threads';
  END IF;
  IF NOT has_column_privilege('klarysmart_runtime','public."SchoolMessageThread"','status','UPDATE')
     OR NOT has_column_privilege('klarysmart_runtime','public."SchoolMessageThread"','updatedAt','UPDATE')
     OR has_column_privilege('klarysmart_runtime','public."SchoolMessageThread"','parentUserId','UPDATE') THEN
    RAISE EXCEPTION 'Message-thread update privileges are not restricted to lifecycle columns';
  END IF;
END
$communications_integrity$;
