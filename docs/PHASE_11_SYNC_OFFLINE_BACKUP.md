# Phase 11 — Synchronisation, mode hors ligne et continuité des données

## Objectif

Compléter l'architecture local-first de KlarySmart sans transformer le cloud en dépendance. Le PostgreSQL du serveur de l'établissement reste l'autorité opérationnelle. Le cloud est facultatif et ne reçoit que des changements validés par le serveur local.

## État de la base existante

Le schéma Prisma possède déjà les modèles `Device`, `SyncOperation`, `SyncChange` et `SyncCursor`. Les changements de synchronisation sont isolés par établissement au niveau PostgreSQL. Cette phase doit compléter ces fondations et ne pas recréer un second journal concurrent.

## Invariants non négociables

1. Aucune mutation métier n'est considérée comme validée avant acceptation par l'API de confiance du serveur de l'établissement.
2. Les identifiants d'établissement, d'utilisateur et d'adhésion proviennent de la session authentifiée, jamais du corps de requête.
3. Chaque opération distante porte une clé d'idempotence, une empreinte du contenu et un identifiant d'appareil vérifié côté serveur.
4. Une répétition identique retourne le résultat déjà enregistré; une réutilisation de clé avec un contenu différent est rejetée et auditée.
5. Les curseurs sont opaques, propres à un appareil et à un établissement, et avancent dans la même transaction que la lecture des changements.
6. Les conflits sont traités par domaine. Les paiements restent append-only et leurs corrections sont des contre-écritures auditées; aucune résolution « dernier timestamp gagnant » pour les notes, présences, paiements ou droits.
7. Les API et pages contenant des données scolaires, financières, personnelles ou relatives aux mineurs ne sont jamais mises en cache par le service worker.
8. Les sauvegardes sont chiffrées, vérifiées et restaurables. Une sauvegarde non testée n'est pas considérée comme valide.
9. Le mode cloud, l'accès distant et la sauvegarde distante restent désactivables; le fonctionnement local ne doit pas en dépendre.

## Première livraison technique

- Manifeste PWA installable.
- Enregistrement progressif du service worker uniquement en contexte sécurisé.
- Cache limité aux ressources statiques versionnées et à l'écran public de repli hors ligne.
- Navigation hors ligne avec écran explicite; aucune réponse API ou page authentifiée n'est mise en cache.
- Indicateur réseau accessible aux technologies d'assistance.

Cette première couche ne prétend pas fournir encore la saisie métier hors ligne ni la synchronisation des mutations. Ces fonctions nécessitent la file IndexedDB, les API push/pull tenant-scoped, les validations métier serveur, la résolution des conflits et les tests d'intégration PostgreSQL avant activation.

## Critères d'acceptation de la phase complète

- Une opération locale en attente survit au redémarrage de l'appareil et n'est jamais perdue silencieusement.
- Rejeu réseau idempotent, ordre déterministe par agrégat et reprise après interruption.
- Refus des appareils révoqués, sessions expirées, tenants croisés, charges trop volumineuses et clés réutilisées avec un autre contenu.
- Curseurs sans saut ni fuite entre établissements et appareils.
- Tests de conflits couvrant présences, évaluations, paiements, permissions et référentiels.
- Sauvegarde PostgreSQL cohérente, chiffrement au repos et en transit, rétention configurable, vérification d'intégrité et restauration isolée testée.
- Procédure de restauration documentée avec contrôles avant bascule; aucune restauration destructive automatique.
- Accès distant désactivé par défaut et protégé par authentification forte, TLS et permissions tenant.
- Tests CI pour mode avion, reprise réseau, stockage navigateur, migrations et intégration PostgreSQL.

## Hors périmètre de cette première livraison

- Aucun stockage de réponses API privées dans Cache Storage.
- Aucune écriture métier générique rejouée directement depuis le navigateur.
- Aucune réplication PostgreSQL bidirectionnelle.
- Aucun déploiement, accès cloud activé ou changement de base de production.

## Cycle de vie des appareils — durcissement

- Maximum de 10 appareils actifs par adhésion. Deux verrous consultatifs transactionnels, pris dans un ordre constant, sérialisent d'une part la limite par adhésion et d'autre part l'unicité de la clé d'appareil dans l'établissement.
- Une réinscription identique actualise `lastSeenAt` sans créer une seconde ligne ni un audit redondant.
- Les clés associées à une autre adhésion, à une autre plateforme ou à un appareil révoqué sont refusées.
- Révocation horodatée et auditée; liste et révocation limitées à l'adhésion authentifiée.
- CI inclut un scénario PostgreSQL sur les tables réelles, le rôle runtime, RLS, les conflits et la révocation.
- Les tests PWA exécutent les événements install/activate/fetch dans un environnement Node simulé; un contrôle manuel sur Chrome/Android/iOS réels reste nécessaire.
