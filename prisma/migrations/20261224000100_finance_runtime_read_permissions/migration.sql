-- Grant the runtime role the minimum read privileges required by the
-- tenant-scoped finance dashboard. Row-level security remains enabled and
-- forced; the existing organization policies continue to isolate tenant data.
BEGIN;

GRANT SELECT
ON TABLE
  public."FinanceAccount",
  public."FinanceLedgerEntry",
  public."SchoolFee"
TO klarysmart_runtime;

COMMIT;
