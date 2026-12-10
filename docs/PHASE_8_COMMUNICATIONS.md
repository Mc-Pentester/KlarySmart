# Phase 8 — Communication et notifications

## Fonctionnalités livrées dans cette PR
1. Annonces : brouillons, modification par l'auteur, publication, archivage, expiration et audiences familles/parents/élèves.
2. Boîte de notifications : centre parent/élève, compteur non lu, lecture et marquage comme lu.
3. Événements automatiques transactionnels : absences, publication d'évaluations et émission de bulletins; notifications dédupliquées pour les comptes parent/élève actifs.
4. Préférences personnelles : activation/désactivation par annonces, présence, résultats, finances et système, limitées à l'utilisateur et à l'établissement actifs.
5. Interface établissement : création de brouillons, ciblage parents/élèves, publication et archivage avec confirmation et compteur de notifications.
6. Fonctionnement local-first : aucun faux envoi email/SMS/push ou fournisseur externe simulé.

## Sécurité
- Authentification serveur, contexte tenant issu de la session, réponses no-store.
- Destinataires vérifiés via liens parent/élève et adhésion active.
- Notifications et préférences protégées par RLS et accès du titulaire.
- Aucune intégration externe n'est simulée.

## Migrations
- 20261213000100_communications_foundation
- 20261213000200_communications_permissions
- 20261213000300_notification_recipient_rls
- 20261213000400_communications_event_notifications
- 20261213000500_notification_preferences

## Validation et limites
La CI valide les migrations, permissions, isolation tenant, API et compilation. Aucune migration de production ni aucun déploiement n'est effectué.
La messagerie privée parent–établissement et les fournisseurs externes restent à finaliser. La validation des parcours d'annonce par rôle et les tests de bout en bout restent nécessaires.


## Messagerie privée parents–établissement

- Conversations privées initiées depuis le portail parent; le parent ne choisit jamais un destinataire arbitraire.
- Les conversations et messages sont cloisonnés par établissement et rattachés au compte parent via un lien de portail actif.
- Les réponses de l’établissement sont réservées aux permissions `message.read` et `message.reply`; elles créent une notification dans la boîte du parent.
- Les échanges sont conservés dans l’application; aucun fournisseur e-mail/SMS/push externe n’est simulé.
- API parent: `/api/portal/messages`; API établissement: `/api/school/messages`.
- Les migrations restent dans la PR et ne sont pas appliquées à un environnement de production.
