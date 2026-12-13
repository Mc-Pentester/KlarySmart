# Sécurité et données scolaires

## Frontières de confiance
- Le navigateur et les appareils PWA ne se connectent jamais directement à PostgreSQL.
- Chaque requête métier authentifie l'utilisateur, vérifie une permission explicite côté serveur, puis fixe le contexte tenant dans la transaction avec `set_config('app.current_organization_id', '<uuid-validé>', true)`.
- Ne jamais faire confiance à `organizationId`, `membershipId`, `roleId` ou aux permissions fournis par le client sans les recharger et les valider côté serveur.
- Le contexte tenant doit être transaction-local; ne jamais utiliser `SET` global sur une connexion pool.

## Rôles PostgreSQL
- Le rôle `klarysmart_runtime` est un compte LOGIN dédié, `NOINHERIT`, non propriétaire, `NOSUPERUSER`, `NOBYPASSRLS`; il ne reçoit aucun rôle privilégié.
- Utiliser un rôle migrateur séparé pour les migrations.
- Provisionner hors migration deux rôles privilégiés `NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS`: `klarysmart_provisioner` et `klarysmart_platform_admin`. La migration refuse les rôles dont les attributs sont plus permissifs.
- Accorder `klarysmart_provisioner` uniquement à une connexion serveur isolée utilisée pour l'onboarding; accorder `klarysmart_platform_admin` uniquement au service d'administration de plateforme. Ne jamais accorder ces rôles au runtime général, à un utilisateur SQL interactif ordinaire ou à une connexion accessible au navigateur.
- Les connexions privilégiées doivent exécuter explicitement `SET ROLE` et ne doivent pas être réutilisées dans le pool général.
- Le provisionneur peut créer une école (organisation, première identité et adhésion initiale) dans une transaction tenant-scoped; il ne peut pas modifier ni supprimer ces données après création.
- Le runtime tenant ne peut ni créer, ni modifier, ni supprimer directement les identités globales.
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
- Les événements d'audit sont append-only pour le runtime: aucune permission UPDATE/DELETE ne lui est accordée.
- Un trigger PostgreSQL refuse tout acteur non nul sans adhésion dans la même organisation; les événements système peuvent conserver un acteur NULL. L'adhésion est vérifiée par existence, indépendamment de son statut, afin de préserver l'attribution historique.
- Minimiser les données personnelles; chiffrer les sauvegardes et protéger les clés hors dépôt.
- Prévoir politiques de rétention, export, rectification et suppression conformes aux obligations applicables.
- Les données des mineurs exigent contrôle d'accès strict, audit et divulgation minimale.

## Unicité des rôles
- L'index composite `UNIQUE (organizationId, key)` garantit l'unicité des rôles personnalisés d'une école.
- PostgreSQL considère par défaut les valeurs `NULL` comme distinctes dans un index unique; cet index ne protège donc pas le catalogue global (`organizationId IS NULL`).
- La migration `20261207000400_global_role_key_uniqueness` ajoute un index unique partiel sur `key` pour les rôles globaux. Les tests RLS vérifient qu'une clé globale en double est rejetée.

## Privilèges du runtime

Le script `scripts/postgres/grant-runtime-privileges.sql` accorde au runtime uniquement les opérations nécessaires aux tables applicatives. Il ne donne aucun accès à `PlatformOperator`, aucune écriture sur `User` ou `Permission`, et interdit notamment la suppression d'une organisation, d'une adhésion, des journaux d'audit ou des changements de synchronisation. Les politiques RLS restent obligatoires: les GRANT SQL ne remplacent jamais le filtrage tenant.

La migration `20261207000300_sync_change_rls` active et force RLS sur `SyncChange`; les tests vérifient qu'un établissement ne peut ni lire ni insérer les changements d'un autre établissement.

Exécuter le script runtime avec un compte DBA après les migrations et après avoir créé le compte LOGIN `klarysmart_runtime` avec les attributs stricts. La CI applique ce script et vérifie les accès en utilisant le rôle runtime réel, pas un rôle de test plus permissif.

## Provisionnement des rôles privilégiés

Le script `scripts/postgres/provision-privileged-roles.sql` prépare les deux rôles NOLOGIN. Le rôle provisionneur reçoit uniquement `SELECT, INSERT` sur `Organization` et `Membership`, ainsi que `INSERT` sur `User`; le rôle plateforme reçoit `SELECT` sur `User` et les droits de gestion sur `PlatformOperator`. Il exige deux rôles de connexion LOGIN **déjà créés séparément** et distincts: un compte exclusivement réservé au service d'onboarding et un autre au service d'administration plateforme.

Exécuter le script avec un compte DBA depuis un environnement sécurisé, après avoir créé les deux comptes de service et stocké leurs secrets hors du dépôt:

```sh
psql "$ADMIN_DATABASE_URL" \
  -v onboarding_service_role='klarysmart_onboarding_service' \
  -v platform_service_role='klarysmart_platform_service' \
  -f scripts/postgres/provision-privileged-roles.sql
```

Le script échoue si les comptes de service sont absents, ne sont pas LOGIN ou portent le même nom. Sur PostgreSQL 16+, l'appartenance est créée avec `INHERIT FALSE, SET TRUE`: les privilèges ne sont pas hérités automatiquement et chaque service doit exécuter explicitement `SET ROLE klarysmart_provisioner` ou `SET ROLE klarysmart_platform_admin` dans une connexion dédiée. Ne jamais accorder ces rôles au runtime général. Ne jamais partager ces connexions ou leurs secrets avec le navigateur.

Le test `tests/privileged_role_provisioning.sql` vérifie les droits minimaux et exécute une transaction de création d'école sous le rôle dédié d'onboarding. La transaction est annulée à la fin du test.

La migration échoue volontairement si les deux rôles privilégiés sont absents ou ont des attributs plus permissifs. Ce script ne crée pas les comptes LOGIN, ne configure pas leurs mots de passe et ne déploie pas l'application; ces opérations restent sous le contrôle de l'administrateur de la base et du gestionnaire de secrets.


## Middleware de contexte tenant

`src/auth/tenant-context.ts` fournit un middleware portable fondé sur les API Web et l'interface transactionnelle Prisma. Une route protégée reçoit un contexte immuable et le client transactionnel déjà configuré. La transaction fixe les quatre paramètres PostgreSQL avec `set_config(..., true)`; le troisième argument rend les valeurs locales à la transaction et empêche leur fuite vers la prochaine requête du pool.

Avant d'appeler la route, le middleware relit `Membership` et `Organization` sous le rôle runtime et sous le contexte RLS nouvellement établi. Une adhésion suspendue/sortie, une organisation suspendue/archivée ou une incohérence d'identifiants arrête la requête. Toute exception provoque le rejet de la transaction. Les réponses métier sont marquées `Cache-Control: no-store`.

Exemple d'intégration:

```ts
const protectedStudentsRoute = createTenantContextMiddleware(
  authService,
  prisma,
  async (request, context, tx) => {
    const rows = await tx.$queryRaw<Array<{ id: string; name: string }>>`
      SELECT "id", "name"
      FROM public."Campus"
      WHERE "organizationId" = ${context.organizationId}::uuid
    `;
    return Response.json({ campuses: rows });
  },
);
```

L'exemple de requête Prisma ci-dessus est illustratif: le modèle Student et le routeur HTTP correspondant ne sont pas encore présents dans ce socle. Le client Prisma transactionnel doit être utilisé pour toutes les lectures/écritures de la requête; ne pas utiliser le client global `prisma` depuis le callback, sinon les requêtes sortiraient de la transaction et perdraient le contexte.

**Limite de sécurité à ne pas masquer:** le paramètre PostgreSQL personnalisé `app.current_organization_id` peut être modifié par toute requête SQL exécutée sous le rôle runtime. RLS basé uniquement sur ce GUC protège contre les oublis de filtre tenant dans le code applicatif, mais ne protège pas contre une injection SQL arbitraire qui peut appeler `set_config` elle-même. Le middleware réduit les erreurs de composition et assure le contexte transactionnel; il ne transforme pas le GUC en preuve cryptographique et ne remplace ni la prévention des injections SQL ni une future frontière DB vérifiant un contexte signé. PostgreSQL n'est jamais exposé au navigateur.


## Autorisation centralisée des routes métier

`src/auth/permissions.ts` expose `requirePermissions([...], route)`. À composer à l'intérieur de `createTenantContextMiddleware`: le contrôle s'exécute avec le contexte authentifié et le même client transactionnel PostgreSQL que la route.

- Toutes les permissions demandées doivent être accordées (logique « toutes »).
- Les droits sont recalculés depuis `MembershipRole → Role → RolePermission → Permission`; aucun rôle, identifiant de tenant ou droit transmis par le navigateur n'est pris en compte.
- Les rôles globaux et les rôles du tenant courant sont admissibles; les rôles d'un autre tenant sont exclus, et RLS reste actif.
- Une permission absente renvoie 403; une erreur de lecture des autorisations renvoie 503 et n'exécute pas la route.
- Une erreur de la route est propagée au middleware tenant afin que la transaction complète soit annulée.
- Les clés de permission sont validées à la configuration et les doublons sont éliminés.

Exemple de composition:

```ts
const studentsRoute = createTenantContextMiddleware(
  authService,
  prisma,
  requirePermissions(["student.read"], async (_request, context, tx) => {
    const rows = await tx.$queryRaw<Array<{ id: string; name: string }>>`
      SELECT "id", "name"
      FROM public."Campus"
      WHERE "organizationId" = ${context.organizationId}::uuid
    `;
    return Response.json({ campuses: rows });
  }),
);
```

Ce garde central ne confère aucun privilège plateforme. Les opérations opérateur doivent rester derrière le service et le rôle PostgreSQL plateforme séparés. Le contrôle applicatif complète RLS et les privilèges SQL; il ne les remplace pas.


## Catalogue de permissions métier

La migration `20261208000300_school_permission_catalogue` initialise un catalogue global de 65 clés stables et descriptives. Il couvre l'établissement et les campus, les élèves, parents, personnel, classes, matières, inscriptions, présences, évaluations, notes, emplois du temps, années scolaires, frais, paiements, rapports, utilisateurs, rôles, audit et synchronisation.

Le catalogue est global et en lecture seule pour le runtime; il ne crée pas automatiquement de rôles ni d'affectations. Les administrateurs doivent attribuer les permissions à des rôles par un flux d'administration autorisé. Les opérations de plateforme ne font pas partie de ce catalogue.

## Premières routes scolaires : campus

`src/school/campuses.ts` fournit des handlers portables à monter par le serveur HTTP :

- `GET /api/school/campuses` — permission `campus.read`.
- `POST /api/school/campuses` — permission `campus.create`, corps JSON strict `{ "name": "...", "code": "..." }`.
- `PATCH /api/school/campuses/:campusId` — permission `campus.update`, corps JSON strict `{ "name": "..." }`.

Chaque handler compose l'authentification, le contexte RLS transactionnel et `requirePermissions`. Les requêtes SQL sont paramétrées et incluent explicitement l'organisation issue de la session; l'identifiant d'organisation fourni par le client n'est jamais accepté. Les mutations POST/PATCH exigent un en-tête Origin strictement identique à l'origine de la requête (protection CSRF), les codes sont normalisés en majuscules, les doublons renvoient 409 et les corps sont limités à 8 Kio. La suppression de campus n'est volontairement pas exposée tant qu'une politique d'archivage et de conservation des données liées n'est pas définie.

Ces handlers restent à monter dans le serveur applicatif : le dépôt ne contient pas encore de serveur HTTP/Next.js déployable. Le catalogue de permissions est initialisé par migration, mais aucun rôle métier n'est automatiquement doté de ces permissions.
