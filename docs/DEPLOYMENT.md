# Déploiement initial

1. Installer Node.js 22+ et PostgreSQL 16+ sur le serveur Windows ou Linux.
2. Créer une base KlarySmart et deux rôles distincts : migrateur (DDL) et runtime (DML limité).
3. Copier .env.example vers .env et renseigner DATABASE_URL et DIRECT_URL.
4. Exécuter npm ci, npx prisma generate, puis npx prisma migrate deploy.
5. Configurer TLS, pare-feu, sauvegardes chiffrées et supervision.
6. Vérifier la restauration d'une sauvegarde avant mise en production.

Ce dépôt est un socle de données et de sécurité. Il ne fournit pas encore l'installateur Windows/Linux, l'interface PWA ni les modules métier.
