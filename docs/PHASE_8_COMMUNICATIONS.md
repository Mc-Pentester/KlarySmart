# Phase 8 — Communication et notifications

## Fonctionnalités livrées dans la PR

1. Annonces : brouillons, modification par l'auteur, publication, archivage, expiration et audiences familles/parents/élèves.
2. Boîte de notifications : centre parent/élève, compteur non lu, lecture et marquage comme lu.
3. Événements scolaires automatiques : absences, publication d'évaluations et émission de bulletins; destinataires parents/élèves actifs selon le portail.
4. Préférences personnelles : annonces, présence, résultats, finances, messages privés et système. Les préférences sont appliquées à la génération des notifications.
5. Interface établissement : annonces, centre de notifications et messagerie privée.
6. Messagerie privée parent–établissement : conversations, réponses, clôture, notifications et accusés de lecture.
7. Événements financiers : émission d'une facture, paiement partiel et règlement intégral déclenchent des notifications transactionnelles destinées exclusivement aux comptes parents actifs. La préférence financière du parent est respectée. Les comptes élèves ne reçoivent aucune donnée de facturation.
8. Fonctionnement local-first : aucun faux envoi e-mail/SMS/push ou fournisseur externe simulé.

## Sécurité

- Authentification serveur, contexte tenant issu de la session et réponses no-store.
- Destinataires déterminés côté serveur à partir des liens parent/élève actifs et des adhésions actives.
- Notifications et préférences protégées par RLS et accès du titulaire.
- Les liens financiers ouvrent uniquement le portail parent.
- Les conversations privées sont limitées aux comptes parents rattachés et au personnel autorisé.
- Les notifications financières sont dédupliquées par facture/paiement et par destinataire.
- Aucune intégration externe n'est simulée.

## Migrations de la phase 8

- 20261213000100_communications_foundation
- 20261213000200_communications_permissions
- 20261213000300_notification_recipient_rls
- 20261213000400_communications_event_notifications
- 20261213000500_notification_preferences
- 20261213000600_private_messaging
- 20261213000700_private_message_read_receipts
- 20261213000800_portal_notification_links
- 20261213000900_communication_preference_delivery
- 20261213001000_private_message_thread_guard
- 20261213001100_communication_delivery_hardening
- 20261213001200_finance_event_notifications

## Validation

La CI valide le schéma Prisma, les migrations sur PostgreSQL isolé, le build, le typage, les tests des handlers/API, les contrats d'intégration des interfaces et les tests SQL d'intégrité/RLS.
Les tests de messagerie couvrent création parent, lecture/réponse du personnel, notification, accusés de lecture et isolation tenant. Les tests financiers couvrent facture, paiement partiel, règlement, préférence désactivée et confidentialité parent/élève.

Aucune migration de production ni aucun déploiement n'est effectué par cette PR. Les canaux externes (e-mail, SMS, push) ne sont pas activés. Les rappels automatiques d'échéances nécessitent un ordonnanceur de tâches dédié et ne sont pas activés dans cette livraison.
