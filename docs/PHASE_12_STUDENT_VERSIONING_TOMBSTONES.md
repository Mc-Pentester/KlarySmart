# Phase 12 — versionnement et tombstones des élèves

Cette branche introduit uniquement le stockage additif requis pour la prochaine tranche du moteur de synchronisation. Elle ne doit pas être fusionnée seule.

## Contrat de données

- `Student.syncVersion` commence à 1 pour les élèves existants et doit augmenter de façon monotone à chaque mutation métier synchronisable.
- Une mutation distante doit utiliser un compare-and-swap : `WHERE organizationId = ? AND id = ? AND syncVersion = baseVersion`. Zéro ligne modifiée signifie un conflit; aucune stratégie « dernier timestamp gagnant ».
- `Student.deletedAt` est un marqueur de suppression logique. La ligne métier ne doit pas être supprimée physiquement par le flux de synchronisation.
- Une suppression doit incrémenter `syncVersion`, définir `deletedAt` et écrire un événement `SyncChange` de type tombstone dans la même transaction.
- Un tombstone ne doit contenir que l'identifiant opaque de l'élève, sa version, son type et sa date de suppression; aucun nom, numéro d'admission, parent ou autre donnée personnelle.
- Les snapshots et Pull doivent exclure les lignes avec `deletedAt IS NOT NULL`, tandis que Pull doit continuer à livrer leurs tombstones.
- La réactivation d'un élève supprimé ne peut pas réutiliser silencieusement son ancienne identité/version; elle devra suivre un parcours métier explicite.

## État de cette tranche

La migration ajoute les colonnes et index filtrés sans supprimer ni réécrire les données existantes. Le worker, les routes métier, Pull, les tests transactionnels et le schéma Prisma doivent être raccordés avant toute fusion. Aucun déploiement ni migration de production n'est autorisé par cette PR.
