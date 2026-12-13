# Gestion complète des responsables légaux

## Principes
- Le registre des responsables est centralisé par organisation; une fiche Guardian peut être liée à plusieurs élèves de la même organisation.
- Les informations d'identité et de contact appartiennent à Guardian.
- Le lien StudentGuardian porte toutes les informations qui dépendent de l'enfant: relation, responsabilité légale, garde, autorisation de récupération et rôle de contact d'urgence.
- Aucune catégorie de parenté, de niveau scolaire, de pays ou de langue n'est imposée par le système. La relation reste un libellé libre et internationalisable.
- Les informations de profil complémentaires sont facultatives et limitées au nécessaire.
- Les autorisations sont indépendantes: être responsable légal ne signifie pas automatiquement avoir la garde ou être autorisé à récupérer l'enfant.
- Les changements de droits et les rattachements doivent être contrôlés par les permissions de l'établissement et journalisés.
- Le portail familial ne donne accès qu'aux élèves explicitement rattachés au compte et ne doit pas interpréter les autorisations de récupération comme une autorisation de consultation.

## Données ajoutées dans la première étape
### Profil partagé Guardian
- Adresse structurée facultative: lignes d'adresse, ville, région, code postal et code pays ISO alpha-2.
- Profession facultative.
- Langue préférée facultative (code de langue BCP 47).
- Index tenant-scoped pour recherche par téléphone et courriel.

### Autorisations propres à chaque élève
- `relationship`: libellé libre jusqu'à 80 caractères.
- `isLegalGuardian`: responsabilité légale déclarée/confirmée par l'établissement.
- `hasCustody`: garde reconnue dans le dossier de cet élève.
- `canPickup`: autorisation de récupérer cet élève.
- `isEmergencyContact` et `emergencyPriority`: ordre facultatif des contacts d'urgence.

## Étapes de réalisation
1. Modèle de données additif et migration non destructive (étape en cours).
2. Registre central: recherche, création, consultation et modification des fiches, avec rattachement d'un responsable existant à un autre élève.
3. Gestion des liens par élève: relation, responsable principal, garde, autorité légale, récupération et contacts d'urgence.
4. Interface dans le dossier élève et écran de registre central.
5. Audit des changements, contrôles de permissions et tests d'isolation inter-organisation.
6. Compatibilité et vérification du portail familial; aucune extension implicite des droits d'accès.
7. CI, revue de sécurité et validation avant fusion.

## Garanties de migration
- Les colonnes ajoutées à Guardian sont nullable.
- Les nouveaux indicateurs StudentGuardian ont une valeur par défaut false.
- Aucune ligne existante n'est supprimée ni fusionnée automatiquement.
- Aucun rapprochement automatique de responsables sur le seul nom, téléphone ou courriel: les doublons seront proposés à un opérateur pour vérification, jamais fusionnés silencieusement.
- Aucune migration n'est exécutée sur une base de production par ce changement.
