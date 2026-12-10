-- Phase 8: announcement publishing and private notification inbox.
-- IDs 066-067 belong to report permissions and 068-073 to finance permissions.
INSERT INTO public."Permission" ("id","key","description") VALUES
 ('61000000-0000-4000-8000-000000000074','announcement.read','Consulter les annonces de l’établissement.'),
 ('61000000-0000-4000-8000-000000000075','announcement.create','Créer et modifier les brouillons d’annonce.'),
 ('61000000-0000-4000-8000-000000000076','announcement.publish','Publier et archiver les annonces destinées aux familles.'),
 ('61000000-0000-4000-8000-000000000077','notification.read','Consulter ses notifications personnelles.'),
 ('61000000-0000-4000-8000-000000000078','notification.update','Marquer ses notifications comme lues.')
ON CONFLICT ("key") DO NOTHING;
