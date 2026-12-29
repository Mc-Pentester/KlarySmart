# Synchronisation hors ligne des notes et évaluations

## État de la réalisation

La PR ajoute la fondation serveur et le premier parcours client de synchronisation des notes. Le type `assessment` n'est annoncé au Pull que par un client qui envoie explicitement la capacité `assessmentGrades`. Un ancien client ne reçoit donc pas une entité qu'il ne sait pas appliquer et son curseur reste bloqué devant ce changement.

### Serveur

- `Assessment` et `Grade` possèdent une version monotone.
- La création, la sauvegarde complète des notes et la publication journalisent un snapshot transactionnel.
- Le snapshot ne contient pas de noms, prénoms ni codes d'élèves; il utilise les identifiants d'inscription.
- Le worker accepte `CREATE` pour une nouvelle évaluation brouillon (`baseVersion = 0`, séquence 1) et `UPDATE` pour un agrégat existant en brouillon.
- La création vérifie l'identité de l'acteur, la classe et l'année actives, l'affectation de la matière, les champs et la permission `assessment.create`.
- La mise à jour vérifie `baseVersion`, le barème, l'ensemble exact des inscriptions actives et les permissions `grade.create` et `grade.update`.
- Le Pull et le snapshot dédié exigent `assessment.read` et `grade.read`.

### Client

- Un magasin IndexedDB `assessments` version 10 conserve les agrégats chiffrés.
- Le snapshot initial et les changements Pull sont validés avant écriture; le curseur n'avance pas si un agrégat est invalide.
- La création locale vérifie le catalogue synchronisé, l'année active, l'affectation de la matière et les champs, puis ajoute une opération `CREATE` idempotente à l'outbox chiffrée.
- La saisie locale vérifie le brouillon, le roster actif et le barème, puis ajoute une opération `UPDATE` versionnée à l'outbox chiffrée.
- Les états `PENDING`, `SYNCED` et `CONFLICT` sont conservés. Un conflit ne se rejoue pas automatiquement; sa résolution recharge le snapshot serveur.
- L’écran de saisie des notes lit les évaluations, élèves et notes depuis le cache en cas de perte réseau. La création hors ligne et les sauvegardes de notes passent par l’outbox; la publication reste en ligne et attend la synchronisation complète.

## Limites restantes avant activation complète

- Le test PostgreSQL réel du worker exerce des mises à jour versionnées depuis deux appareils et vérifie le journal agrégé ainsi que l’absence de retraitement d’une opération terminée. Les refus de permissions et conflits de séquence HTTP restent à couvrir en intégration.
- Tester la perte réseau et la reconnexion avec le worker réel et le client IndexedDB dans un navigateur.
- Effectuer un parcours navigateur réel (mobile et bureau) : initialisation du snapshot, perte réseau, saisie hors ligne, reconnexion, résolution d’un conflit et publication après synchronisation.
- Vérifier les migrations sur une base de test isolée. La migration additive n'est pas appliquée à la base utilisateur.

## Sécurité et compatibilité

La migration est additive. Aucun déploiement ni changement de schéma n'est appliqué à la base utilisateur depuis cette PR. L'activation du client dépend des permissions de lecture et des snapshots autorisés. Les opérations de publication restent en ligne et contrôlées par le serveur; le Push hors ligne ne peut pas publier une évaluation.
