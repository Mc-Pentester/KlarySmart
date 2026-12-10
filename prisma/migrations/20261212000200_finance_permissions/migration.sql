-- Extend the stable global catalogue for finance operations.
INSERT INTO public."Permission" ("id","key","description") VALUES
 ('61000000-0000-4000-8000-000000000068','finance.read','Consulter le tableau de bord financier.'),
 ('61000000-0000-4000-8000-000000000069','finance.account.manage','Gérer les comptes de caisse, banque et mobile money.'),
 ('61000000-0000-4000-8000-000000000070','fee.create','Créer les frais scolaires.'),
 ('61000000-0000-4000-8000-000000000071','invoice.create','Émettre les factures scolaires.'),
 ('61000000-0000-4000-8000-000000000072','invoice.read','Consulter les factures et soldes.'),
 ('61000000-0000-4000-8000-000000000073','expense.create','Enregistrer les dépenses.'),
 ('61000000-0000-4000-8000-000000000074','expense.read','Consulter les dépenses.')
ON CONFLICT ("key") DO NOTHING;
