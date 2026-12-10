# Phase 8 — Communication et notifications

## Objectif
Permettre à l’établissement de communiquer de façon fiable avec les familles et aux parents/élèves autorisés de recevoir des informations dans KlarySmart, sans rendre obligatoire un service cloud ou un fournisseur externe.

## Périmètre fonctionnel
1. **Annonces de l’établissement** : brouillons, publication, archivage, dates d’expiration et audience (toutes les familles, parents uniquement ou élèves uniquement).
2. **Boîte de notifications intégrée** : notifications personnelles, compteur non lu, lecture et marquage comme lu.
3. **Communication familiale** : annonces visibles uniquement par les comptes parent/élève explicitement rattachés via les liens validés de la phase 7. La messagerie privée bidirectionnelle sera livrée après les annonces et la boîte de notifications, avec contrôle strict des destinataires.
4. **Événements métier** : notifications ciblées pour absences, publication de résultats, émission de bulletins et événements financiers autorisés. Ne jamais révéler une note non publiée ni des données d’un autre enfant.
5. **Canaux** : notification intégrée comme canal de base local-first. Email/SMS/push externe restent facultatifs, configurables par établissement et désactivables; aucun faux envoi ni statut « envoyé » sans accusé réel du fournisseur.
6. **Préférences et traçabilité** : préférences par utilisateur/canal, historique d’envoi, états en attente/réussi/échoué et reprise idempotente pour les canaux externes.

## Fondations de données de cette première livraison
- Annonces et notifications sont cloisonnées par établissement avec RLS forcée.
- Les auteurs et destinataires doivent être des membres du même établissement.
- Les liens de notification sont des chemins internes uniquement.
- Les clés de déduplication empêchent les doublons de notification.
- Permissions distinctes pour lire, créer, publier et consulter/mettre à jour sa propre boîte.

## Sécurité et confidentialité
- Authentification serveur, contexte tenant issu de la session, permissions persistées et Cache-Control: no-store.
- Les destinataires sont déterminés côté serveur à partir des rattachements actifs de la phase 7, jamais depuis une liste d’identifiants fournie par le navigateur.
- La boîte de notifications applique `notification.read` et `notification.update`; la RLS impose en plus que le compte SQL de la session ne lise ou ne modifie que ses propres notifications. L'insertion reste réservée au contexte tenant pour permettre la publication aux destinataires vérifiés.
- Le rôle initial `Direction` reçoit les cinq permissions de communication. Dans les portails, l'accès aux annonces et à la boîte personnelle est également protégé par un rattachement parent/élève actif et vérifié côté serveur; la lecture et le marquage comme lu restent strictement limités à l'utilisateur connecté.
- Les brouillons ne peuvent être modifiés que par leur auteur et tant qu'ils restent au statut `DRAFT`; création, modification, publication et archivage sont audités.
- Les parents ne reçoivent que les informations de leurs enfants liés; les élèves uniquement leur propre dossier.
- Aucun contenu scolaire sensible dans les notifications externes; les messages externes éventuels doivent inviter à ouvrir l’espace sécurisé.
- Audit des publications, révocations et actions de communication.
- Limitation de débit et protection contre les abus pour la messagerie.

## Ordre de réalisation
1. Fondations SQL, permissions, RLS et documentation (cette livraison).
2. API d’annonces : création de brouillon, modification, publication/archivage, ciblage sécurisé et génération idempotente des notifications.
3. Boîte de réception et centre de notifications dans les portails parent/élève : livrés dans les composants `PortalCommunications` et `/api/portal/communications`; l'API filtre les annonces publiées non expirées selon l'audience et le type de rattachement actif.
4. Événements automatiques : absences, notes publiées, bulletins émis, avis financiers.
5. Messagerie parent–établissement avec conversations privées, contrôle des participants et audit.
6. Préférences de notification et adaptateurs email/SMS/push optionnels.
7. Tests métier, tests d’isolation multi-tenant/familles, revue sécurité et CI.

## Parcours portail livré dans cette itération\n- Les portails parent et élève affichent les annonces publiées non expirées compatibles avec leur rattachement actif.\n- La boîte de notifications est propre au compte connecté; le compteur non lu est calculé côté serveur et l'action « marquer comme lue » est protégée par l'origine, le tenant et le destinataire.\n- Sans rattachement parent/élève actif, l'API de communication du portail refuse l'accès.\n\n## Hors périmètre de cette première livraison
- Aucun fournisseur email/SMS/push n’est activé ou simulé.
- Aucune notification ne doit être envoyée à des destinataires non vérifiés.
- Aucune migration de production ni déploiement n’est exécuté sans autorisation.

## Critères de sortie de la phase
- Une annonce publiée n’est visible que par son audience autorisée et les membres liés.
- Une notification est lisible uniquement par son destinataire.
- Les événements automatiques sont idempotents et n’exposent aucune donnée non publiée.
- Les communications restent fonctionnelles en local sans fournisseur externe.
- Tests, CI, revue et fusion réussis; validation opérationnelle après migration autorisée.
