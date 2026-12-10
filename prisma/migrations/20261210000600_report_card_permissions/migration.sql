-- Complete the academic report permission catalogue.
-- Direction receives these through DIRECTION_PERMISSIONS; without catalogue rows,
-- the all-of permission guard correctly denies every issuance attempt.
INSERT INTO public."Permission" ("id", "key", "description")
VALUES
  ('61000000-0000-4000-8000-000000000066', 'report.academic.create', 'Préparer et émettre les bulletins scolaires.'),
  ('61000000-0000-4000-8000-000000000067', 'report.academic.publish', 'Valider et publier les bulletins scolaires.')
ON CONFLICT ("key") DO NOTHING;
