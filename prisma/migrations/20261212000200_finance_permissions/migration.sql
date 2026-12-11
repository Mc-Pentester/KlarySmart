-- Permission catalogue writes are restricted to this migration transaction.
BEGIN;

CREATE POLICY "Permission_catalog_migration_insert"
  ON public."Permission"
  FOR INSERT
  TO klarysmart_migrator
  WITH CHECK (true);

-- Extend the stable global catalogue for finance operations.
INSERT INTO public."Permission" ("id","key","description") VALUES
 ('61000000-0000-4000-8000-000000000068','finance.read','Consulter le tableau de bord financier.'),
 ('61000000-0000-4000-8000-000000000069','finance.account.manage','Gérer les comptes de caisse, banque et mobile money.'),
 ('61000000-0000-4000-8000-000000000070','invoice.create','Émettre les factures scolaires.'),
 ('61000000-0000-4000-8000-000000000071','invoice.read','Consulter les factures et soldes.'),
 ('61000000-0000-4000-8000-000000000072','expense.create','Enregistrer les dépenses.'),
 ('61000000-0000-4000-8000-000000000073','expense.read','Consulter les dépenses.')
ON CONFLICT ("key") DO NOTHING;

DROP POLICY "Permission_catalog_migration_insert" ON public."Permission";

COMMIT;
