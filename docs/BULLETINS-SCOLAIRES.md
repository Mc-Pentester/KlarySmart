# Bulletins scolaires — phase de réalisation

## Objectif
Produire un bulletin individuel par élève et période à partir des seules évaluations publiées, puis conserver une copie officielle immuable du contenu remis à la famille.

## Règles métier
- Un bulletin est rattaché à une inscription, une année scolaire et une période, dans le même établissement.
- Les moyennes par matière sont normalisées sur 20 et pondérées par le coefficient des évaluations publiées.
- La moyenne générale est pondérée par les coefficients des évaluations publiées, sans inventer de note pour une matière sans résultat.
- Les évaluations brouillon sont exclues.
- Le classement est calculé dans la classe et la même période, avec rang ex æquo pour les moyennes identiques. Il ne sera affiché que si l'établissement le décide dans une évolution ultérieure; aucun classement implicite dans la première version.
- Les appréciations par matière proviennent des commentaires déjà enregistrés sur les notes; une appréciation générale sera saisie par l'administration au moment de l'émission.
- L'émission fige identité, classe, année, période, matières, moyennes, moyenne générale, absences disponibles et appréciation dans un instantané JSON.
- Un bulletin émis n'est jamais recalculé silencieusement. Son instantané ne peut pas être modifié ni supprimé. L'annulation motivée et auditée sera ajoutée dans une évolution dédiée.
- Isolation stricte par établissement, permissions dédiées et validation des inscriptions actives.

## Livrables
1. Modèle et migration PostgreSQL/RLS pour les instantanés immuables.
2. Services métier et API tenant-scoped pour prévisualiser, émettre, consulter et annuler explicitement.
3. Interface de sélection classe/année/période, prévisualisation, appréciation et consultation des bulletins.
4. Vue imprimable propre au format A4; l'impression navigateur permet l'export PDF sans dépendance ou faux fichier généré.
5. Tests métier, intégrité SQL, isolation tenant, permissions, immutabilité et CI.

## Hors périmètre de cette phase
- Déploiement ou migration de base en production.
- Envoi par e-mail/WhatsApp.
- Classement publié automatiquement.
- Signature ou cachet numérique.
