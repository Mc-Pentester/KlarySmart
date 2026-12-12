# Déploiement initial

## 1. Préparer PostgreSQL

Installer PostgreSQL 16+ et Node.js 22+ sur le serveur Windows ou Linux. Créer la base `klarysmart`, puis ouvrir une session DBA interactive:

```sh
psql "$ADMIN_DATABASE_URL" -X -v ON_ERROR_STOP=1
```

Les rôles requis doivent exister **avant** les migrations. Les deux rôles d'autorisation, le rôle propriétaire des fonctions SECURITY DEFINER et les comptes de connexion sont distincts:

```sql
-- Rôles de privilèges sans connexion.
CREATE ROLE klarysmart_provisioner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE klarysmart_platform_admin NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE klarysmart_auth_definer NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS;

-- Comptes LOGIN séparés par fonction.
CREATE ROLE klarysmart_migrator LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE klarysmart_runtime LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE klarysmart_onboarding_service LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE klarysmart_platform_service LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE klarysmart_auth_service LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

GRANT CONNECT ON DATABASE klarysmart TO klarysmart_migrator, klarysmart_runtime, klarysmart_onboarding_service, klarysmart_platform_service, klarysmart_auth_service;

```

Après avoir créé les rôles et quitté la session interactive, établir les droits du migrateur avec le script contrôlé (à exécuter en tant que propriétaire de la base/DBA, avant toute migration):

```sh
psql "$ADMIN_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f scripts/postgres/provision-migration-roles.sql
```

Ce script vérifie les attributs de sécurité de `klarysmart_migrator` et `klarysmart_auth_definer`, accorde au migrateur `USAGE, CREATE` avec délégation sur `public`, et accorde temporairement `USAGE, CREATE` à `auth_definer` sous l'autorité du DBA. Il établit aussi l'appartenance `SET TRUE / INHERIT FALSE` du migrateur à `auth_definer`. Après les migrations, le script DBA de provisionnement privilégié révoque le `CREATE` temporaire en utilisant le grantor d'origine. Il échoue si un compte applicatif est membre de ces rôles. Ne pas remplacer ces étapes par des `GRANT` exécutés depuis les migrations elles-mêmes: le DBA est l'autorité qui établit et retire l'ACL initiale.

Le migrateur est un compte de confiance réservé aux déploiements. Il peut temporairement exécuter `SET ROLE klarysmart_auth_definer`; ne jamais réutiliser son secret dans l'application. Le runtime, l'authentification, l'onboarding et l'administration plateforme ne doivent être membres ni du rôle migrateur ni d'un rôle privilégié autre que leur rôle dédié explicitement provisionné.

Définir chaque mot de passe avec les commandes interactives `\\password nom_du_role` dans la session `psql`, une par compte LOGIN. Ne pas définir de mot de passe pour les rôles NOLOGIN. Ne jamais transmettre de mot de passe dans une commande SQL, une variable versionnée, un argument de processus, un journal ou le dépôt. Stocker les secrets dans le gestionnaire de secrets du serveur.

## 2. Appliquer les migrations

Copier `.env.example` vers `.env` et configurer:

- `DATABASE_URL`: connexion avec `klarysmart_runtime` pour l'application.
- `DIRECT_URL`: connexion avec `klarysmart_migrator` pour Prisma Migrate.

Installer les dépendances, générer le client Prisma et appliquer les migrations avec le compte migrateur:

```sh
npm install --no-audit --no-fund
npx prisma generate
npx prisma migrate deploy
```

Ne jamais exécuter les migrations avec le compte DBA ou le runtime. La migration d'authentification transfère la propriété des fonctions SECURITY DEFINER à `klarysmart_auth_definer`, puis applique leurs ACL en se plaçant explicitement sous ce rôle propriétaire. `auth_definer` conserve temporairement `CREATE` sur `public` pendant l'ensemble du lot de migrations; le script DBA de provisionnement post-migration révoque ce droit, vérifie qu'il ne reste pas attribué et confirme que le migrateur conserve son propre droit pour les futures migrations. Les migrations qui alimentent le catalogue global de permissions ou réaffectent des permissions aux rôles utilisent des politiques RLS temporaires, limitées au migrateur et supprimées dans la même transaction. Aucun rôle applicatif ne reçoit ces droits.

## 3. Appliquer les privilèges minimaux

Après les migrations, depuis la session DBA sécurisée, exécuter:

```sh
psql "$ADMIN_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f scripts/postgres/grant-runtime-privileges.sql

psql "$ADMIN_DATABASE_URL" -X -v ON_ERROR_STOP=1 \
  -v onboarding_service_role='klarysmart_onboarding_service' \
  -v platform_service_role='klarysmart_platform_service' \
  -v auth_service_role='klarysmart_auth_service' \
  -f scripts/postgres/provision-privileged-roles.sql
```

Le premier script accorde les droits applicatifs minimaux au runtime et refuse les rôles dangereux ou membres d'un rôle privilégié. Le second configure les rôles NOLOGIN dédiés et leurs comptes LOGIN correspondants; il révoque également le `CREATE` temporaire de `klarysmart_auth_definer` après les migrations et vérifie l'ACL finale du migrateur. Fournir les trois variables indiquées est obligatoire.

Les services d'onboarding, de plateforme et d'authentification doivent rester distincts et utiliser des connexions/pools dédiés. Onboarding et plateforme exécutent explicitement `SET ROLE` vers leur rôle NOLOGIN; l'authentification n'obtient aucun rôle privilégié. Aucun de ces comptes ne doit être réutilisé par le runtime.

## 4. Vérifications avant ouverture

- Vérifier que `klarysmart_runtime` n'est propriétaire d'aucune table et n'est membre d'aucun rôle privilégié.
- Vérifier que seul `klarysmart_migrator` peut faire `SET ROLE klarysmart_auth_definer`, et que le secret du migrateur n'est pas utilisé par l'application.
- Vérifier que les services d'onboarding et de plateforme utilisent chacun leur propre secret et exécutent explicitement `SET ROLE`.
- Configurer TLS, pare-feu, sauvegardes chiffrées, supervision et rotation des secrets.
- Tester une restauration complète de sauvegarde avant toute mise en production.

## Provisionnement initial d'une école

Le premier établissement est créé depuis `/initialisation` en ouvrant l'application depuis le navigateur de la machine serveur (`http://localhost:3000/initialisation`). Le client renseigne uniquement les informations de l'établissement et du premier responsable : aucun code technique ou secret serveur ne lui est demandé. L'API refuse les origines étrangères et les hôtes distants pour cette opération de premier démarrage, les corps inattendus, les mots de passe de moins de 12 caractères et toute tentative après le premier établissement. Pour un déploiement hébergé/public, le premier établissement doit être provisionné par un parcours d'inscription dédié et sécurisé ; cette route locale ne doit pas être exposée comme inscription publique.

Le handler utilise exclusivement `ONBOARDING_DATABASE_URL`, puis exécute `SET LOCAL ROLE klarysmart_provisioner` dans une transaction unique. Le handler prend d’abord un verrou consultatif transactionnel dans une instruction séparée, puis la fonction `onboarding_claim_initial_setup()` détenue par `klarysmart_auth_definer` vérifie globalement qu’aucun établissement n’existe, même avec la RLS forcée. Cette séparation garantit qu’une requête qui attend le verrou utilise ensuite un instantané PostgreSQL actualisé. L’opération crée alors l’établissement, l’utilisateur, son adhésion ACTIVE et son hash de mot de passe. La transaction entière est annulée si une étape échoue. L’ACL du provisionneur n’autorise que les INSERT nécessaires; la politique RLS de `AuthCredential` exige une adhésion active dans le contexte de l’établissement.

Après création, le responsable se connecte avec l’identifiant d’établissement, son e-mail et son mot de passe. Il utilise ensuite l’action de bootstrap des accès pour attribuer le rôle Direction; ce rôle d’établissement n’accorde aucun statut `PlatformOperator`. Le mécanisme de premier démarrage est à usage unique et ne doit pas être réinitialisé en supprimant simplement un compte utilisateur.

Ce dépôt est un socle de données et de sécurité. Il ne fournit pas encore l'installateur Windows/Linux, l'interface PWA ni les modules métier. Le dépôt ne contient pas encore de package-lock.json; npm ci ne doit donc pas être utilisé avant la génération et la validation d'un lockfile.
