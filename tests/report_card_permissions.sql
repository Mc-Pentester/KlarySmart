DO $report_card_permissions$
BEGIN
  IF (
    SELECT COUNT(*) FROM public."Permission"
    WHERE "key" = ANY(ARRAY['report.academic.create', 'report.academic.publish']::text[])
  ) <> 2 THEN
    RAISE EXCEPTION 'Report-card issuance permissions are missing from the official catalogue';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'ReportCard' AND c.relrowsecurity AND c.relforcerowsecurity
  ) THEN
    RAISE EXCEPTION 'ReportCard must enforce tenant row-level security';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public."ReportCard"'::regclass
      AND tgname = 'ReportCard_snapshot_immutable'
      AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'ReportCard snapshot immutability trigger is missing';
  END IF;
END
$report_card_permissions$;
