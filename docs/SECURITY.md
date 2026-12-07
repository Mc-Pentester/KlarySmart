# Sécurité et données scolaires

- Isolation stricte par organisation et campus; contrôler l'appartenance côté serveur à chaque requête.
- Ne jamais faire confiance à organizationId fourni par le navigateur sans autorisation vérifiée.
- PostgreSQL RLS activé et FORCE sur les tables tenant-scoped.
- Définir le contexte avec SET LOCAL / set_config(..., true) dans une transaction, jamais avec SET global sur une connexion pool.
- Le rôle runtime n'est ni propriétaire des tables, ni superuser, ni BYPASSRLS.
- Utiliser un rôle séparé pour les migrations.
- Journaliser les accès sensibles, changements de rôles, opérations financières et exports.
- Minimiser les données personnelles; chiffrer les sauvegardes et protéger les clés hors dépôt.
- Prévoir politiques de rétention, export, rectification et suppression conformes aux obligations applicables.
- Les données des mineurs exigent contrôle d'accès strict, audit et divulgation minimale.
