# Phase 7 — Portail parents et élèves

## Objectif
Livrer un espace web mobile-first permettant aux parents/tuteurs et aux élèves autorisés de consulter leurs propres informations scolaires, sans accès au back-office de l'établissement ni aux dossiers d'autres familles.

## Périmètre fonctionnel

### 7.1 — Identité et rattachement sécurisé
- Associer un compte utilisateur existant à une fiche de responsable légal.
- Prévoir une procédure d'activation contrôlée par l'établissement; ne jamais rattacher automatiquement un compte sur la seule base d'un nom ou d'un numéro de téléphone.
- Gérer les familles avec plusieurs enfants et les enfants avec plusieurs responsables.
- Journaliser les rattachements, changements et révocations.
- Aucun compte parent ne doit hériter des permissions de direction ou du personnel.

### 7.2 — Espace parent
- Tableau de bord regroupant les enfants explicitement rattachés au compte.
- Fiche de chaque enfant: identité scolaire, classe et année scolaire active.
- Historique des présences et absences avec dates et statuts.
- Consultation des notes publiées et des bulletins émis uniquement.
- Emploi du temps de la classe, en lecture seule.
- Situation financière: factures, montants payés, soldes et reçus; aucun paiement ni modification comptable dans le portail lors de cette phase.
- États vides explicites lorsqu'une donnée n'est pas encore publiée.

### 7.3 — Espace élève
- Vue personnelle en lecture seule, activable uniquement après une association explicite et vérifiée par l'établissement.
- Table `StudentPortalLink` distincte du rattachement parent, avec activation/révocation auditée et membership actif du même établissement.
- Accès limité à un seul dossier élève, ses résultats publiés, ses présences, ses bulletins émis et son emploi du temps.
- Pas d'accès aux données des frères/sœurs ni aux données financières familiales.
- En cas de rattachements multiples au même compte, l'accès échoue de manière fermée jusqu'à correction administrative.

### 7.4 — Sécurité et confidentialité
- Chaque requête est authentifiée côté serveur et limitée à l'utilisateur connecté.
- Filtrage systématique par organisation ET par relation responsable-élève; un identifiant fourni par le navigateur ne suffit jamais à autoriser l'accès.
- Les résultats non publiés, les notes en brouillon et les données d'autres élèves ne sont jamais exposés.
- Réponses privées avec Cache-Control: no-store; validation d'origine pour les mutations.
- Tests d'isolation inter-familles, inter-élèves et inter-établissements.
- Aucune donnée personnelle sensible inutile dans les réponses ou journaux.

## Ordre de réalisation
1. Modèle de rattachement de compte et workflow d'activation/révocation.
2. API parent en lecture seule et tests d'isolation.
3. Tableau de bord parent mobile-first et sélection multi-enfants.
4. Présences, résultats publiés, bulletins, emploi du temps.
5. Factures, paiements enregistrés et reçus en lecture seule.
6. Accès élève personnel, après vérification du modèle d'identité.
7. Revue sécurité, tests métier et CI avant fusion.

## Hors périmètre
- Messagerie, notifications et annonces: Phase 8.
- Paie et gestion du personnel: Phase 9.
- Encaissement en ligne et passerelle de paiement: ne pas simuler; fera l'objet d'une décision dédiée.
- Exécution de migrations sur une base de production: nécessite une autorisation distincte.

## Critères de sortie
- Aucun parent ne peut consulter un élève non rattaché, même en modifiant les URLs ou paramètres.
- Les données académiques non publiées ne sont pas visibles.
- Les données financières affichent les devises séparément.
- Les tests de permissions, d'isolation tenant et les parcours E2E sont verts.
- La phase n'est déclarée terminée qu'après revue, fusion et validation opérationnelle.
