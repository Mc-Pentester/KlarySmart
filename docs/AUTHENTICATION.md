# Moteur d'authentification — KlarySmart

## Portée de cette première brique

Le module `src/auth` est un noyau TypeScript indépendant du framework HTTP. Il fournit le hachage et la vérification des mots de passe, l'ouverture d'une session opaque, la validation d'une session, l'expiration par durée absolue et par inactivité, la révocation à la déconnexion et un contrat de limitation des tentatives.

Ce dépôt ne contient pas encore d'application HTTP, d'interface de connexion, d'adaptateur Prisma/PostgreSQL ni de service d'envoi d'e-mails. Le noyau ne doit donc pas être présenté comme un parcours de connexion déjà déployé.

## Règles de confiance

1. La connexion identifie l'établissement par son slug et recherche côté serveur une adhésion correspondante.
2. Seules une adhésion `ACTIVE` et une organisation `ACTIVE` permettent d'ouvrir une session.
3. Le navigateur reçoit uniquement un jeton aléatoire opaque. La base conserve son SHA-256, jamais le jeton brut.
4. Après connexion, l'organisation et l'adhésion proviennent exclusivement de la session persistée. Les routes ne doivent jamais accepter un `organizationId` ou un `membershipId` client pour établir le contexte tenant.
5. Chaque requête authentifiée recharge la session et vérifie l'état courant de l'adhésion et de l'organisation. Une suspension invalide donc les sessions existantes.
6. Le limiteur de tentatives est obligatoire et doit être partagé entre les instances de l'application. Toute panne du limiteur bloque la connexion (fail closed).

Le slug d'établissement est un sélecteur de connexion, pas une autorisation. Il ne devient jamais une source de contexte tenant après l'ouverture de session.

## Cryptographie et durée de session

- Mots de passe : scrypt avec sel aléatoire de 16 octets et paramètres versionnés dans le hash.
- Session : 256 bits aléatoires, encodés base64url; seule l'empreinte SHA-256 est persistée.
- Durée absolue : 12 heures.
- Expiration après inactivité : 30 minutes.
- Les erreurs de connexion sont génériques pour ne pas révéler l'existence d'un compte.
- Le module utilise un hash factice pour exécuter une vérification de mot de passe lorsque l'identité n'existe pas.

## Contrat de l'adaptateur PostgreSQL à réaliser

L'adaptateur `PrismaAuthRepository` implémente les méthodes avec des requêtes paramétrées et une connexion dédiée au rôle `klarysmart_auth_service`. Les tables `AuthCredential` et `AuthSession`, les fonctions SQL étroites et les tests PostgreSQL sont maintenant ajoutés dans la PR. Le rôle d'authentification ne possède aucun accès direct aux tables. Le service d'authentification ne doit pas réutiliser un rôle privilégié d'onboarding ou d'administration plateforme.

Les opérations de lecture d'identité et d'adhésion doivent retourner uniquement les champs nécessaires au noyau. La création et la révocation des sessions doivent être atomiques. Les statuts de l'organisation et de l'adhésion doivent être relus à chaque authentification de session.

## Intégration HTTP obligatoire avant production

- Cookie de session : `HttpOnly`, `Secure`, `SameSite=Lax` (ou plus strict si compatible), `Path=/`; durée alignée sur l'expiration serveur.
- Ne jamais stocker le jeton de session dans `localStorage`, `sessionStorage` ou dans un état JavaScript persistant.
- Protéger les routes mutantes contre les attaques CSRF et vérifier `Origin`/la politique CORS.
- TLS obligatoire; secrets et chaînes de connexion hors dépôt.
- Limitation des tentatives partagée, journalisation sans mot de passe ni jeton, et rotation/révocation des sessions lors d'un changement de mot de passe.
- Prévoir la récupération de compte avec jetons aléatoires à usage unique, stockés sous forme d'empreinte, à durée courte et invalidés après usage. Ce flux n'est pas encore implémenté.
- Ne jamais connecter directement le navigateur ou la PWA à PostgreSQL.

## Étapes restantes

1. Terminer l'intégration de l'adaptateur Prisma/PostgreSQL et valider la migration d'authentification en CI.
2. Routes HTTP login/logout/session et middleware de contexte tenant transactionnel.
3. Limiteur distribué, cookies sécurisés et protection CSRF.
4. Récupération de compte, changement de mot de passe, vérification d'adresse e-mail et révocation globale.
5. Tests d'intégration PostgreSQL et tests adversariaux multi-écoles.


## PostgreSQL trust boundary

The authentication login role (`klarysmart_auth_service`) has no direct table privileges. It can only execute the small authentication function set. Those SECURITY DEFINER functions are owned by `klarysmart_auth_definer`, a dedicated `NOLOGIN`, `NOINHERIT`, non-superuser role with BYPASSRLS. That owner has only the table privileges required by these functions and no schema CREATE privilege after ownership transfer. It must never be granted to an application login or reused by other services. Provision and audit this role as part of database bootstrap; do not connect the application with the migration owner.
