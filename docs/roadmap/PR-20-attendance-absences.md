# PR #20 — Présences et absences

## Périmètre
- Appel quotidien par classe et date pour les élèves ayant une inscription active.
- Statuts : présent, absent, en retard et absence justifiée.
- Motif facultatif, limité à 500 caractères.
- Consultation de la feuille d'une date et indicateurs de synthèse.
- Export CSV de la feuille affichée.
- Enregistrement initial distinct des corrections ultérieures.
- Journal d'audit pour chaque création et correction.
- Isolation par établissement, vérification de l'inscription à la classe et contrôle des permissions existantes.

## Sécurité et intégrité
- attendance.read pour consulter.
- attendance.create pour enregistrer une feuille initiale.
- attendance.update pour corriger une feuille déjà enregistrée.
- Verrou transactionnel par établissement, classe et date pour éviter les doubles feuilles concurrentes.
- Unicité d'un enregistrement par inscription et date.
- RLS PostgreSQL sur les données de présence.
- Une correction doit couvrir la feuille existante intégralement; elle ne crée pas de présence manquante silencieusement.

## Hors périmètre de cette PR
- Notifications SMS / WhatsApp aux responsables.
- Synchronisation hors ligne multi-appareils et résolution de conflits; le module fonctionne sur le réseau local de l'établissement et ne dépend pas d'un service cloud.
- Déploiement et application de migration sur une base de production.
