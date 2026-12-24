# Cache hors ligne des références de responsables — PR #124

## Périmètre

Cette tranche ajoute un cache local chiffré et en lecture seule du snapshot `guardiansOnly` introduit par la PR #122. Elle ne met pas encore en cache les profils des responsables (nom, téléphone, courriel, adresse) ni les attributs détaillés des relations.

Le cache contient uniquement :
- l'identifiant, la version et la date de mise à jour du responsable ;
- l'identifiant de l'élève actif, l'identifiant du responsable associé, la version et la date de mise à jour du lien.

Le serveur reste l'autorité pour les permissions et l'appartenance à l'établissement. Le snapshot est limité aux responsables rattachés à au moins un élève non supprimé. Les mutations hors ligne, Push, détachements et suppressions ne font pas partie de cette PR.

## Protection locale

- Les références sont chiffrées avec AES-GCM-256 via `LocalDataVault` avant leur écriture IndexedDB.
- La clé est non exportable et réutilise le magasin de clés déjà isolé par organisation et adhésion.
- L'accès en lecture exige un déverrouillage explicite du coffre ; `lockGuardianCache()` retire la clé de session.
- Le remplacement du snapshot est effectué après validation et chiffrement de toutes les lignes, dans une transaction IndexedDB unique. Une réponse invalide ou un téléchargement interrompu ne remplace pas le cache précédent.
- Les profils PII ne sont pas stockés dans ce cache.

## API cliente

`PwaSyncClient` expose :
- `unlockGuardianCache()` et `lockGuardianCache()` ;
- `syncGuardianSnapshot()`, qui exige un snapshot initial et `guardiansReadable === true` ;
- `localGuardianSnapshot()`, qui refuse l'accès lorsque le coffre est verrouillé.

## Limites et étapes suivantes

Cette tranche ne garantit pas une révocation/purge à distance sur un appareil durablement hors ligne. La PR #125 devra intégrer révocation, tombstones et purge contrôlée du cache. L'ajout de profils responsables chiffrés et de détails de relation nécessitera une tranche séparée avec contrôle explicite de la surface API et des permissions. Aucune migration PostgreSQL, modification du Service Worker ou mutation de l'outbox n'est introduite.
