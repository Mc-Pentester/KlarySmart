# Phase 12 — Moteur de file hors ligne et reprise

## Objectif de cette livraison

Construire la première brique exécutable du moteur de synchronisation côté client, sans autoriser de mutation métier générique côté serveur.

## File locale persistante

- IndexedDB conserve les opérations en attente entre les rechargements et redémarrages du navigateur.
- Chaque opération possède une clé d'idempotence, un agrégat, une séquence et une version de base.
- La taille du payload est plafonnée à 64 Kio; le lot d'envoi est plafonné à 50 opérations.
- Une opération acceptée est supprimée de la file.
- Une erreur transitoire déclenche une reprise exponentielle plafonnée à cinq minutes.
- Un conflit métier bloque l'opération et empêche son rejeu automatique.
- Une seule première opération en attente par agrégat peut être envoyée à la fois; cela préserve l'ordre causal.
- Un bail protège contre le rejeu simultané et permet la reprise après expiration du bail.

## Limites de sécurité et de périmètre

- Le module de file est une primitive client; aucun écran métier ne doit y placer des données avant qu'un adaptateur de domaine validé soit livré.
- L'API serveur de push/pull n'est pas encore activée dans cette livraison. Les identifiants d'organisation, utilisateur, adhésion et appareil devront être dérivés exclusivement de la session et de l'appareil enregistré.
- Les opérations concernant les paiements, notes, présences et permissions nécessitent des adaptateurs dédiés, une validation de version et une piste d'audit. Aucun « dernier timestamp gagnant ».
- IndexedDB n'est pas un coffre-fort contre un navigateur compromis. Les données sensibles doivent être chiffrées avant d'être ajoutées à la file; cette primitive ne doit pas être branchée directement sur des payloads sensibles.
- Aucun changement de production, aucune activation cloud et aucune migration de production.

## Étapes restantes de la phase 12

1. Chiffrement des payloads locaux avec gestion du cycle de vie des clés d'appareil.
2. API push authentifiée, tenant-scoped, idempotente et limitée aux adaptateurs métiers explicitement autorisés.
3. Journal de changements et API pull avec curseurs opaques sans saut.
4. Résolution humaine et auditée des conflits par domaine.
5. Tests PostgreSQL concurrents et tests navigateur réels (mode avion, redémarrage, reprise).
6. Intégration UI progressive derrière un indicateur de fonctionnalité désactivé par défaut.
