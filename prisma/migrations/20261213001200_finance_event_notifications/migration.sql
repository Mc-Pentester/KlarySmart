-- Finance events are delivered only to active parent accounts. Student accounts never
-- receive family billing data. Delivery is transactional with invoice/payment writes.
CREATE OR REPLACE FUNCTION public.notify_parent_finance_event(
  p_organization_id uuid,
  p_enrollment_id uuid,
  p_title text,
  p_body text,
  p_event_key text
) RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public."Notification"
    ("id","organizationId","userId","category","title","body","href","dedupeKey")
  SELECT gen_random_uuid(), p_organization_id, recipients."userId",
         'FINANCE', left(p_title,160), left(p_body,500), '/portail/parents',
         left(p_event_key,130) || ':' || recipients."userId"::text
  FROM (
    SELECT DISTINCT ppl."userId"
    FROM public."StudentEnrollment" e
    JOIN public."StudentGuardian" sg
      ON sg."organizationId"=e."organizationId" AND sg."studentId"=e."studentId"
    JOIN public."ParentPortalLink" ppl
      ON ppl."organizationId"=sg."organizationId" AND ppl."guardianId"=sg."guardianId"
     AND ppl."status"='ACTIVE'
    JOIN public."Membership" m
      ON m."organizationId"=ppl."organizationId" AND m."userId"=ppl."userId"
     AND m."status"='ACTIVE'
    WHERE e."organizationId"=p_organization_id AND e."id"=p_enrollment_id
  ) recipients
  WHERE public.notification_preference_enabled(
    p_organization_id, recipients."userId", 'FINANCE'
  )
  ON CONFLICT ("organizationId","userId","dedupeKey")
    WHERE "dedupeKey" IS NOT NULL DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public.notify_student_invoice_created()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW."status" <> 'VOID' THEN
    PERFORM public.notify_parent_finance_event(
      NEW."organizationId", NEW."enrollmentId",
      'Nouvelle facture scolaire',
      'Une nouvelle facture est disponible. Consultez son montant et son échéance dans votre espace parent.',
      'finance:invoice:' || NEW."id"::text
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "StudentInvoice_notify_parents"
AFTER INSERT ON public."StudentInvoice"
FOR EACH ROW EXECUTE FUNCTION public.notify_student_invoice_created();

CREATE OR REPLACE FUNCTION public.notify_school_payment_received()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  invoice_row record;
  paid_amount numeric(14,2);
  notification_title text;
  notification_body text;
BEGIN
  SELECT i."enrollmentId", i."amount",
         COALESCE(SUM(p."amount"),0)::numeric(14,2) AS paid
    INTO invoice_row
  FROM public."StudentInvoice" i
  LEFT JOIN public."SchoolPayment" p
    ON p."organizationId"=i."organizationId" AND p."invoiceId"=i."id"
  WHERE i."organizationId"=NEW."organizationId"
    AND i."id"=NEW."invoiceId" AND i."status"<>'VOID'
  GROUP BY i."enrollmentId", i."amount";

  IF NOT FOUND THEN RETURN NEW; END IF;
  paid_amount := invoice_row.paid;

  IF paid_amount >= invoice_row.amount THEN
    notification_title := 'Facture réglée';
    notification_body := 'Un paiement a été enregistré. La facture est maintenant entièrement réglée.';
  ELSE
    notification_title := 'Paiement partiel enregistré';
    notification_body := 'Un paiement partiel a été enregistré. Un solde reste à régler ; consultez votre espace parent pour les détails.';
  END IF;

  PERFORM public.notify_parent_finance_event(
    NEW."organizationId", invoice_row."enrollmentId",
    notification_title, notification_body,
    'finance:payment:' || NEW."id"::text
  );
  RETURN NEW;
END;
$$;

CREATE TRIGGER "SchoolPayment_notify_parents"
AFTER INSERT ON public."SchoolPayment"
FOR EACH ROW EXECUTE FUNCTION public.notify_school_payment_received();

COMMENT ON FUNCTION public.notify_parent_finance_event(uuid,uuid,text,text,text)
IS 'Creates deduplicated FINANCE notifications for active parent portal links only; respects each parent finance preference.';
