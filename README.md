# KlarySmart

Plateforme intelligente de gestion et de pilotage des établissements scolaires.

## Principes
- Mobile-first, local-first, cloud-optional.
- Serveur d'établissement Windows ou Linux configurable.
- Client web responsive, socle PWA à venir.
- PostgreSQL comme source de vérité opérationnelle locale en mode hybride.
- Cloud facultatif pour sauvegardes, synchronisation et accès distant.
- Isolation multi-écoles / multi-campus / multi-pays.
- Sécurité renforcée pour les données scolaires et celles des mineurs.

## État du produit
Le dépôt contient le socle de sécurité, l'authentification, le contrôle des permissions et les premiers handlers Campus. La première couche d'interface Next.js est en cours de construction : tableau de bord sans données fictives, navigation responsive et points d'entrée des modules.

L'interface n'est pas encore prête pour une utilisation de production : les routes HTTP, la connexion des services métier, la protection des pages et les parcours de saisie doivent être finalisés et validés.

Voir docs/ARCHITECTURE.md, docs/SECURITY.md et docs/WEB-APP.md.
