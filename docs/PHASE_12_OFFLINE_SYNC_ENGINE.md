# Phase 12 — Moteur de file hors ligne et reprise

## Objectif de cette livraison

Construire la première brique exécutable du moteur de synchronisation côté client, sans autoriser de mutation métier générique côté serveur.

## File locale persistante

- IndexedDB conserve les opérations en attente entre les rechargements et redémarrages du navigateur.
- Chaque opération possède une clé d'idempotence, un agrégat, une séquence et une version de base.
- La taille du payload est plafonnée à 64 Kio; le lot d'envoi est plafonné à 50 opérations.
- Une opération acceptée est supprimée de la file.
- Une erreur transitoire déclenche une reprise exponentielle plafonnée à cinq minutes.
- Un conflit métier bloque l'opération et empêche son rejeu automatique.
- Une seule première opération en attente par agrégat peut être envoyée à la fois; cela préserve l'ordre causal.
- Un bail protège contre le rejeu simultané et permet la reprise après expiration du bail.

## Limites de sécurité et de périmètre

- Le module de file est une primitive client; seuls les écrans couverts par un adaptateur de domaine validé peuvent y placer des données.
- L'API serveur de push est activée; le tenant et l'identité utilisateur sont dérivés de la session, puis l'appareil est vérifié dans l'adhésion courante. L'API Pull authentifiée avec curseur chiffré et journal des changements d'élèves est livrée; le snapshot complet et les tombstones restent à développer.
- Les opérations concernant les paiements, notes, présences et permissions nécessitent des adaptateurs dédiés, une validation de version et une piste d'audit. Aucun « dernier timestamp gagnant ».
- Les payloads peuvent être chiffrés avant stockage avec AES-GCM-256, un IV aléatoire de 96 bits et une authentification du contexte (clé d'idempotence, agrégat, séquence et version de base). La clé est non exportable et conservée dans un magasin IndexedDB distinct; sa destruction rend les payloads existants irrécupérables.
- Le chiffrement local réduit l'exposition des données au repos, mais ne protège pas contre un navigateur compromis, un XSS ou un script exécuté dans la même origine. Il ne remplace ni le contrôle d'accès serveur ni la gestion sécurisée des sessions.
- Aucun changement de production, aucune activation cloud et aucune migration de production.

## Étapes restantes de la phase 12

1. **Livré dans cette suite :** chiffrement AES-GCM-256 des payloads, clé d'appareil non exportable, liaison cryptographique du contexte et destruction explicite de la clé.
2. **Livré :** API Push authentifiée et idempotente, outbox chiffrée et worker serveur pour les opérations CREATE, UPDATE et DELETE des élèves, avec contrôle des versions, des permissions et des règles métier.
3. **Livré dans cette suite :** journal des changements d'élèves et API Pull avec pagination déterministe et curseurs chiffrés liés au tenant/appareil.
4. Résolution humaine et auditée des conflits par domaine.
5. Tests PostgreSQL concurrents et tests navigateur réels (mode avion, redémarrage, reprise).
6. Intégration UI progressive derrière un indicateur de fonctionnalité désactivé par défaut.

## Contrôles automatisés du chiffrement

- Le test vérifie qu'un payload clair n'apparaît pas dans l'enveloppe chiffrée ni dans la file persistée.
- La file transmet au transport le payload déchiffré uniquement après validation AES-GCM; le stockage ne reçoit que l'enveloppe.
- Le contexte d'opération est authentifié : changer l'agrégat, la séquence ou la version invalide le déchiffrement.
- Toute altération du ciphertext est rejetée par AES-GCM.
- Les payloads non-objets, non sérialisables ou supérieurs à 64 Kio sont refusés.
- La destruction de la clé rend les anciennes données chiffrées irrécupérables.


## API Push authentifiée — première tranche

Route : `POST /api/school/sync/push`.

- Authentification par le cookie de session existant; le middleware recharge et valide l'utilisateur, l'établissement et l'adhésion active depuis la base.
- Permission persistée `sync.push` vérifiée dans la transaction tenant.
- L'identifiant d'appareil reçu est seulement un sélecteur : le serveur vérifie qu'il appartient à l'adhésion authentifiée et qu'il n'est pas révoqué.
- Requête same-origin, JSON strict, lot de 1 à 25 opérations, corps limité à 256 Kio, payload individuel limité à 64 Kio et 250 nouvelles opérations maximum par appareil sur 5 minutes. Les répétitions idempotentes ne consomment pas ce quota.
- Chaque opération exige une clé d'idempotence UUID, un type d'agrégat, un UUID d'agrégat, une séquence positive, une version de base non négative et un payload objet.
- SHA-256 du JSON canonique; les propriétés d'objet sont triées afin qu'un changement d'ordre des clés ne crée pas un faux conflit. La clé d'idempotence est unique par établissement et appareil, tandis que la séquence d'un agrégat est unique au niveau de l'établissement.
- Verrous transactionnels PostgreSQL, triés de manière stable, pour sérialiser les clés d'idempotence et les séquences d'agrégat. Les collisions de contenu renvoient 409; les répétitions identiques sont reconnues sans nouvel insert.
- Inbox dédiée `SyncInboxOperation`, avec RLS tenant forcée, contrainte d'unicité et audit de chaque nouvelle opération. Le lot est validé avant insertion afin qu'un conflit ne produise pas de demi-lot.
- Réponse 202 = opération durablement mise en attente (`PENDING`), pas confirmation d'application métier.

**Limite fonctionnelle explicite :** Push met les opérations en attente ; seul le worker serveur applique les mutations métier. Les adaptateurs livrés couvrent actuellement CREATE, UPDATE et DELETE pour les élèves. Les autres agrégats restent rejetés jusqu'à livraison de leurs adaptateurs dédiés.


## Worker serveur — premier adaptateur métier

- Point d'entrée interne : `processSyncInboxBatch(database, organizationId, limit)`. Il n'est pas exposé par une route HTTP; son appel doit provenir d'un ordonnanceur serveur de confiance qui énumère les établissements. Aucun identifiant de tenant provenant du navigateur n'est accepté.
- Chaque opération est sélectionnée avec `FOR UPDATE SKIP LOCKED`, puis validée et appliquée dans la même transaction tenant-scoped. Plusieurs workers peuvent donc traiter des lignes différentes sans double application.
- Le worker revérifie l'état de l'établissement, de l'adhésion, de l'appareil et la permission métier actuelle `student.create`; une révocation depuis le push bloque l'application.
- Adaptateur élève : création (`sequence=1`, `baseVersion=0`), modification avec contrôle optimiste de version et archivage par tombstone. Le serveur revalide les champs, le numéro d'admission, le campus et la permission courante (`student.create`, `student.update` ou `student.archive`).
- Les opérations inconnues, versions non prises en charge, doublons d'identifiant/numéro d'admission, campus invalide, permission révoquée ou appareil/adhésion inactif passent à `FAILED`; elles ne sont jamais rejouées automatiquement. Chaque rejet et chaque application produit un événement d'audit.
- L'application métier et le passage à `COMPLETED` sont atomiques. Une panne avant commit laisse l'opération `PENDING` pour une reprise sûre.
- Le worker peut être exécuté ponctuellement (`npm run sync:worker`) ou en continu (`npm run sync:worker:watch`). Son installation comme tâche Windows ou service systemd est documentée dans `docs/OFFLINE_OPERATIONS.md`; elle doit être effectuée sur le serveur local de l'établissement.


## API Pull authentifiée — première tranche

Route : `POST /api/school/sync/pull`.

- Authentification par la session existante et contexte tenant dérivé côté serveur; l'identifiant d'établissement n'est jamais accepté depuis le corps.
- Vérification des permissions persistées `sync.pull` **et** `student.read`; la permission de synchronisation seule ne donne pas accès aux données des élèves.
- L'appareil doit être actif et appartenir à l'adhésion authentifiée. Les requêtes sont same-origin, JSON strict, corps limité à 8 Kio et page limitée à 100 changements.
- Le worker écrit le journal `SyncOperation` + `SyncChange` dans la même transaction que la création de l'élève et la finalisation de l'opération inbox. Aucun changement ne peut donc être visible dans Pull sans sa mutation métier correspondante.
- Le flux initial ne publie que les changements d'élèves explicitement supportés; les autres types d'entités sont exclus plutôt que renvoyés de manière générique.
- Pagination déterministe par le couple `createdAt` / `id`, avec curseur opaque chiffré AES-256-GCM authentifié cryptographiquement et lié à l'établissement et à l'appareil. Les curseurs altérés ou réutilisés sur un autre établissement/appareil sont rejetés. Les reprises avec le même curseur sont idempotentes et ne consomment pas une position serveur.
- Le secret serveur `SYNC_CURSOR_SECRET` doit contenir au moins 32 octets. Générer une valeur avec `node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"`, puis la définir uniquement dans l'environnement serveur. En son absence ou s'il est trop court, Pull répond 503 et échoue fermé.
- Le curseur est stable tant que la clé de chiffrement ne change pas. Une rotation de `SYNC_CURSOR_SECRET` invalide les anciens curseurs; les clients doivent alors redémarrer leur rattrapage depuis le curseur initial.
- Aucun endpoint de lecture ne renvoie les payloads inbox en attente, les erreurs internes ou les données d'autres tenants.

**Limites restantes :** le snapshot reste limité à 5 000 élèves. Les autres domaines métier (présences, notes, finances, tuteurs, classes, personnel, etc.) ne sont pas encore répliqués. Les tests navigateur réels et l'installation du worker sur le serveur de chaque établissement restent nécessaires.
