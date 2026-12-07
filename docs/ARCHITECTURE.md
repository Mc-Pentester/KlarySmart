# Architecture KlarySmart

## Cibles de déploiement
- Serveur local Windows ou Linux configurable, sans Docker Desktop obligatoire.
- Client web responsive et PWA installable sur Android/iOS.
- PostgreSQL local comme source de vérité opérationnelle de l'établissement.
- Cloud facultatif pour sauvegarde chiffrée, synchronisation et accès distant.

## Principes de synchronisation
1. Les écritures métier passent par une API de confiance.
2. En mode hybride, le serveur local est l'autorité opérationnelle de l'école.
3. Les appareils hors ligne conservent une file locale IndexedDB avec clés d'idempotence.
4. Le serveur valide chaque changement, applique les règles métier et journalise le résultat.
5. Éviter les doubles écritures indépendantes local/cloud. Le cloud reçoit des événements validés.
6. Les conflits sont résolus par domaine métier, jamais par un simple écrasement global du dernier timestamp.

## Domaines de conflit
- Présences et évaluations : versionnement et arbitrage explicite.
- Paiements : opérations append-only, corrections par contre-écriture auditée.
- Identité et droits : serveur central de l'établissement prioritaire.
- Référentiels : version serveur et propagation vers les appareils.

## Environnements
Déployer dev, staging et production séparément. Les secrets et bases de données ne sont jamais partagés entre environnements.
