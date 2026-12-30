# Audit initial — mode hors ligne et synchronisation multi-appareils

Date : 2026-12-24  
Base examinée : `main` après fusion de la PR #126 (`8f0747ed57d70d51b0a3aabb77ca57f89c860057`).

## Portée et méthode

Audit statique initial du code de synchronisation, du Service Worker, des écrans de gestion et des tests présents dans le dépôt. Cette matrice est volontairement prudente : « non démontré » signifie que le parcours hors ligne complet n'a pas été établi dans les fichiers examinés ; ce n'est pas une affirmation qu'aucun mécanisme n'existe ailleurs.

Un module ne sera déclaré **validé hors ligne** qu'après vérification du parcours UI → stockage local → outbox → Push/Pull → autre appareil, avec tests de perte réseau, redémarrage, idempotence, conflits et suppressions.

## Résumé transversal

- Le client de synchronisation expose des données locales pour élèves, campus, années académiques, classes/matières, inscriptions, feuilles de présence, évaluations/notes et bulletins.
- Les mécanismes communs incluent IndexedDB, outbox, Push/Pull, chiffrement, coffre local, worker et versionnement.
- Le Service Worker `public/sw.js` précache le shell hors ligne et ses ressources statiques. Il exclut explicitement les routes API et les pages authentifiées. Le shell PWA ne garantit donc pas l'accès aux données métier.
- La portée locale est organisée par établissement et adhésion/membership ; vérifier également l'invalidation à la déconnexion, au changement de compte et à la révocation.
- Le cache Guardian est chiffré et traite snapshots/tombstones, mais ce n'est pas une preuve de CRUD Guardian hors ligne.
- Les pages Finances et Paie sont dynamiques et exigent une session serveur ; aucun parcours local/outbox n'a été repéré dans les composants de gestion examinés.

## Matrice initiale

| Module | Lecture hors ligne | Écriture hors ligne | Sync multi-appareils | Statut initial |
|---|---|---|---|---|
| Élèves | Cache local et repli hors ligne présents | Certaines opérations locales/en attente prévues ; parcours CRUD complet à vérifier | Client Pull/Push et tombstones élèves présents | **Partiel — priorité haute** |
| Responsables légaux | Snapshot chiffré dédié | Pas de CRUD métier hors ligne démontré | Tombstones Guardian raccordés au Pull, PR #126 | **Partiel — sécurité renforcée, priorité haute** |
| Campus | Lecture locale présente | Création, modification et suppression explicitement en ligne dans l'écran examiné | Modèles/snapshots et journal de catalogue présents | **Partiel — écritures en ligne** |
| Années académiques | Snapshot local présent | Écritures hors ligne non démontrées | Modèle local/Pull présent | **Partiel — à confirmer** |
| Classes et matières | Catalogue local présent | Écritures hors ligne non démontrées | Journal de catalogue et snapshots présents | **Partiel — à confirmer** |
| Inscriptions | Lecture locale présente | Gestionnaire d'inscription hors ligne et outbox présents | Worker et intégration PostgreSQL présents | **Partiel avancé — tests UI/appareil à compléter** |
| Présences élèves | Feuilles locales et roster présents | Enregistrement/corrections via outbox présents | Worker, journal et versionnement présents ; suppression non prise en charge par le worker | **Partiel avancé — limites à documenter** |
| Évaluations et notes | Données locales présentes | Saisie des notes en brouillon via outbox ; publication réservée au serveur | Worker, journal et contrôle de version présents | **Partiel avancé — vérifier cycle complet** |
| Bulletins | Lecture du snapshot local présente | Émission explicitement réservée au mode en ligne | Journal, snapshot et pagination présents | **Partiel — lecture seule hors ligne** |
| Finances scolaires | Non démontrée | Non démontrée | Pas d'intégration au client de sync identifiée | **Non démontré — priorité critique** |
| Personnel et contrats | Non démontrée | Non démontrée | Pas d'intégration au client de sync identifiée | **Non démontré — priorité élevée** |
| Paie du personnel | Non démontrée | Non démontrée | Pas d'intégration au client de sync identifiée | **Non démontré — priorité critique** |
| Présences du personnel | Non démontrée | Non démontrée | Pas d'intégration au client de sync identifiée | **Non démontré — priorité élevée** |
| Communications et annonces | Non démontrée | Non démontrée | Pas d'intégration au client de sync identifiée | **Non démontré — priorité moyenne** |
| Portail parents/élèves | Cache métier hors ligne non démontré | Non démontrée | Flux serveur existants, intégration au client local non démontrée | **À confirmer — priorité élevée** |
| Rapports et statistiques | Non démontrée | Sans objet pour la plupart des lectures | Non démontrée | **Non démontré — priorité moyenne** |
| Emploi du temps | Non démontrée | Non démontrée | Non démontrée | **Non démontré — priorité élevée** |
| Utilisateurs, rôles et permissions | Non démontrée | Non démontrée | Les mutations d'accès doivent rester autoritatives côté serveur | **En ligne par défaut — sécurité à préserver** |
| Onboarding et configuration | Non démontrée | Non démontrée | Aucun mode de configuration offline démontré | **En ligne par défaut — à confirmer** |

## Risques et décisions

### Critiques
1. **Finances et paie :** ne pas autoriser la confirmation d'un paiement, d'un encaissement ou d'un versement hors ligne. Si un brouillon local est un jour autorisé, il doit rester explicitement non confirmé jusqu'à validation serveur.
2. **Données sensibles :** ne jamais ajouter les informations financières, RH ou les PII Guardian en clair dans IndexedDB. Définir chiffrement, portée, révocation et purge avant tout cache.

### Élevés
1. **Périmètre fonctionnel incomplet :** le client partagé ne porte actuellement pas de modèles/outbox visibles pour finances, personnel, communications, emploi du temps, portail et rapports.
2. **Référentiels et dépendances :** campus, année, classe, matière, élève et inscription doivent être synchronisés avant les présences et évaluations qui en dépendent.
3. **Écritures limitées :** les présences ne prennent pas en charge la suppression côté worker ; les bulletins restent en lecture seule hors ligne.

### Moyens
1. Rapports et tableaux de bord peuvent afficher un état local daté, mais doivent indiquer la date du dernier rafraîchissement et ne pas présenter des données périmées comme actuelles.
2. Les opérations de gestion des accès, révocation et configuration doivent exiger une validation serveur.

## Ordre de remédiation proposé

1. **Phase A — fiabiliser le socle existant :** documenter et tester le scope IndexedDB, les migrations locales, l'outbox, les retries, les curseurs Pull, les snapshots, tombstones, conflits, déconnexion et changement d'organisation. Ajouter des tests multi-appareils et redémarrage manquants.
2. **Phase B — achever les flux scolaires prioritaires :** élèves, campus/référentiels, inscriptions, présences, évaluations/notes et lecture des bulletins. Résoudre explicitement les écritures référentielles actuellement en ligne et les limites de suppression.
3. **Phase C — portails et emploi du temps :** concevoir cache minimal, droits, fraîcheur et dépendances.
4. **Phase D — RH et communications :** contrats, personnel, présences du personnel, annonces et messages ; chiffrement obligatoire pour toute donnée personnelle.
5. **Phase E — finances :** commencer par lectures en cache chiffrées et brouillons non confirmés uniquement ; toute opération comptable irréversible ou confirmation de paiement reste en ligne.
6. **Phase F — rapports :** snapshots en lecture seule avec horodatage, indicateur de données périmées et recalcul serveur à la reconnexion.

## Critères de sortie obligatoires

Un module passe à **validé** uniquement lorsque :
- lecture hors ligne après une première synchronisation réussie ;
- écritures hors ligne limitées et persistées durablement lorsqu'elles sont autorisées ;
- clé d'idempotence et rejeu sans doublon ;
- Push/Pull sur au moins deux appareils ;
- conflits versionnés et stratégie explicite ;
- tombstones et révocations testés ;
- reprise après coupure réseau et redémarrage ;
- données sensibles chiffrées et effacées au bon moment ;
- tests CI couvrant ces scénarios et preuve de non-régression du Service Worker et de l'outbox.

## Limites de cet audit initial

Cette matrice est une première lecture statique des fichiers principaux. Elle ne certifie ni le comportement réel sur appareil, ni la couverture exhaustive de chaque route API, ni l'état d'une base de données ou d'un déploiement. Les statuts « non démontré » et « à confirmer » doivent être levés par traçage des parcours complets et tests ciblés avant toute déclaration de disponibilité hors ligne.


---

## Mise à jour de l'audit — 2026-12-29 après fusion de la PR #133

Base examinée : `main` au commit `2bb923257fefe946dc1a0ec45a33b0f6cb3564a2`.

Cette mise à jour remplace les constats devenus obsolètes dans la matrice initiale. Elle reste un audit statique du code GitHub : elle ne constitue pas une preuve de tests réels sur deux appareils ni une validation d'un déploiement.

### Évolutions confirmées depuis l'audit initial

- IndexedDB est à la version de schéma **12**. Les stores déclarés couvrent `outbox`, `students`, `campuses`, `academic-years`, `school-catalog`, `enrollments`, `attendance-sheets`, `assessments`, `report-cards`, `report-card-staging` et `sync-meta`.
- Les agrégats métier synchronisés sont persistés sous forme de payloads chiffrés dans les stores du client. Le cache Guardian est un mécanisme distinct, chiffré et en lecture seule.
- La PR #133 ajoute la suppression logique versionnée des feuilles de présence, la permission serveur `attendance.delete`, l'audit, les tombstones Pull et leur application locale.
- La PR #133 ajoute la création d'évaluations en brouillon hors ligne, après initialisation des snapshots et du roster. La publication reste réservée au serveur et au mode en ligne.
- La CI du commit de fusion `2bb9232` a réussi sur le workflow déclenché par push (run 52424466746).

### Matrice actualisée — niveau de preuve du code

| Module | Lecture locale | Écriture hors ligne | Réplication et limites observées | Statut au 2026-12-29 |
|---|---|---|---|---|
| Élèves | Oui, cache chiffré et repli local | Création via outbox ; le CRUD complet n'est pas démontré | Pull/Push et tombstones ; parcours UI/API complet et conflits à approfondir | **Partiel** |
| Responsables légaux | Snapshot de références chiffré dédié | CRUD Guardian non démontré hors ligne | Cache distinct et tombstones ; pas de preuve de synchronisation complète des dossiers | **Partiel — données sensibles** |
| Campus | Oui, lecture locale | Création/modification/suppression refusées hors ligne dans l'écran examiné | Suppression logique en ligne puis actualisation locale/Pull | **Lecture locale seulement** |
| Années académiques | Oui, snapshot local | Pas de mutation offline démontrée | Utilisées comme référentiel des inscriptions et évaluations | **Lecture locale seulement** |
| Classes et matières | Oui, catalogue local | Pas de mutation offline démontrée | Relations classe-matière incluses dans le catalogue synchronisé | **Lecture locale seulement** |
| Inscriptions | Oui, après snapshot initial | Création en file locale via outbox | Worker serveur, contrôle de version et intégration PostgreSQL ; scénarios appareils réels à compléter | **Partiel avancé** |
| Présences élèves | Oui, feuilles et roster locaux | Création, mise à jour et suppression logique en file locale | Worker, versionnement, audit, tombstones et application Pull ; tests multi-appareils réels non démontrés | **Partiel avancé** |
| Évaluations et notes | Oui, agrégats locaux | Création d'évaluation et sauvegarde des notes en brouillon | Worker et journal ; création vérifie année/classe/matière ; publication online-only | **Partiel avancé** |
| Bulletins | Oui, snapshot local paginé | Aucune émission offline ; émission online-only | Journal et snapshot ; révocation/expiration du cache et scénarios multi-appareils à compléter | **Lecture seule hors ligne** |
| Finances scolaires | Non démontrée dans l'écran examiné | Aucune écriture locale/outbox identifiée | API serveur ; confirmation des paiements doit rester online-only | **En ligne — priorité critique** |
| Personnel et contrats | Non démontrée | Non démontrée | Parcours serveur ; aucune intégration au client partagé identifiée | **En ligne — priorité élevée** |
| Paie du personnel | Non démontrée | Non démontrée | API serveur ; validation et marquage payé restent des transitions serveur | **En ligne — priorité critique** |
| Présences du personnel | Non démontrée | Non démontrée | Le gestionnaire observé utilise directement l'API | **En ligne — priorité élevée** |
| Communications et annonces | Non démontrée | Non démontrée | À tracer route par route | **À auditer** |
| Portail parents/élèves | Non démontrée dans le composant portail examiné | Non démontrée | Flux authentifiés serveur ; pas de cache métier offline établi | **À auditer — priorité élevée** |
| Rapports et statistiques | Non démontrée | Sans objet pour les calculs | Requêtes serveur ; pas de snapshot local dédié identifié | **En ligne — priorité moyenne** |
| Emploi du temps | Non démontrée | Non démontrée | Parcours UI/API à tracer | **À auditer — priorité élevée** |
| Utilisateurs, rôles et permissions | Non démontrée | Pas de mutation offline autorisée | Les mutations d'accès doivent rester autoritatives côté serveur | **En ligne par conception** |
| Onboarding et configuration | Non démontrée | Non démontrée | Dépendances à la session et à la configuration serveur | **En ligne par conception** |

### Points de contrôle transversaux à terminer

1. **Cycle de vie IndexedDB :** vérifier par tests dédiés les migrations de version, l'absence de perte d'outbox, la séparation organisation/membership/appareil, et l'effacement à la déconnexion, au changement de compte et à la révocation.
2. **Reprise et concurrence :** démontrer fermeture/redémarrage avec opérations en attente, bail expiré, double envoi, retry, conflit entre deux appareils et reprise après perte réseau pendant Push/Pull.
3. **Dépendances :** vérifier l'ordre d'application des référentiels, inscriptions, présences, évaluations et bulletins lorsqu'un appareil reçoit plusieurs types de changements.
4. **Parcours UI/API :** pour chaque action déclarée offline, suivre l'appel depuis le composant jusqu'à l'outbox, au worker, à la journalisation et au Pull sur un second appareil.
5. **Sécurité :** vérifier la portée et l'invalidation des clés, la purge des caches sensibles et les permissions serveur après révocation. Ne jamais stocker PII Guardian, paie ou données financières en clair.
6. **Limites métier :** ne jamais considérer une opération financière locale comme confirmée ; ne pas permettre la publication d'évaluations ou l'émission de bulletins hors ligne.

### Ordre de travail recommandé

1. **Socle de synchronisation (prochaine tranche)** : tests de migrations IndexedDB, outbox après redémarrage, isolation de scope, retry/bail et Pull multi-entités. C'est le prérequis aux extensions métier.
2. **Référentiels scolaires** : décider explicitement si campus, années, classes et matières doivent rester en lecture locale ou recevoir des mutations offline ; ne pas ajouter de mutation sans validation des dépendances et permissions.
3. **Portail et emploi du temps** : définir un cache minimal et des règles de fraîcheur avant d'implémenter des écritures.
4. **RH et communications**, puis **finances en lecture seule chiffrée** si le besoin est confirmé ; les transitions financières irréversibles restent en ligne.

### Limite de preuve

La CI verte valide les jobs automatisés existants, mais ne prouve pas à elle seule le parcours navigateur complet, la reprise sur appareil mobile, ni la cohérence de deux appareils réels. Aucun module ci-dessus ne doit être qualifié de « totalement validé hors ligne » sur la seule base de cet audit statique.
