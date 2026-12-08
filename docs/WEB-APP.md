# Interface web KlarySmart

## Première couche
- Application Next.js App Router, identité visuelle et navigation responsive.
- Tableau de bord sans chiffres ni opérations fictifs.
- Points d'entrée des modules scolaires.

## Intégration serveur
- Les routes Next.js montent le handler d'authentification existant.
- Le runtime utilise deux connexions séparées : `DATABASE_URL` pour le rôle runtime tenant et `AUTH_DATABASE_URL` pour le rôle `klarysmart_auth_service`.
- `AUTH_ALLOWED_ORIGINS` contient une liste séparée par des virgules d'origines exactes HTTPS (localhost accepté en développement).
- Le limiteur PostgreSQL partagé bloque après cinq tentatives par fenêtre de quinze minutes, avec incrément atomique et comportement fail-closed.
- Les routes Campus exposent GET/POST/PATCH en réutilisant le middleware tenant et les permissions serveur existantes.
- La page de connexion utilise le cookie de session HttpOnly; le jeton brut n'est jamais remis au navigateur.
- Le tableau de bord et les pages modules exigent une session serveur valide.

- La barre latérale propose une déconnexion same-origin qui révoque la session côté serveur et expire le cookie.

## Configuration serveur obligatoire
- `DATABASE_URL` : connexion du rôle runtime non privilégié.
- `AUTH_DATABASE_URL` : connexion dédiée au rôle `klarysmart_auth_service`, distincte du rôle propriétaire des migrations.
- `AUTH_ALLOWED_ORIGINS` : origines exactes autorisées, sans chemin ni slash final.

Le runtime est initialisé à la première requête et échoue explicitement si une variable obligatoire manque. En production, HTTPS est obligatoire car le cookie utilise le préfixe `__Host-` et l'attribut `Secure`.

## Limites
- Les permissions du catalogue doivent être attribuées explicitement aux rôles avant que les opérations Campus soient autorisées.
- Les modules élèves, présences, notes et finances restent à construire.
- Le limiteur supprime opportunément jusqu'à 1 000 clés inactives depuis 24 heures à l'occasion des connexions, avec verrou consultatif PostgreSQL pour éviter les nettoyages concurrents; aucun ordonnanceur externe n'est requis.
- Aucun déploiement ni migration de production n'est effectué.
