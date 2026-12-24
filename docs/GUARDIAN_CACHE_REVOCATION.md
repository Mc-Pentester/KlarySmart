# Révocation et purge du cache des responsables

## Objectif

Empêcher un appareil révoqué de continuer à utiliser le cache local chiffré des références de responsables après que le serveur a refusé une requête de synchronisation.

## Comportement

- Les routes Push, Pull et Snapshot identifient explicitement un appareil révoqué avec le code `DEVICE_REVOKED`.
- Le client reconnaît uniquement ce code (et non tout refus HTTP 403), verrouille le coffre du cache des responsables et purge ses références.
- Un marqueur local sans donnée personnelle est conservé dans le même magasin IndexedDB pour chaque identifiant d'appareil révoqué. Les marqueurs sont conservés indépendamment : l'enregistrement ou la synchronisation d'un nouvel appareil ne supprime pas les révocations précédentes. Chaque marqueur interdit le déverrouillage, la lecture et le remplacement ultérieurs du cache pour l'appareil concerné.
- Une erreur réseau ne déclenche jamais la purge : un appareil hors ligne ne peut pas connaître une révocation distante tant qu'il ne contacte pas le serveur.

## Limite de sécurité

La révocation distante ne peut pas effacer instantanément les données d'un appareil durablement hors ligne. La purge est exécutée à la première réponse serveur explicite indiquant `DEVICE_REVOKED`. Ce mécanisme ne promet pas l'effacement d'une copie, d'une sauvegarde ou d'un appareil qui ne se reconnecte jamais.

## Périmètre de cette tranche

Cette tranche couvre la détection de révocation, la purge persistante du cache Guardian et la propagation Pull des tombstones de détachement d'une relation élève-responsable. Le client demande les changements Guardian au Pull. Lorsque le cache est déverrouillé sur le même appareil et qu'un snapshot chiffré est initialisé, il applique les tombstones avant de persister le nouveau curseur Pull. Si l'application échoue, le curseur n'avance pas et le lot pourra être rejoué. Un cache verrouillé ou non initialisé n'est pas modifié ; un snapshot complet reste la voie de resynchronisation autoritative. La suppression du profil Guardian lui-même et les mutations métier hors ligne ne sont pas activées ici.

Aucune migration PostgreSQL, modification du Service Worker ou modification de l'outbox n'est introduite.
