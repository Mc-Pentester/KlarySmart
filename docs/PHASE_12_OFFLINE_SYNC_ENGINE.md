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

- Le module de file est une primitive client; aucun écran métier ne doit y placer des données avant qu'un adaptateur de domaine validé soit livré.
- L'API serveur de push/pull n'est pas encore activée dans cette livraison. Les identifiants d'organisation, utilisateur, adhésion et appareil devront être dérivés exclusivement de la session et de l'appareil enregistré.
- Les opérations concernant les paiements, notes, présences et permissions nécessitent des adaptateurs dédiés, une validation de version et une piste d'audit. Aucun « dernier timestamp gagnant ».
- Les payloads peuvent être chiffrés avant stockage avec AES-GCM-256, un IV aléatoire de 96 bits et une authentification du contexte (clé d'idempotence, agrégat, séquence et version de base). La clé est non exportable et conservée dans un magasin IndexedDB distinct; sa destruction rend les payloads existants irrécupérables.
- Le chiffrement local réduit l'exposition des données au repos, mais ne protège pas contre un navigateur compromis, un XSS ou un script exécuté dans la même origine. Il ne remplace ni le contrôle d'accès serveur ni la gestion sécurisée des sessions.
- Aucun changement de production, aucune activation cloud et aucune migration de production.

## Étapes restantes de la phase 12

1. **Livré dans cette suite :** chiffrement AES-GCM-256 des payloads, clé d'appareil non exportable, liaison cryptographique du contexte et destruction explicite de la clé.
2. API push authentifiée, tenant-scoped, idempotente et limitée aux adaptateurs métiers explicitement autorisés.
3. Journal de changements et API pull avec curseurs opaques sans saut.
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

**Limite fonctionnelle explicite :** cette tranche sécurise l'authentification, l'autorisation, l'acceptation durable et l'idempotence du transport. Elle ne modifie pas encore les dossiers élèves, présences, notes, finances ou autres données métier. Un worker/dispatch et des adaptateurs par domaine devront contrôler la version de base, les règles métier, les droits fins et l'audit avant toute application. Aucune donnée n'est appliquée automatiquement par cette route.


## Worker serveur — premier adaptateur métier

- Point d'entrée interne : `processSyncInboxBatch(database, organizationId, limit)`. Il n'est pas exposé par une route HTTP; son appel doit provenir d'un ordonnanceur serveur de confiance qui énumère les établissements. Aucun identifiant de tenant provenant du navigateur n'est accepté.
- Chaque opération est sélectionnée avec `FOR UPDATE SKIP LOCKED`, puis validée et appliquée dans la même transaction tenant-scoped. Plusieurs workers peuvent donc traiter des lignes différentes sans double application.
- Le worker revérifie l'état de l'établissement, de l'adhésion, de l'appareil et la permission métier actuelle `student.create`; une révocation depuis le push bloque l'application.
- Premier adaptateur livré : création d'élève uniquement (`aggregateType=student`, `sequence=1`, `baseVersion=0`). L'identifiant de l'agrégat devient l'identifiant de l'élève. Le numéro d'admission, les champs, la date et l'appartenance du campus sont revalidés côté serveur.
- Les opérations inconnues, versions non prises en charge, doublons d'identifiant/numéro d'admission, campus invalide, permission révoquée ou appareil/adhésion inactif passent à `FAILED`; elles ne sont jamais rejouées automatiquement. Chaque rejet et chaque application produit un événement d'audit.
- L'application métier et le passage à `COMPLETED` sont atomiques. Une panne avant commit laisse l'opération `PENDING` pour une reprise sûre.
- Limite actuelle : pas encore de mise à jour d'élève, de Pull API, de résolution humaine ni de déclencheur/ordonnanceur déployé. Cette fonction est un worker invocable côté serveur, pas un service d'arrière-plan automatiquement actif.
