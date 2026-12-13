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

## État d'implémentation
1. Modèle de données additif et migration non destructive: implémentés; migration vérifiée par la CI sur une base isolée.
2. Registre central: recherche, création, consultation, modification et rattachement d'un responsable existant à un autre élève: implémentés.
3. Gestion des liens par élève: relation libre, responsable principal, garde, autorité légale, récupération et contacts d'urgence: implémentés.
4. Interface dans le dossier élève et écran de registre central: implémentés.
5. Audit des changements, contrôles de permissions et tests automatisés d'isolation inter-organisation: implémentés et couverts par la CI.
6. Portail familial: les enfants accessibles sont déterminés par les liens explicites ParentPortalLink + StudentGuardian; un rattachement dans le registre ne crée pas de compte ni de lien portail.
7. CI post-fusion: réussie sur le commit de fusion.

## Validation d'acceptation restante
- Vérifier dans l'interface les parcours de création, recherche, modification et rattachement de responsables.
- Vérifier plusieurs responsables pour un même élève et un même responsable partagé entre frères/sœurs.
- Vérifier séparément les indicateurs d'autorité légale, de garde, de récupération et d'urgence.
- Vérifier la révocation du lien portail et l'absence d'accès aux élèves non explicitement liés.
- Vérifier les rôles autorisés/interdits et l'isolation entre deux établissements.
- Vérifier l'affichage responsive sur téléphone et ordinateur.

La validation d'acceptation n'est pas réputée terminée sur la seule base de la CI.

## Garanties de migration
- Les colonnes ajoutées à Guardian sont nullable.
- Les nouveaux indicateurs StudentGuardian ont une valeur par défaut false.
- Aucune ligne existante n'est supprimée ni fusionnée automatiquement.
- Aucun rapprochement automatique de responsables sur le seul nom, téléphone ou courriel: les doublons seront proposés à un opérateur pour vérification, jamais fusionnés silencieusement.
- Aucune migration n'est exécutée sur une base de production par ce changement.
