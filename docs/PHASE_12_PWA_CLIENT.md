# Phase 12 — client PWA de synchronisation

## Parcours client

Le client PWA utilise les routes same-origin déjà livrées par les PR précédentes :

1. Enregistrer l'appareil WEB via `POST /api/school/sync/devices` et conserver l'identifiant local de l'appareil.
2. Lors du premier démarrage, demander `POST /api/school/sync/snapshot`, installer le snapshot initial puis mémoriser son curseur.
3. Envoyer les opérations de l'outbox chiffrée vers `POST /api/school/sync/push`. Une réponse 202 signifie que l'opération est durablement mise en file côté serveur, pas encore appliquée au modèle métier.
4. Lire `POST /api/school/sync/pull` jusqu'à épuisement des pages et appliquer les changements/tombstones avant de persister le curseur de chaque page.

## Stockage local et confidentialité

- La file outbox reste chiffrée AES-GCM avec clé non exportable IndexedDB.
- La réplique locale des élèves est chiffrée avec la même clé d'appareil ; les tombstones suppriment la ligne locale sans conserver les données personnelles.
- Les données API, pages authentifiées et réponses contenant des données d'établissement ne sont jamais ajoutées au cache Service Worker.
- Le schéma IndexedDB partagé passe à la version 4. La migration ajoute les stores `students` et `sync-meta` sans supprimer l'outbox existante.

## Déclenchement

`startPwaSync` exécute une synchronisation au démarrage du client et à l'événement navigateur `online`. L'appel reste soumis à la session authentifiée de l'utilisateur. Aucune synchronisation anonyme ou contournement d'authentification n'est prévu.

## Limites connues

- Le snapshot serveur est actuellement limité à 5 000 élèves. Les établissements dépassant cette limite doivent attendre la pagination du snapshot avant d'activer la réplication initiale.
- Le service worker ne tente pas de pousser des données privées en arrière-plan : le navigateur peut suspendre une PWA et les cookies/session peuvent expirer. La synchronisation reprend quand l'application est ouverte et authentifiée.
- Le moteur client et son déclencheur sont raccordés au registre des élèves : les formulaires de création et de modification alimentent l'outbox chiffrée et mettent à jour la réplique locale.
- Le travail hors ligne suppose que l'utilisateur a déjà ouvert l'application en ligne, établi sa session et terminé le snapshot initial sur cet appareil. Un premier démarrage entièrement hors ligne n'est pas pris en charge.
- La liste hors ligne est filtrée et paginée à partir de la réplique locale ; les données de campus et les autres modules métier ne sont pas encore répliqués par ce lot.
- Les opérations acceptées par Push restent en attente du worker serveur. L'acceptation HTTP 202 ne confirme pas l'application métier ; le client conserve les versions attendues et relance Pull avec un délai progressif jusqu'à observation du changement dans le journal.


## Correctifs de revue fonctionnelle

- Le bootstrap vérifie la session via `/api/auth/session` avant de créer le client de synchronisation.
- Les bases IndexedDB de la réplique, de l'outbox et des clés AES-GCM sont séparées par établissement et adhésion. Un changement de compte ne réutilise donc pas l'état local d'un autre contexte.
- Les synchronisations d'un même établissement/adhésion sont sérialisées entre onglets via Web Locks. Si l'API Web Locks n'est pas disponible, le client échoue de manière sûre au lieu d'autoriser des écritures concurrentes.
- La session est revérifiée au changement de route et au retour au premier plan. Les applications d'authentification peuvent aussi émettre l'événement `klarysmart:auth-changed` après connexion/déconnexion sans navigation.
- Une réponse Push HTTP 202 signifie que le serveur a durablement mis l'opération en file, pas que le worker l'a appliquée. Le client expose séparément les opérations bloquées et les tentatives différées.
- Les formulaires des élèves sont raccordés à l'outbox ; les autres modules métier ne sont pas déclarés hors ligne par ce correctif.


### Interprétation des états affichés

- `queued` : le serveur a répondu HTTP 202 et a accepté les opérations dans sa file durable ; cela ne confirme pas encore leur application métier par le worker.
- `pending` : des tentatives doivent être reprises ou la pagination Pull doit continuer.
- `blocked` : une ou plusieurs opérations nécessitent une résolution.
- `synced` : l'échange client courant est terminé et ne signale pas de travail local en attente ; l'état ne constitue pas une preuve de traitement asynchrone serveur.


## Compléments du lot correctif suivant

- L'état de synchronisation est visible dans l'interface, avec une annonce accessible et des états visuels distincts (normal, en attente, bloqué ou erreur).
- Si un autre onglet détient le verrou Web Locks, le client conserve l'état en attente et réessaie avec un délai progressif plafonné à 30 secondes. La synchronisation reste exclusive au contexte établissement/adhésion.
- Un test automatisé vérifie qu'une tentative refusée faute de verrou reprend lorsque celui-ci devient disponible.


## Intégration des formulaires élèves — correctif

- Les créations et modifications du registre passent par `PwaSyncClient.enqueueStudentMutation`, avec une clé d'idempotence, un numéro de séquence et une version de base explicites.
- La mutation est chiffrée dans l'outbox IndexedDB et la réplique locale chiffrée est mise à jour immédiatement.
- La lecture du registre expose désormais `syncVersion`, nécessaire pour construire une opération UPDATE avec compare-and-swap.
- Le composant du registre utilise le même Web Lock établissement/adhésion lors de l'initialisation afin d'éviter une course avec le bootstrap global PWA.
- Le bootstrap PWA revérifie la session au retour de l'événement navigateur `online`, puis relance le client authentifié.
- Après un Push accepté, le client conserve les identifiants/version attendus et répète Pull avec un délai progressif plafonné à 30 secondes jusqu'à observer la mutation traitée par le worker. Un traitement serveur en échec reste signalé comme en attente, pas comme synchronisé.
- Le démarrage à froid hors ligne, la réplication des autres modules et les tests E2E navigateur réels restent hors de ce lot.
