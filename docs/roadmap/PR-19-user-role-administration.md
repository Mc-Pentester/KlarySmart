# PR #19 — Administration des utilisateurs, rôles et permissions

## Objectif

Livrer une administration d'accès réellement utilisable par chaque établissement, avant d'ouvrir les modules de présence, de notes et de finances.

## Contexte technique vérifié

- Le catalogue global des permissions contient 65 clés stables et demeure en lecture seule pour les établissements.
- Les autorisations sont résolues côté serveur depuis `MembershipRole → Role → RolePermission → Permission` dans la transaction tenant.
- Les modèles `User`, `Membership`, `Role`, `RolePermission` et `MembershipRole` existent déjà.
- Aucun rôle administratif initial n'est attribué automatiquement aujourd'hui; ce bootstrap doit être défini explicitement.
- L'authentification actuelle ne fournit pas encore un parcours complet et vérifié d'invitation / activation / définition initiale du mot de passe. Ne pas inventer de lien d'activation ni exposer de jeton dans une réponse.

## Périmètre proposé

1. Définir et provisionner de façon sûre le rôle initial **Direction** pour un établissement, avec un ensemble explicite et minimal de permissions nécessaires à l'administration.
2. Garantir qu'un établissement ne peut ni modifier le catalogue global, ni lire ou affecter les rôles d'un autre établissement.
3. Fournir les API tenant-scoped pour consulter les membres, créer/modifier les rôles locaux et gérer leurs permissions.
4. Permettre l'affectation et le retrait d'un rôle à un membre avec contrôle des permissions `user.*` et `role.*`.
5. Empêcher l'auto-révocation du dernier administrateur effectif et toute escalade de privilèges par modification du client.
6. Ajouter une interface responsive de gestion des utilisateurs, rôles et droits, sans données fictives.
7. Ajouter des tests unitaires et PostgreSQL couvrant les frontières multi-tenant, les droits insuffisants, l'attribution initiale et les cas de dernier administrateur.

## Décisions de sécurité non négociables

- Le tenant provient exclusivement de la session authentifiée.
- Toutes les lectures et mutations passent par le contexte tenant transactionnel et les contrôles serveur.
- Les permissions acceptées sont uniquement des clés existant dans le catalogue global; aucun droit libre ou wildcard.
- Les rôles globaux et les permissions globales restent non modifiables par les administrateurs d'école.
- Une école ne reçoit aucun rôle ou droit implicite par simple création d'un compte.
- Les opérations sensibles sont journalisées.
- Aucun jeton d'invitation ou de réinitialisation n'est retourné dans une réponse API ou écrit dans les logs.
- Aucun déploiement ni migration de production n'est déclenché par cette PR.

## Dépendance / limite à traiter

Le parcours d'invitation et d'activation dépend d'un canal e-mail vérifié et d'un mécanisme à usage unique. Tant que ce canal n'est pas configuré, la PR doit livrer la gestion des membres déjà provisionnés et exposer clairement l'état non disponible de l'invitation; elle ne doit pas simuler l'envoi d'e-mails.

## Validation attendue

- `prisma validate`
- TypeScript strict
- Tests d'authentification et d'autorisation
- Tests PostgreSQL des migrations, RLS et privilèges runtime
- Build Next.js
- `git diff --check`

## Checklist

- [ ] Rôle initial Direction et stratégie de bootstrap définis
- [ ] API membres et rôles tenant-scoped
- [ ] Attribution explicite de permissions
- [ ] UI responsive sans données fictives
- [ ] Protection contre la perte du dernier administrateur
- [ ] Tests multi-tenant et anti-escalade
- [ ] CI verte et revue technique indépendante
