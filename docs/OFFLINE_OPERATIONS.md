# Fonctionnement hors ligne — état et exploitation

## Périmètre réellement intégré

Cette version fournit une première tranche hors ligne utilisable pour le registre des élèves :

- copie locale chiffrée AES-GCM-256 des élèves, isolée par établissement et adhésion ;
- lecture, recherche et pagination depuis cette copie lorsque le réseau est absent ;
- création, modification et archivage mis en file localement ;
- outbox persistante, idempotente et ordonnée par élève ;
- reprise Push/Pull après retour du réseau ;
- worker serveur qui valide les droits et les versions avant d'appliquer une opération ;
- suppression locale confirmée par un tombstone Pull après application serveur.

Le snapshot initial est limité à 5 000 élèves. L'appareil doit d'abord être connecté, authentifié et avoir terminé son snapshot. Un appareil neuf ne peut pas initialiser ses données en mode avion.

Le navigateur mémorise uniquement les identifiants UUID de l'établissement et de l'adhésion pour retrouver la base IndexedDB chiffrée après un redémarrage hors ligne. La clé AES reste non exportable dans IndexedDB. Une déconnexion déclenchée par l'application hors ligne efface ce pointeur de session locale ; les données chiffrées ne sont pas supprimées.

## Modules qui restent en ligne

Cette livraison ne déclare PAS hors ligne les responsables/tuteurs, affectations aux classes, présences élèves ou personnel, notes/évaluations, finances/paiements, paie, emplois du temps, communications, permissions ni administration. Ces domaines nécessitent chacun des adaptateurs de mutation, des contrôles de version et une stratégie de conflit métier. Les paiements restent append-only et ne doivent jamais être rejoués par une règle générique de type « dernière écriture gagnante ».

Les listes de campus et les autres référentiels ne sont pas encore répliqués. Pour cette raison, une création hors ligne d'élève peut laisser le campus vide ; ne sélectionnez pas un campus non disponible hors ligne.

## Configuration serveur obligatoire

Le worker doit s'exécuter sur le serveur PostgreSQL local de l'établissement, avec deux identifiants distincts :

- `DATABASE_URL` : rôle runtime applicatif à privilèges minimaux ;
- `SYNC_WORKER_ENUM_DATABASE_URL` : rôle `klarysmart_sync_scheduler`, limité à l'exécution de `public.list_active_sync_organizations()`.

Définir également `SYNC_CURSOR_SECRET` avec au moins 32 octets aléatoires. Le même secret doit être conservé stable entre les redémarrages ; le changer invalide les curseurs existants.

Provisionner une seule fois la fonction et le rôle d'énumération avec le script SQL fourni par l'administrateur PostgreSQL :

```powershell
psql -h localhost -U postgres -d klarysmart -W -X -v ON_ERROR_STOP=1 -f .\scripts\postgres\provision-sync-scheduler.sql
```

Attribuer ensuite un mot de passe fort au rôle d'énumération, puis configurer `SYNC_WORKER_ENUM_DATABASE_URL` avec ce rôle. Le script SQL ne programme pas lui-même un ordonnanceur : il crée uniquement le compte et la fonction sécurisée d'énumération.

## Démarrer le worker sous Windows

Depuis la racine du dépôt, avec le fichier `.env` correctement renseigné :

```powershell
npm run sync:worker
```

Cette commande exécute un seul cycle. Pour le traitement automatique continu :

```powershell
npm run sync:worker:watch
```

L'intervalle par défaut est de 5 secondes. Il peut être réglé avec `SYNC_WORKER_POLL_INTERVAL_MS` (1 000 à 300 000 ms).

Pour installer le démarrage automatique à chaque ouverture de session Windows :

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\windows\install-sync-worker-task.ps1
```

Vérifier ensuite la tâche `KlarySmartSyncWorker` dans le Planificateur de tâches. Pour la retirer :

```powershell
.\scripts\windows\install-sync-worker-task.ps1 -Uninstall
```

Le worker s'exécute sous le compte Windows courant et lit le fichier `.env` du dépôt. Protégez ce fichier et limitez l'accès au compte qui héberge KlarySmart.

## Démarrer sous Linux avec systemd

Adapter le chemin du dépôt, le compte système et le fichier d'environnement dans `deploy/systemd/klarysmart-sync-worker.service`, puis installer le fichier dans `/etc/systemd/system/`. Conserver les secrets dans `/etc/klarysmart/worker.env`, accessible uniquement au compte du service.

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now klarysmart-sync-worker
sudo systemctl status klarysmart-sync-worker
```

## Vérification fonctionnelle

1. Connecter l'appareil à l'établissement et ouvrir le registre élèves.
2. Attendre la fin du snapshot initial et vérifier l'état de synchronisation.
3. Couper le réseau, recharger le registre et vérifier que les élèves restent consultables.
4. Créer, modifier puis archiver un élève de test ; les opérations doivent rester dans l'outbox locale.
5. Rétablir le réseau ; vérifier que Push accepte les opérations, que le worker les applique et que Pull confirme les versions/tombstones.
6. Vérifier dans le journal serveur les événements `sync_worker_batch_completed`, `sync.operation.applied` et, en cas de rejet, `sync.operation.rejected`.

Ne validez pas le mode hors ligne de production avant un test sur le navigateur et l'appareil réels de l'établissement. Le service worker ne met jamais en cache les pages authentifiées ni les réponses API privées.
