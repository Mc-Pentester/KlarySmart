# Première livraison — consultation financière hors ligne

## Portée

Cette livraison ajoute une première copie locale **en lecture seule** du tableau de bord financier. Elle ne met pas encore les écritures comptables en file d'attente et n'autorise aucune opération financière hors ligne.

La copie contient les données déjà renvoyées par `GET /api/school/finance` : comptes, frais, factures, créances ouvertes, paiements, dépenses, pagination et totaux.

## Protection et isolation

- IndexedDB est isolé par identifiants d'organisation et d'adhésion.
- Le snapshot complet est chiffré avec AES-GCM-256 via `LocalDataVault` avant persistance.
- La clé de chiffrement non exportable reste dans le magasin de clés local.
- La lecture exige un déverrouillage explicite sur l'appareil.
- La validation du snapshot et la limite de taille sont vérifiées avant remplacement ; un snapshot invalide ne remplace pas la copie valide.
- La copie est datée et l'interface indique sa disponibilité et sa date.
- Aucun changement de schéma PostgreSQL ou de migration serveur n'est requis.

## Comportement

1. L'utilisateur ouvre Finances avec une session valide.
2. Il déverrouille le coffre local sur cet appareil.
3. Il actualise les données pendant que la connexion est disponible ; la réponse financière est chiffrée et enregistrée.
4. Si la requête financière échoue alors que l'écran est encore ouvert et que le coffre est déverrouillé, l'interface affiche le dernier snapshot local.
5. Le cache reste en lecture seule : aucun paiement, reçu officiel, dépense, facture ou solde n'est modifié hors ligne.

## Limites connues

- Cette tranche ne garantit pas encore le rechargement direct de la route authentifiée `/finances` après fermeture du navigateur sans réseau : la page reste dynamique et requiert actuellement une session serveur.
- La révocation distante et la purge automatique du cache après changement d'adhésion ou déconnexion doivent être raccordées à la gestion de session.
- Les rapports générés séparément ne sont pas encore inclus dans le snapshot.
- Aucune synchronisation multi-appareils financière ni écriture hors ligne n'est incluse.

## Tests

Les tests couvrent le déverrouillage obligatoire, le chiffrement au repos, la réouverture du cache, l'isolation par organisation/adhésion, la conservation du dernier snapshot valide, le verrouillage et la purge.

## Étapes suivantes

1. Raccorder la purge et l'invalidation du cache à la déconnexion, au changement d'organisation/adhésion et à la révocation.
2. Rendre la route Finances accessible au shell PWA hors ligne avec contrôle local explicite, sans contourner l'authentification serveur en ligne.
3. Ajouter les rapports financiers en lecture seule avec horodatage.
4. Concevoir séparément les brouillons financiers hors ligne ; paiements et confirmations restent exclusivement côté serveur.
