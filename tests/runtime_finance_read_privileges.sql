-- Verify the actual tenant runtime can execute finance/report reads,
-- without receiving any finance write privilege or bypassing tenant RLS.
BEGIN;

SET LOCAL ROLE klarysmart_runtime;
SELECT set_config('app.current_organization_id', '99000000-0000-4000-8000-000000000001', true);

DO $finance_runtime_privileges$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'FinanceAccount',
    'SchoolFee',
    'StudentInvoice',
    'SchoolPayment',
    'SchoolExpense',
    'FinanceLedgerEntry'
  ] LOOP
    IF NOT has_table_privilege(current_user, format('public.%I', tbl), 'SELECT') THEN
      RAISE EXCEPTION 'Runtime role is missing SELECT on public.%', tbl;
    END IF;

    IF has_table_privilege(current_user, format('public.%I', tbl), 'INSERT')
       OR has_table_privilege(current_user, format('public.%I', tbl), 'UPDATE')
       OR has_table_privilege(current_user, format('public.%I', tbl), 'DELETE') THEN
      RAISE EXCEPTION 'Runtime role has an unexpected write privilege on public.%', tbl;
    END IF;
  END LOOP;
END
$finance_runtime_privileges$;

-- Execute the read shapes used by the finance dashboard and school reports
-- under the same role and tenant context as application requests.
SELECT a."id", a."name", a."currency", a."openingBalance"
FROM public."FinanceAccount" a
WHERE a."organizationId" = current_setting('app.current_organization_id')::uuid;

SELECT f."id", f."name", f."amount", f."currency"
FROM public."SchoolFee" f
WHERE f."organizationId" = current_setting('app.current_organization_id')::uuid;

SELECT i."id", i."currency", i."amount", i."status"
FROM public."StudentInvoice" i
WHERE i."organizationId" = current_setting('app.current_organization_id')::uuid;

SELECT p."currency", COUNT(*)::int, SUM(p."amount")
FROM public."SchoolPayment" p
JOIN public."StudentInvoice" i
  ON i."organizationId" = p."organizationId" AND i."id" = p."invoiceId"
WHERE p."organizationId" = current_setting('app.current_organization_id')::uuid
GROUP BY p."currency";

SELECT x."currency", x."category", COUNT(*)::int, SUM(x."amount")
FROM public."SchoolExpense" x
WHERE x."organizationId" = current_setting('app.current_organization_id')::uuid
GROUP BY x."currency", x."category";

SELECT l."accountId", COUNT(*)::int, SUM(l."amount")
FROM public."FinanceLedgerEntry" l
WHERE l."organizationId" = current_setting('app.current_organization_id')::uuid
GROUP BY l."accountId";

ROLLBACK;
