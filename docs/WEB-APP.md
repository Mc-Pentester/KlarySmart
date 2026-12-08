# Interface web KlarySmart — première étape

## Inclus
- Application Next.js App Router avec identité visuelle KlarySmart.
- Navigation responsive desktop/mobile.
- Tableau de bord sans données fictives : les indicateurs restent vides tant que les services ne sont pas connectés.
- Points d'entrée pour élèves, présences, notes, finances, campus et paramètres.
- En-têtes de sécurité HTTP de base.

## Limites explicites
Cette PR est la fondation de l'interface, pas encore une application métier prête pour la production :
- Les routes d'authentification framework-neutral existantes ne sont pas encore montées dans Next.js.
- Les handlers Campus ne sont pas encore exposés comme routes HTTP Next.js.
- Les modules métier affichent un état de raccordement, sans CRUD ni données simulées.
- Les permissions du catalogue ne sont pas encore attribuées aux rôles.
- Aucun déploiement ni migration de base de données de production n'est effectué.

## Prochaines étapes
1. Monter l'authentification existante dans des Route Handlers Next.js avec des connexions PostgreSQL dédiées.
2. Protéger les pages privées et établir le contexte tenant côté serveur.
3. Exposer les API Campus puis construire le premier CRUD réel.
4. Ajouter les modèles et services métier élèves, inscriptions, présences, notes et finances.
5. Remplacer les états vides du tableau de bord par des agrégats tenant-scoped et autorisés.
6. Ajouter PWA, IndexedDB et synchronisation locale après stabilisation des API.
