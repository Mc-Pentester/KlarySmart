# Déploiement initial

1. Installer Node.js 22+ et PostgreSQL 16+ sur le serveur Windows ou Linux.
2. Créer une base KlarySmart et deux rôles distincts : migrateur (DDL) et runtime (DML limité).
3. Copier .env.example vers .env et renseigner DATABASE_URL et DIRECT_URL.
4. Installer les dépendances avec `npm install --no-audit --no-fund`, puis exécuter `npx prisma generate` et `npx prisma migrate deploy`.
5. Configurer TLS, pare-feu, sauvegardes chiffrées et supervision.
6. Vérifier la restauration d'une sauvegarde avant mise en production.

## Provisionnement initial d'une école

Le provisionnement est une opération serveur, jamais une opération directe du navigateur. Dans une transaction SQL unique, le service de confiance génère l'UUID de l'organisation, exécute `set_config('app.current_organization_id', '<uuid>', true)`, puis crée l'organisation, l'identité du premier responsable et sa Membership. Le contexte transactionnel est obligatoire avant l'INSERT dans Organization, car sa politique RLS vérifie que l'identifiant inséré correspond au contexte.

Le rôle runtime ne doit jamais être propriétaire des tables, superuser ou doté de BYPASSRLS. Les migrations sont exécutées avec un rôle distinct.

Ce dépôt est un socle de données et de sécurité. Il ne fournit pas encore l'installateur Windows/Linux, l'interface PWA ni les modules métier. Le dépôt ne contient pas encore de package-lock.json; npm ci ne doit donc pas être utilisé avant la génération et la validation d'un lockfile.
