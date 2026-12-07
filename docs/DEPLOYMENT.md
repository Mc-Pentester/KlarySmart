# Déploiement initial

## 1. Préparer PostgreSQL

Installer PostgreSQL 16+ et Node.js 22+ sur le serveur Windows ou Linux. Créer la base `klarysmart`, puis ouvrir une session DBA interactive:

```sh
psql "$ADMIN_DATABASE_URL" -X -v ON_ERROR_STOP=1
```

Créer les deux rôles de privilèges NOLOGIN avant les migrations (la migration de sécurité vérifie leur présence), puis les quatre comptes de connexion distincts:

```sql
CREATE ROLE klarysmart_provisioner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE klarysmart_platform_admin NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

CREATE ROLE klarysmart_migrator LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE klarysmart_runtime LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE klarysmart_onboarding_service LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE klarysmart_platform_service LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

GRANT CONNECT ON DATABASE klarysmart TO klarysmart_migrator, klarysmart_runtime, klarysmart_onboarding_service, klarysmart_platform_service;
GRANT USAGE, CREATE ON SCHEMA public TO klarysmart_migrator;
```

Définir chaque mot de passe avec les commandes interactives `\\password nom_du_role` dans la session `psql`, une par compte. Ne jamais transmettre de mot de passe dans une commande SQL, une variable versionnée, un argument de processus, un journal ou le dépôt. Stocker les secrets dans le gestionnaire de secrets du serveur.

## 2. Appliquer les migrations

Copier `.env.example` vers `.env` et configurer:

- `DATABASE_URL`: connexion avec `klarysmart_runtime`.
- `DIRECT_URL`: connexion avec `klarysmart_migrator`.

Installer les dépendances, générer le client Prisma et appliquer les migrations avec le compte migrateur:

```sh
npm install --no-audit --no-fund
npx prisma generate
npx prisma migrate deploy
```

Ne jamais exécuter les migrations avec le compte DBA ou le runtime.

## 3. Appliquer les privilèges minimaux

Après les migrations, depuis la session DBA sécurisée, exécuter:

```sh
psql "$ADMIN_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f scripts/postgres/grant-runtime-privileges.sql

psql "$ADMIN_DATABASE_URL" -X -v ON_ERROR_STOP=1 \
  -v onboarding_service_role='klarysmart_onboarding_service' \
  -v platform_service_role='klarysmart_platform_service' \
  -f scripts/postgres/provision-privileged-roles.sql
```

Le premier script accorde les droits applicatifs minimaux au runtime et refuse les rôles dangereux ou membres d'un rôle privilégié. Le second relie chaque compte de service à son rôle NOLOGIN correspondant avec `SET ROLE` explicite. Les deux comptes de service doivent rester distincts et utiliser des connexions/pools dédiés; ils ne doivent jamais être réutilisés par le runtime.

## 4. Vérifications avant ouverture

- Vérifier que `klarysmart_runtime` n'est propriétaire d'aucune table et n'est membre d'aucun rôle privilégié.
- Vérifier que les services d'onboarding et de plateforme utilisent chacun leur propre secret et exécutent explicitement `SET ROLE`.
- Configurer TLS, pare-feu, sauvegardes chiffrées, supervision et rotation des secrets.
- Tester une restauration complète de sauvegarde avant toute mise en production.

## Provisionnement initial d'une école

Le provisionnement est une opération serveur, jamais une opération directe du navigateur. Dans une transaction SQL unique, le service de confiance génère l'UUID de l'organisation, exécute `set_config('app.current_organization_id', '<uuid>', true)`, puis crée l'organisation, l'identité du premier responsable et sa Membership. Le contexte transactionnel est obligatoire avant l'INSERT dans Organization, car sa politique RLS vérifie que l'identifiant inséré correspond au contexte.

Ce dépôt est un socle de données et de sécurité. Il ne fournit pas encore l'installateur Windows/Linux, l'interface PWA ni les modules métier. Le dépôt ne contient pas encore de package-lock.json; npm ci ne doit donc pas être utilisé avant la génération et la validation d'un lockfile.
