# Sécurité et données scolaires

## Frontières de confiance
- Le navigateur et les appareils PWA ne se connectent jamais directement à PostgreSQL.
- Chaque requête métier authentifie l'utilisateur, vérifie une permission explicite côté serveur, puis fixe le contexte tenant dans la transaction avec `set_config('app.current_organization_id', '<uuid-validé>', true)`.
- Ne jamais faire confiance à `organizationId`, `membershipId`, `roleId` ou aux permissions fournis par le client sans les recharger et les valider côté serveur.
- Le contexte tenant doit être transaction-local; ne jamais utiliser `SET` global sur une connexion pool.

## Rôles PostgreSQL
- Le rôle runtime n'est ni propriétaire des tables, ni superuser, ni `BYPASSRLS`.
- Utiliser un rôle migrateur séparé pour les migrations.
- Provisionner hors migration deux rôles privilégiés `NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS`: `klarysmart_provisioner` et `klarysmart_platform_admin`. La migration refuse les rôles dont les attributs sont plus permissifs.
- Accorder `klarysmart_provisioner` uniquement à une connexion serveur isolée utilisée pour l'onboarding; accorder `klarysmart_platform_admin` uniquement au service d'administration de plateforme. Ne jamais accorder ces rôles au rôle runtime général, à un utilisateur SQL interactif ordinaire ou à une connexion accessible au navigateur.
- Les connexions privilégiées doivent exécuter explicitement `SET ROLE` et ne doivent pas être réutilisées dans le pool général.
- Le provisionneur peut créer une identité globale; le runtime tenant ne peut ni créer, ni modifier, ni supprimer directement les identités globales.
- Seul le rôle d'administration plateforme peut lire ou gérer `PlatformOperator`.

## Isolation des autorisations
- `User` est une identité globale; sa lecture est limitée aux identités membres du tenant courant. Les modifications d'identité passent par un flux de confiance dédié.
- Les permissions constituent un catalogue global en lecture seule pour les sessions applicatives.
- Les rôles globaux sont en lecture seule pour les tenants; un tenant ne peut gérer que ses propres rôles personnalisés.
- Une affectation `MembershipRole` vérifie simultanément l'appartenance de l'adhésion au tenant et l'appartenance du rôle au même tenant ou au catalogue global.
- Les privilèges plateforme sont distincts des rôles d'établissement; aucune permission tenant ne confère un statut d'opérateur plateforme.
- Les contrôles RLS complètent les autorisations métier serveur; ils ne les remplacent pas.

## Données et audit
- Activer et forcer RLS sur les tables tenant-scoped.
- Journaliser les accès sensibles, changements de rôles, opérations financières et exports.
- Minimiser les données personnelles; chiffrer les sauvegardes et protéger les clés hors dépôt.
- Prévoir politiques de rétention, export, rectification et suppression conformes aux obligations applicables.
- Les données des mineurs exigent contrôle d'accès strict, audit et divulgation minimale.

## Préparation des rôles privilégiés
Avant `prisma migrate deploy`, un administrateur PostgreSQL doit créer les deux rôles sans connexion:

```sql
CREATE ROLE klarysmart_provisioner NOLOGIN NOINHERIT;
CREATE ROLE klarysmart_platform_admin NOLOGIN NOINHERIT;

-- Exemples de droits minimaux à appliquer aux rôles de service dédiés:
GRANT INSERT ON "User" TO klarysmart_provisioner;
GRANT SELECT ON "User" TO klarysmart_platform_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON "PlatformOperator" TO klarysmart_platform_admin;

-- Remplacer ces noms par les rôles LOGIN propres aux deux services.
GRANT klarysmart_provisioner TO klarysmart_onboarding_service;
GRANT klarysmart_platform_admin TO klarysmart_platform_service;
```

Les comptes de service doivent exécuter explicitement `SET ROLE klarysmart_provisioner` ou `SET ROLE klarysmart_platform_admin` dans une connexion dédiée. Ne jamais accorder ces rôles au rôle runtime général. Les permissions SQL de table doivent rester minimales; les politiques RLS ne remplacent jamais les `GRANT/REVOKE`. La migration échoue volontairement si les deux rôles privilégiés n'existent pas.
