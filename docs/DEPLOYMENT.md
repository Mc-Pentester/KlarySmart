# Déploiement initial

1. Installer Node.js 22+ et PostgreSQL 16+ sur le serveur Windows ou Linux.
2. Créer une base KlarySmart et des rôles distincts: migrateur (DDL), runtime (DML limité), service d'onboarding (LOGIN dédié) et service d'administration plateforme (LOGIN dédié). Les deux comptes de service privilégiés doivent avoir des secrets distincts conservés hors du dépôt.
3. Créer `klarysmart_runtime` comme compte LOGIN dédié, `NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`; définir son mot de passe avec l'invite interactive `\\password klarysmart_runtime` dans une session `psql` DBA (ne jamais placer le mot de passe dans une commande, un fichier versionné ou les logs). Créer séparément le rôle migrateur et les deux comptes de service privilégiés; définir chacun de leurs mots de passe via `\\password`.
4. Copier `.env.example` vers `.env` et renseigner `DATABASE_URL` avec le compte runtime et `DIRECT_URL` avec le compte migrateur. Ne jamais utiliser le compte DBA comme runtime.
5. Après les migrations, exécuter `scripts/postgres/grant-runtime-privileges.sql`, puis le script de provisionnement des rôles privilégiés décrit dans [SECURITY.md](SECURITY.md), avec le compte DBA depuis une session sécurisée.
6. Installer les dépendances avec `npm install --no-audit --no-fund`, puis exécuter `npx prisma generate` et `npx prisma migrate deploy` avec le rôle migrateur.
7. Vérifier que les deux services privilégiés utilisent chacun leur propre connexion dédiée et exécutent explicitement `SET ROLE`; vérifier que le runtime n'est membre d'aucun rôle privilégié.
8. Configurer TLS, pare-feu, sauvegardes chiffrées et supervision.
9. Vérifier la restauration d'une sauvegarde avant mise en production.

## Provisionnement initial d'une école

Le provisionnement est une opération serveur, jamais une opération directe du navigateur. Dans une transaction SQL unique, le service de confiance génère l'UUID de l'organisation, exécute `set_config('app.current_organization_id', '<uuid>', true)`, puis crée l'organisation, l'identité du premier responsable et sa Membership. Le contexte transactionnel est obligatoire avant l'INSERT dans Organization, car sa politique RLS vérifie que l'identifiant inséré correspond au contexte.

Le rôle runtime ne doit jamais être propriétaire des tables, superuser ou doté de BYPASSRLS. Les migrations sont exécutées avec un rôle distinct.

Ce dépôt est un socle de données et de sécurité. Il ne fournit pas encore l'installateur Windows/Linux, l'interface PWA ni les modules métier. Le dépôt ne contient pas encore de package-lock.json; npm ci ne doit donc pas être utilisé avant la génération et la validation d'un lockfile.
