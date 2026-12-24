# Fondation du coffre local — PR #123

## Objectif

Introduire une frontière applicative de verrouillage autour de la clé AES locale, sans activer de nouveau cache métier et sans modifier les flux Push/Pull existants.

## Ce qui est livré

- `LocalDataVault` réutilise le stockage de clé d'appareil existant et le chiffrement AES-GCM-256 déjà utilisé par la file de synchronisation.
- Le déverrouillage est explicite ; aucune opération de chiffrement/déchiffrement n'est autorisée avant ce déverrouillage.
- `lock()` retire immédiatement la référence à la clé de la session en mémoire.
- Une expiration d'inactivité est vérifiée à chaque accès (5 minutes par défaut), sans minuterie en arrière-plan qui pourrait être suspendue par le navigateur.
- `purgeDeviceKey()` verrouille la session puis détruit la clé persistée ; les anciens contenus chiffrés deviennent irrécupérables avec cette clé.
- Tests couvrant verrouillage, expiration, chiffrement, intégrité et purge.

## Limites de sécurité explicites

- Il s'agit d'une barrière de session côté application, pas d'une authentification utilisateur supplémentaire ni d'un verrouillage matériel du système d'exploitation.
- La clé d'appareil existante est une clé Web Crypto non exportable stockée dans IndexedDB. Un script malveillant exécuté dans la même origine pourrait potentiellement demander au navigateur d'utiliser cette clé ; la protection contre une compromission XSS dépend aussi de la sécurité de l'application.
- La suppression de la clé est irréversible pour les données chiffrées avec cette clé. Elle ne doit être appelée qu'après confirmation explicite d'une purge.
- Cette PR ne purge pas les magasins métier IndexedDB, ne met pas en cache les responsables légaux, n'ajoute aucune mutation offline et ne change ni le Service Worker, ni l'outbox, ni les curseurs de synchronisation.
- Le cache existant des élèves et la synchronisation déjà déployée restent hors du périmètre de cette PR.

## Étapes suivantes

1. Ajouter un parcours utilisateur de déverrouillage lié à une authentification appropriée et une stratégie de récupération contrôlée.
2. Définir un mécanisme de révocation et de purge des données locales par magasin, avec tombstones.
3. Seulement ensuite, activer le snapshot chiffré des responsables légaux.

## Validation requise

Exécuter la CI complète sur GitHub. Avant tout déploiement, tester sur les navigateurs et appareils cibles le verrouillage, la fermeture/réouverture, l'expiration et la purge. Aucune migration PostgreSQL n'est requise par cette tranche.
