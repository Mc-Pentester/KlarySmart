# Fondation de synchronisation des notes et évaluations

## Étape 1 — Versionnage et journal serveur

Cette étape ajoute une version monotone à `Assessment` et `Grade`. Une évaluation constitue l'agrégat de réplication : une sauvegarde complète de la classe incrémente sa version et met à jour les versions de ses notes dans la même transaction. La publication verrouille également l'agrégat, incrémente sa version et est journalisée.

Le journal `SyncChange` contient une photographie cohérente de l'évaluation et de ses notes, sans noms, prénoms ni codes d'élèves. Les identifiants d'inscription servent de clés de liaison. L'écriture métier, l'opération de réplication et le changement sont atomiques dans la transaction tenant.

## Compatibilité et déploiement

Le type d'entité `assessment` reste volontairement non consommé par les anciens clients de synchronisation. Le mécanisme de pull existant bloque le curseur devant une entité inconnue au lieu de sauter le changement. Il faut intégrer dans une étape ultérieure le snapshot, le pull, le traitement push côté worker et le client IndexedDB avant d'activer la réplication hors ligne des notes.

La migration est additive et n'est pas appliquée automatiquement à la base utilisateur. Sauvegarde, application contrôlée et vérification restent nécessaires.

## Étapes suivantes

1. Ajouter la lecture autorisée des agrégats d'évaluation dans snapshot et pull.
2. Ajouter le traitement push idempotent, avec contrôle strict de `baseVersion`, état brouillon et roster actif.
3. Ajouter le store IndexedDB chiffré et les opérations d'outbox pour les évaluations.
4. Ajouter la fusion de snapshot et les états `PENDING`, `SYNCED`, `CONFLICT`.
5. Tester les conflits multi-appareils, la perte réseau, la reconnexion, la publication et les permissions sur PostgreSQL réel.
