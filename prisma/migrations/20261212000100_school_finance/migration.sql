-- Phase 6: tenant-isolated school finance foundation.
CREATE TYPE public."FinanceAccountType" AS ENUM ('CASH','BANK','MOBILE_MONEY');
CREATE TYPE public."StudentInvoiceStatus" AS ENUM ('OPEN','PARTIALLY_PAID','PAID','VOID');
CREATE TABLE public."FinanceAccount" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "organizationId" uuid NOT NULL REFERENCES public."Organization"("id") ON DELETE CASCADE,
 "name" varchar(100) NOT NULL,
 "type" public."FinanceAccountType" NOT NULL,
 "currency" varchar(3) NOT NULL,
 "openingBalance" numeric(14,2) NOT NULL DEFAULT 0,
 "active" boolean NOT NULL DEFAULT true,
 "createdAt" timestamptz NOT NULL DEFAULT now(),
 "updatedAt" timestamptz NOT NULL DEFAULT now(),
 UNIQUE("organizationId","id"),
 CHECK(length(trim("name"))>0 AND "currency" ~ '^[A-Z]{3}$'),
 CHECK("openingBalance">=0)
);
CREATE UNIQUE INDEX "FinanceAccount_name_key" ON public."FinanceAccount"("organizationId",lower("name"));
CREATE TABLE public."SchoolFee" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "organizationId" uuid NOT NULL,
 "academicYearId" uuid,
 "name" varchar(120) NOT NULL,
 "description" varchar(500),
 "amount" numeric(14,2) NOT NULL,
 "currency" varchar(3) NOT NULL,
 "dueDate" date,
 "active" boolean NOT NULL DEFAULT true,
 "createdByUserId" uuid NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT now(),
 "updatedAt" timestamptz NOT NULL DEFAULT now(),
 UNIQUE("organizationId","id"),
 FOREIGN KEY("organizationId") REFERENCES public."Organization"("id") ON DELETE CASCADE,
 FOREIGN KEY("organizationId","academicYearId") REFERENCES public."AcademicYear"("organizationId","id") ON DELETE RESTRICT,
 CHECK(length(trim("name"))>0 AND "amount">0 AND "currency" ~ '^[A-Z]{3}$')
);
CREATE INDEX "SchoolFee_year_active_idx" ON public."SchoolFee"("organizationId","academicYearId","active");
CREATE TABLE public."StudentInvoice" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "organizationId" uuid NOT NULL,
 "enrollmentId" uuid NOT NULL,
 "feeId" uuid NOT NULL,
 "invoiceNumber" varchar(40) NOT NULL,
 "amount" numeric(14,2) NOT NULL,
 "currency" varchar(3) NOT NULL,
 "dueDate" date,
 "status" public."StudentInvoiceStatus" NOT NULL DEFAULT 'OPEN',
 "createdByUserId" uuid NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT now(),
 "updatedAt" timestamptz NOT NULL DEFAULT now(),
 UNIQUE("organizationId","id"),
 UNIQUE("organizationId","invoiceNumber"),
 UNIQUE("organizationId","enrollmentId","feeId"),
 FOREIGN KEY("organizationId","enrollmentId") REFERENCES public."StudentEnrollment"("organizationId","id") ON DELETE RESTRICT,
 FOREIGN KEY("organizationId","feeId") REFERENCES public."SchoolFee"("organizationId","id") ON DELETE RESTRICT,
 CHECK("amount">0 AND "currency" ~ '^[A-Z]{3}$')
);
CREATE INDEX "StudentInvoice_due_status_idx" ON public."StudentInvoice"("organizationId","status","dueDate");
CREATE TABLE public."SchoolPayment" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "organizationId" uuid NOT NULL,
 "invoiceId" uuid NOT NULL,
 "accountId" uuid NOT NULL,
 "receiptNumber" varchar(40) NOT NULL,
 "amount" numeric(14,2) NOT NULL,
 "currency" varchar(3) NOT NULL,
 "method" varchar(24) NOT NULL,
 "reference" varchar(120),
 "receivedAt" timestamptz NOT NULL DEFAULT now(),
 "receivedByUserId" uuid NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT now(),
 UNIQUE("organizationId","id"),
 UNIQUE("organizationId","receiptNumber"),
 FOREIGN KEY("organizationId","invoiceId") REFERENCES public."StudentInvoice"("organizationId","id") ON DELETE RESTRICT,
 FOREIGN KEY("organizationId","accountId") REFERENCES public."FinanceAccount"("organizationId","id") ON DELETE RESTRICT,
 CHECK("amount">0 AND "currency" ~ '^[A-Z]{3}$'),
 CHECK("method" IN ('CASH','BANK_TRANSFER','CARD','MOBILE_MONEY','OTHER'))
);
CREATE INDEX "SchoolPayment_invoice_idx" ON public."SchoolPayment"("organizationId","invoiceId","receivedAt");
CREATE TABLE public."SchoolExpense" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "organizationId" uuid NOT NULL,
 "accountId" uuid NOT NULL,
 "category" varchar(80) NOT NULL,
 "description" varchar(500) NOT NULL,
 "amount" numeric(14,2) NOT NULL,
 "currency" varchar(3) NOT NULL,
 "reference" varchar(120),
 "spentAt" timestamptz NOT NULL DEFAULT now(),
 "createdByUserId" uuid NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT now(),
 UNIQUE("organizationId","id"),
 FOREIGN KEY("organizationId","accountId") REFERENCES public."FinanceAccount"("organizationId","id") ON DELETE RESTRICT,
 CHECK(length(trim("category"))>0 AND length(trim("description"))>0 AND "amount">0 AND "currency" ~ '^[A-Z]{3}$')
);
CREATE INDEX "SchoolExpense_date_idx" ON public."SchoolExpense"("organizationId","spentAt" DESC);
CREATE TABLE public."FinanceLedgerEntry" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "organizationId" uuid NOT NULL,
 "accountId" uuid NOT NULL,
 "entryType" varchar(16) NOT NULL,
 "sourceType" varchar(20) NOT NULL,
 "sourceId" uuid NOT NULL,
 "amount" numeric(14,2) NOT NULL,
 "currency" varchar(3) NOT NULL,
 "memo" varchar(240),
 "createdAt" timestamptz NOT NULL DEFAULT now(),
 UNIQUE("organizationId","id"),
 UNIQUE("organizationId","sourceType","sourceId"),
 FOREIGN KEY("organizationId","accountId") REFERENCES public."FinanceAccount"("organizationId","id") ON DELETE RESTRICT,
 CHECK("entryType" IN ('CREDIT','DEBIT') AND "sourceType" IN ('PAYMENT','EXPENSE') AND "amount">0 AND "currency" ~ '^[A-Z]{3}$')
);
CREATE INDEX "FinanceLedger_account_date_idx" ON public."FinanceLedgerEntry"("organizationId","accountId","createdAt");
DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['FinanceAccount','SchoolFee','StudentInvoice','SchoolPayment','SchoolExpense','FinanceLedgerEntry'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',tbl);
  EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',tbl);
  EXECUTE format('CREATE POLICY %I ON public.%I USING ("organizationId"=app_current_organization_id()) WITH CHECK ("organizationId"=app_current_organization_id())',tbl||'_tenant_isolation',tbl);
 END LOOP;
END $$;
