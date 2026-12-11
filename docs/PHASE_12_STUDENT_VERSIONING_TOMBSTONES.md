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

## Contrat explicite des opérations — correctif complémentaire

Les opérations Push portent désormais un champ obligatoire `operationKind` :
- `CREATE` : `baseVersion = 0`, `sequence = 1`.
- `UPDATE` : `baseVersion >= 1`, `sequence = baseVersion + 1`.
- `DELETE` : mêmes règles que `UPDATE`, avec un payload objet vide.

Le point d'entrée Push rejette les opérations dont le type et la version sont incohérents. Le type est stocké dans `SyncInboxOperation`, puis relu et revérifié par le worker. Le worker ne déduit plus une suppression à partir d'un payload vide et réutilise la clé d'idempotence reçue pour son journal `SyncOperation`.

La migration IndexedDB met à niveau les opérations déjà présentes dans l'outbox locale en conservant leur sémantique historique (création, modification ou suppression).

### Limites qui restent bloquantes avant fusion globale

- Le raccordement des mutations CRUD en ligne au journal transactionnel `SyncOperation/SyncChange` est traité dans la PR #39; sa validation CI reste requise.
- Le Pull est maintenant paginé par séquence transactionnelle et dispose d'un snapshot initial (PR #40); le snapshot est limité à 5 000 élèves par appel.
- Le worker réel est maintenant exercé par un test d'intégration PostgreSQL sous le rôle runtime (PR #40).
- Les mutations de suppression logique utilisent `student.archive`, permission présente dans le catalogue; l’attribution effective aux rôles doit encore être confirmée.
- Aucun déploiement ni migration de production n'est autorisé par cette branche.


## Parcours de lecture des élèves — correction complémentaire

- Les listes d'élèves et leur total excluent désormais les lignes dont `deletedAt` est renseigné.
- La lecture des responsables d'un élève et l'ajout d'un responsable refusent également un élève supprimé logiquement.
- La modification en ligne ne peut plus cibler un élève supprimé.
- Le CRUD en ligne est raccordé au journal transactionnel dans la PR #39.


## Journal transactionnel du CRUD en ligne — lot complémentaire

- Les créations, modifications et suppressions logiques effectuées depuis les routes HTTP écrivent désormais `SyncOperation` et `SyncChange` dans la même transaction que la mutation de l'élève.
- Les modifications et suppressions incrémentent `Student.syncVersion`; la suppression conserve un tombstone minimal sans PII.
- `SyncOperation.deviceId` devient nullable pour représenter une mutation d'origine serveur sans fabriquer un appareil client. Les opérations issues d'un appareil gardent leur clé étrangère.
- La route HTTP `DELETE /api/school/students/:studentId` utilise la permission existante `student.archive`, cohérente avec le catalogue des permissions. Le worker utilise la même permission pour les suppressions synchronisées.
- Le Pull séquencé, le snapshot initial et le test PostgreSQL du worker réel sont traités dans la PR #40.


## Ordre du journal et snapshot initial — lot complémentaire

- Chaque `SyncChange` reçoit un numéro `sequence` strictement croissant par établissement. Un trigger PostgreSQL incrémente un compteur tenant dans la même transaction; le verrou de ligne est conservé jusqu'au commit. L'ordre du curseur ne dépend donc plus d'un horodatage transactionnel susceptible d'être antérieur à un commit concurrent.
- Pull utilise désormais ce numéro monotone. Les anciens curseurs chiffrés v1 (horodatage + UUID) restent acceptés et sont convertis vers leur séquence correspondante.
- Le nouvel endpoint authentifié `POST /api/school/sync/snapshot` verrouille le compteur de l'établissement, lit les élèves actifs et renvoie un curseur de reprise positionné sur le high-water mark. Les écritures journalisées attendent la fin du snapshot.
- Le snapshot initial est actuellement plafonné à 5 000 élèves par réponse; au-delà, l'API renvoie `SYNC_SNAPSHOT_TOO_LARGE` au lieu de fournir un snapshot partiel trompeur. Un mécanisme de snapshot paginé/materialisé reste à prévoir pour les très grands établissements.
- Le test PostgreSQL des tombstones vérifie maintenant la séquence du journal et l'accès tenant au verrou du high-water mark.

- Un test d'intégration distinct appelle maintenant `processSyncInboxBatch` contre un vrai PostgreSQL sous le rôle `klarysmart_runtime`: création, modification, suppression, attribution des permissions, RLS, séquences 1→2→3 et rollback lorsque l'insertion du journal échoue.

## Exécution automatique du worker — lot complémentaire

- `npm run sync:worker` exécute un passage du worker pour chaque établissement actif, avec un lot configurable de 1 à 25 opérations par établissement.
- Deux connexions distinctes sont obligatoires : `SYNC_WORKER_ENUM_DATABASE_URL` utilise le compte `klarysmart_sync_scheduler`, qui ne peut appeler que `list_active_sync_organizations()`; `DATABASE_URL` utilise le compte runtime à privilèges limités pour le traitement tenant par tenant.
- Le compte d'énumération ne dispose pas de `BYPASSRLS` et n'a aucun droit direct sur les tables métier. La fonction de sécurité ne retourne que les identifiants des établissements actifs.
- Le script est conçu pour être appelé par un ordonnanceur du serveur (Task Scheduler Windows ou cron/systemd Linux), par exemple toutes les minutes. Les mots de passe des deux connexions doivent être fournis par le gestionnaire de secrets du déploiement; les valeurs CI sont uniquement des secrets de test.

Exemples d'appel périodique après configuration des variables secrètes :

- Windows Task Scheduler : exécuter `npm run sync:worker` depuis le dossier d'installation, avec déclenchement toutes les minutes et les deux URL DB définies dans l'environnement du service.
- Linux cron : `* * * * * cd /opt/klarysmart && npm run sync:worker`.

Le dépôt fournit l'entrée de commande et le compte d'énumération restreint; il ne crée pas lui-même la tâche système sur le serveur de production.
