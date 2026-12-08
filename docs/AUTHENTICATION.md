# Moteur d'authentification — KlarySmart

## Portée

Le module `src/auth` contient le noyau TypeScript, son adaptateur Prisma/PostgreSQL et une couche HTTP fondée sur les API Web standard (`Request` / `Response`). Il expose les routes de connexion, consultation de session et déconnexion sans imposer Next.js, Express ou un autre framework au socle technique.

Cette brique ne constitue pas encore une application web complète. Elle doit être montée par un serveur applicatif derrière HTTPS, avec une connexion dédiée au rôle `klarysmart_auth_service` et un limiteur distribué concret.

## Routes HTTP

| Méthode | Route | Fonction |
| --- | --- | --- |
| POST | `/api/auth/login` | Vérifie les identifiants et pose le cookie de session |
| GET | `/api/auth/session` | Valide le cookie et retourne le principal serveur |
| POST | `/api/auth/logout` | Révoque la session et expire le cookie |

Le handler est créé avec `createAuthHttpHandler(authService, { allowedOrigins })`. La liste `allowedOrigins` doit contenir les origines exactes du frontend, sans chemin ni barre finale. Les requêtes mutantes sans en-tête `Origin` ou provenant d'une origine non autorisée sont refusées. Aucun en-tête CORS permissif n'est ajouté.

Le corps JSON est limité à 16 Kio. Les réponses sont `no-store`; les erreurs d'identifiants restent génériques. Le cookie `__Host-klarysmart_session` est `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, sans attribut `Domain`, et sa durée maximale est de 12 heures. Le préfixe `__Host-` impose HTTPS et empêche le partage du cookie avec un sous-domaine. TLS est donc obligatoire en production.

Exemple d'intégration framework-neutral :

```ts
const authHandler = createAuthHttpHandler(authService, {
  allowedOrigins: ["https://app.example.org"],
});
// Le serveur HTTP doit transmettre chaque Request à authHandler.
// Ne jamais exposer directement le service Prisma au navigateur.
```

## Règles de confiance et contexte tenant

1. La connexion identifie l'établissement par son slug et recherche côté serveur une adhésion correspondante.
2. Seules une adhésion `ACTIVE` et une organisation `ACTIVE` permettent d'ouvrir une session.
3. Le navigateur reçoit uniquement un jeton aléatoire opaque. La base conserve son SHA-256, jamais le jeton brut.
4. Après connexion, l'organisation et l'adhésion proviennent exclusivement de la session persistée. Les routes ne prennent jamais un `organizationId` ou un `membershipId` client pour établir le contexte tenant.
5. Chaque consultation de session recharge les statuts de l'adhésion et de l'organisation. Une suspension invalide donc les sessions existantes.
6. Le limiteur de tentatives est obligatoire, partagé entre instances et fail-closed en cas de panne.

Le slug d'établissement est un sélecteur de connexion, pas une autorisation. Le principal retourné par la route session est dérivé de la session validée côté serveur. Les futures routes métier devront établir le contexte tenant dans une transaction serveur après cette validation; elles ne doivent jamais faire confiance à un GUC PostgreSQL fourni par le client.

## Cryptographie et durée de session

- Mots de passe : scrypt avec sel aléatoire de 16 octets et paramètres versionnés dans le hash.
- Session : 256 bits aléatoires, encodés base64url; seule l'empreinte SHA-256 est persistée.
- Durée absolue : 12 heures.
- Expiration après inactivité : 30 minutes.
- Les erreurs de connexion sont génériques pour ne pas révéler l'existence d'un compte.
- Un hash factice est vérifié lorsque l'identité n'existe pas.

## Limites et étapes restantes avant production

- Les handlers login/session/logout sont montés dans les Route Handlers Next.js. La connexion nécessite les variables serveur documentées dans `docs/WEB-APP.md` et HTTPS en production.
- Le limiteur PostgreSQL partagé est monté dans le runtime Next.js : cinq tentatives par clé hachée sur une fenêtre de quinze minutes; la sixième est bloquée. Les erreurs du stockage échouent en mode fermé.
- L'initialisation du premier mot de passe, l'inscription, la vérification d'adresse e-mail, la récupération de compte, le changement de mot de passe et la révocation globale des sessions restent à construire.
- Les tests HTTP couvrent les cookies, l'origine, les limites du corps, la connexion, la session et la déconnexion; des tests d'intégration sur serveur TLS et navigateurs restent nécessaires.
- Le middleware de contexte tenant est raccordé aux routes Campus. Les autres routes métier devront réutiliser ce même middleware et déclarer explicitement leurs permissions.
- Aucune migration n'a été appliquée à une base de production.

## PostgreSQL trust boundary

Le rôle `klarysmart_auth_service` n'a aucun accès direct aux tables; il peut uniquement exécuter les fonctions SQL étroites. Ces fonctions SECURITY DEFINER appartiennent à `klarysmart_auth_definer`, rôle dédié `NOLOGIN`, `NOINHERIT`, non-superutilisateur avec `BYPASSRLS`. Ce propriétaire ne doit jamais être accordé à un rôle de connexion applicatif ni réutilisé par d'autres services. Le service applicatif ne doit pas se connecter avec le propriétaire des migrations.
