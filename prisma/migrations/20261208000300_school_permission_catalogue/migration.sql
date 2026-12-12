-- Seed a stable, global, read-only permission catalogue. Tenant runtime roles
-- receive SELECT only; permissions are never editable by school administrators.
--
-- The dedicated migrator receives a narrowly scoped, transaction-local INSERT
-- policy for this seed only. The policy is removed before the migration commits,
-- so no application or later migration session retains catalogue write access.
BEGIN;

CREATE POLICY "Permission_catalog_migration_insert"
  ON public."Permission"
  FOR INSERT
  TO klarysmart_migrator
  WITH CHECK (true);

INSERT INTO public."Permission" ("id", "key", "description")
VALUES
  ('61000000-0000-4000-8000-000000000001', 'organization.read', 'Consulter les paramètres de l’établissement.'),
  ('61000000-0000-4000-8000-000000000002', 'organization.update', 'Modifier les paramètres de l’établissement.'),
  ('61000000-0000-4000-8000-000000000003', 'campus.read', 'Consulter les campus.'),
  ('61000000-0000-4000-8000-000000000004', 'campus.create', 'Créer un campus.'),
  ('61000000-0000-4000-8000-000000000005', 'campus.update', 'Modifier un campus.'),
  ('61000000-0000-4000-8000-000000000006', 'student.read', 'Consulter les élèves.'),
  ('61000000-0000-4000-8000-000000000007', 'student.create', 'Créer un élève.'),
  ('61000000-0000-4000-8000-000000000008', 'student.update', 'Modifier un élève.'),
  ('61000000-0000-4000-8000-000000000009', 'student.archive', 'Archiver un élève.'),
  ('61000000-0000-4000-8000-000000000010', 'guardian.read', 'Consulter les parents et responsables.'),
  ('61000000-0000-4000-8000-000000000011', 'guardian.create', 'Créer un parent ou responsable.'),
  ('61000000-0000-4000-8000-000000000012', 'guardian.update', 'Modifier un parent ou responsable.'),
  ('61000000-0000-4000-8000-000000000013', 'staff.read', 'Consulter le personnel.'),
  ('61000000-0000-4000-8000-000000000014', 'staff.create', 'Créer un membre du personnel.'),
  ('61000000-0000-4000-8000-000000000015', 'staff.update', 'Modifier un membre du personnel.'),
  ('61000000-0000-4000-8000-000000000016', 'class.read', 'Consulter les classes.'),
  ('61000000-0000-4000-8000-000000000017', 'class.create', 'Créer une classe.'),
  ('61000000-0000-4000-8000-000000000018', 'class.update', 'Modifier une classe.'),
  ('61000000-0000-4000-8000-000000000019', 'subject.read', 'Consulter les matières.'),
  ('61000000-0000-4000-8000-000000000020', 'subject.create', 'Créer une matière.'),
  ('61000000-0000-4000-8000-000000000021', 'subject.update', 'Modifier une matière.'),
  ('61000000-0000-4000-8000-000000000022', 'enrollment.read', 'Consulter les inscriptions.'),
  ('61000000-0000-4000-8000-000000000023', 'enrollment.create', 'Inscrire un élève.'),
  ('61000000-0000-4000-8000-000000000024', 'enrollment.update', 'Modifier une inscription.'),
  ('61000000-0000-4000-8000-000000000025', 'enrollment.withdraw', 'Retirer une inscription.'),
  ('61000000-0000-4000-8000-000000000026', 'attendance.read', 'Consulter les présences.'),
  ('61000000-0000-4000-8000-000000000027', 'attendance.create', 'Enregistrer les présences.'),
  ('61000000-0000-4000-8000-000000000028', 'attendance.update', 'Corriger les présences.'),
  ('61000000-0000-4000-8000-000000000029', 'attendance.validate', 'Valider les feuilles de présence.'),
  ('61000000-0000-4000-8000-000000000030', 'assessment.read', 'Consulter les évaluations.'),
  ('61000000-0000-4000-8000-000000000031', 'assessment.create', 'Créer une évaluation.'),
  ('61000000-0000-4000-8000-000000000032', 'assessment.update', 'Modifier une évaluation.'),
  ('61000000-0000-4000-8000-000000000033', 'grade.read', 'Consulter les notes.'),
  ('61000000-0000-4000-8000-000000000034', 'grade.create', 'Saisir les notes.'),
  ('61000000-0000-4000-8000-000000000035', 'grade.update', 'Modifier les notes.'),
  ('61000000-0000-4000-8000-000000000036', 'grade.publish', 'Publier les résultats.'),
  ('61000000-0000-4000-8000-000000000037', 'timetable.read', 'Consulter les emplois du temps.'),
  ('61000000-0000-4000-8000-000000000038', 'timetable.create', 'Créer un emploi du temps.'),
  ('61000000-0000-4000-8000-000000000039', 'timetable.update', 'Modifier un emploi du temps.'),
  ('61000000-0000-4000-8000-000000000040', 'academic_year.read', 'Consulter les années scolaires.'),
  ('61000000-0000-4000-8000-000000000041', 'academic_year.create', 'Créer une année scolaire.'),
  ('61000000-0000-4000-8000-000000000042', 'academic_year.update', 'Modifier une année scolaire.'),
  ('61000000-0000-4000-8000-000000000043', 'academic_year.close', 'Clôturer une année scolaire.'),
  ('61000000-0000-4000-8000-000000000044', 'fee.read', 'Consulter les frais scolaires.'),
  ('61000000-0000-4000-8000-000000000045', 'fee.create', 'Créer un frais scolaire.'),
  ('61000000-0000-4000-8000-000000000046', 'fee.update', 'Modifier un frais scolaire.'),
  ('61000000-0000-4000-8000-000000000047', 'payment.read', 'Consulter les paiements.'),
  ('61000000-0000-4000-8000-000000000048', 'payment.create', 'Enregistrer un paiement.'),
  ('61000000-0000-4000-8000-000000000049', 'payment.refund', 'Rembourser un paiement.'),
  ('61000000-0000-4000-8000-000000000050', 'report.academic.read', 'Consulter les rapports académiques.'),
  ('61000000-0000-4000-8000-000000000051', 'report.attendance.read', 'Consulter les rapports de présence.'),
  ('61000000-0000-4000-8000-000000000052', 'report.financial.read', 'Consulter les rapports financiers.'),
  ('61000000-0000-4000-8000-000000000053', 'report.export', 'Exporter les rapports.'),
  ('61000000-0000-4000-8000-000000000054', 'user.read', 'Consulter les comptes de l’établissement.'),
  ('61000000-0000-4000-8000-000000000055', 'user.invite', 'Inviter un utilisateur.'),
  ('61000000-0000-4000-8000-000000000056', 'user.update', 'Modifier un utilisateur.'),
  ('61000000-0000-4000-8000-000000000057', 'user.suspend', 'Suspendre un utilisateur.'),
  ('61000000-0000-4000-8000-000000000058', 'role.read', 'Consulter les rôles.'),
  ('61000000-0000-4000-8000-000000000059', 'role.create', 'Créer un rôle personnalisé.'),
  ('61000000-0000-4000-8000-000000000060', 'role.update', 'Modifier un rôle personnalisé.'),
  ('61000000-0000-4000-8000-000000000061', 'role.assign', 'Affecter un rôle à un membre.'),
  ('61000000-0000-4000-8000-000000000062', 'audit.read', 'Consulter le journal d’audit.'),
  ('61000000-0000-4000-8000-000000000063', 'sync.read', 'Consulter l’état de synchronisation.'),
  ('61000000-0000-4000-8000-000000000064', 'sync.push', 'Envoyer des changements de synchronisation.'),
  ('61000000-0000-4000-8000-000000000065', 'sync.pull', 'Récupérer les changements de synchronisation.')
ON CONFLICT ("key") DO NOTHING;

DROP POLICY "Permission_catalog_migration_insert" ON public."Permission";

-- Preserve the migrator contract after the RLS-protected catalogue seed.
-- This checkpoint localizes any ACL regression to this migration rather than
-- allowing the next CREATE TABLE to fail with an opaque schema error.
DO $schema_acl_contract$
DECLARE
  v_acl aclitem[];
BEGIN
  IF NOT has_schema_privilege(current_user, 'public', 'USAGE')
     OR NOT has_schema_privilege(current_user, 'public', 'CREATE')
     OR NOT has_schema_privilege('klarysmart_auth_definer', 'public', 'CREATE') THEN
    SELECT nspacl INTO v_acl FROM pg_namespace WHERE nspname = 'public';
    RAISE EXCEPTION
      'Migration principal % lost USAGE/CREATE on public after permission catalogue seed; session_user=%, ACL=%',
      current_user, session_user, v_acl;
  END IF;
END
$schema_acl_contract$;

COMMIT;
