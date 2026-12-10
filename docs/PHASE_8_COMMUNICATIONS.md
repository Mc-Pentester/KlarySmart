# Phase 8 — Communication et notifications

## Fonctionnalités livrées dans cette PR
1. Annonces : brouillons, modification par l'auteur, publication, archivage, expiration et audiences familles/parents/élèves.
2. Boîte de notifications : centre parent/élève, compteur non lu, lecture, marquage comme lu et audit.
3. Événements automatiques transactionnels : absence enregistrée ou corrigée vers ABSENT, publication d'une évaluation déjà notée et émission d'un bulletin. Les notifications sont créées dans la transaction de l'événement, dédupliquées et adressées uniquement aux comptes parent/élève actifs et membres de l'établissement.
4. Confidentialité : le contenu des notifications ne contient ni notes, ni commentaires, ni données nominatives. Les évaluations DRAFT ne déclenchent aucune notification.
5. Mode local-first : les notifications intégrées fonctionnent sans email, SMS, push, cloud ou service tiers. Aucun faux envoi externe n'est déclaré.

## Sécurité
- Authentification serveur, contexte tenant issu de la session et réponses no-store.
- Destinataires résolus côté serveur via StudentPortalLink, ParentPortalLink, StudentGuardian et Membership, tous actifs.
- Les notifications restent privées au destinataire via les politiques RLS; l'API de portail vérifie en plus le rattachement actif.
- Les brouillons ne sont modifiables que par leur auteur; création, modification, publication et archivage sont audités.
- Les fonctions SQL de notification ont un search_path fixe et ne lisent/écrivent que dans le tenant porté par la ligne source.
- Aucun canal externe n'est configuré ou simulé. Email/SMS/push restent une extension facultative ultérieure.

## Migrations
- 20261213000100_communications_foundation : annonces, notifications, index et RLS.
- 20261213000200_communications_permissions : permissions de communication.
- 20261213000300_notification_recipient_rls : confidentialité destinataire.
- 20261213000400_communications_event_notifications : déclencheurs transactionnels absences, évaluations publiées et bulletins émis.

## Validation et limites
La CI vérifie le schéma, les migrations, les permissions, l'isolation multi-tenant et les parcours API des portails. Aucune migration de production ni aucun déploiement n'est exécuté par cette PR.
La messagerie privée parent–établissement, les préférences par canal et les fournisseurs externes ne sont pas inclus dans cette livraison et ne sont pas présentés comme opérationnels.
