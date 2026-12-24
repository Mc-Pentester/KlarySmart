# Révocation et purge du cache des responsables

## Objectif

Empêcher un appareil révoqué de continuer à utiliser le cache local chiffré des références de responsables après que le serveur a refusé une requête de synchronisation.

## Comportement

- Les routes Push, Pull et Snapshot identifient explicitement un appareil révoqué avec le code `DEVICE_REVOKED`.
- Le client reconnaît uniquement ce code (et non tout refus HTTP 403), verrouille le coffre du cache des responsables et purge ses références.
- Un marqueur local sans donnée personnelle est conservé dans le même magasin IndexedDB, associé à l'identifiant de l'appareil révoqué. Il interdit le déverrouillage, la lecture et le remplacement ultérieurs de ce cache pour cet appareil, sans bloquer un nouvel appareil enregistré dans le même navigateur.
- Une erreur réseau ne déclenche jamais la purge : un appareil hors ligne ne peut pas connaître une révocation distante tant qu'il ne contacte pas le serveur.

## Limite de sécurité

La révocation distante ne peut pas effacer instantanément les données d'un appareil durablement hors ligne. La purge est exécutée à la première réponse serveur explicite indiquant `DEVICE_REVOKED`. Ce mécanisme ne promet pas l'effacement d'une copie, d'une sauvegarde ou d'un appareil qui ne se reconnecte jamais.

## Périmètre de cette tranche

Cette tranche porte sur la détection de révocation et la purge persistante du cache Guardian. Les tombstones métier pour le détachement/suppression d'un responsable ou d'un lien élève-responsable doivent être livrés dans une tranche distincte avant d'autoriser la synchronisation incrémentale de ces suppressions. Aucune mutation métier hors ligne n'est activée ici.

Aucune migration PostgreSQL, modification du Service Worker ou modification de l'outbox n'est introduite.
