# Phase 12 — versionnement et tombstones des élèves

Cette branche introduit uniquement le stockage additif requis pour la prochaine tranche du moteur de synchronisation. Elle ne doit pas être fusionnée seule.

## Contrat de données

- `Student.syncVersion` commence à 1 pour les élèves existants et doit augmenter de façon monotone à chaque mutation métier synchronisable.
- Une mutation distante doit utiliser un compare-and-swap : `WHERE organizationId = ? AND id = ? AND syncVersion = baseVersion`. Zéro ligne modifiée signifie un conflit; aucune stratégie « dernier timestamp gagnant ».
- `Student.deletedAt` est un marqueur de suppression logique. La ligne métier ne doit pas être supprimée physiquement par le flux de synchronisation.
- Une suppression doit incrémenter `syncVersion`, définir `deletedAt` et écrire un événement `SyncChange` de type tombstone dans la même transaction.
- Un tombstone ne doit contenir que l'identifiant opaque de l'élève, sa version, son type et sa date de suppression; aucun nom, numéro d'admission, parent ou autre donnée personnelle.
- Les snapshots et Pull doivent exclure les lignes avec `deletedAt IS NOT NULL`, tandis que Pull doit continuer à livrer leurs tombstones.
- La réactivation d'un élève supprimé ne peut pas réutiliser silencieusement son ancienne identité/version; elle devra suivre un parcours métier explicite.

## État d'implémentation

- Migration additive et modèle Prisma raccordés.
- Le worker Push traite la création, la modification et la suppression logique des élèves.
- Les modifications et suppressions utilisent un compare-and-swap tenant-scoped sur `syncVersion`; une version périmée est rejetée sans événement métier.
- Chaque mutation réussie écrit `SyncOperation` et `SyncChange` dans la même transaction que la mutation de l'élève.
- La suppression conserve la ligne, incrémente la version et publie un tombstone minimal sans données personnelles.
- Des tests unitaires couvrent la modification versionnée, le rejet CAS et le tombstone.

## Reste à valider avant fusion

- Vérifier que les permissions persistées `student.update` et `student.delete` sont présentes dans le catalogue et attribuées aux rôles appropriés.
- Ajouter/valider les tests PostgreSQL d'intégration pour la transaction, les contraintes RLS et l'isolation inter-tenant.
- Vérifier explicitement que Pull expose les tombstones sans PII et que tout parcours de snapshot exclut les élèves supprimés.
- Faire la revue fonctionnelle complète et attendre une CI verte sur le commit final.

Aucun déploiement ni migration de production n'est autorisé par cette PR.

## Validation PostgreSQL et livraison Pull

- Le test HTTP Pull couvre explicitement un événement `metadata.tombstone` : l'identifiant, la version et la date de suppression sont conservés dans la réponse, sans nom ni numéro d'admission.
- `tests/student_sync_tombstones_integration.sql` exerce PostgreSQL après migrations : rollback atomique de la mutation + journaux, suppression logique commitée, exclusion des snapshots actifs, forme PII-free du tombstone et visibilité RLS limitée au tenant.
- Le workflow CI exécute ce test avec le rôle runtime `klarysmart_runtime` après les migrations et les grants de moindre privilège.
- La livraison Pull reste limitée aux `SyncChange` de type `student` associés à une opération Push terminée; les changements en attente ou échoués ne sont pas livrés.
