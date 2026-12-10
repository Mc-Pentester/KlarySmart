-- Phase 8: announcement publishing and private notification inbox.
INSERT INTO public."Permission" ("id","key","description") VALUES
 ('61000000-0000-4000-8000-000000000066','announcement.read','Consulter les annonces de l’établissement.'),
 ('61000000-0000-4000-8000-000000000067','announcement.create','Créer et modifier les brouillons d’annonce.'),
 ('61000000-0000-4000-8000-000000000068','announcement.publish','Publier et archiver les annonces destinées aux familles.'),
 ('61000000-0000-4000-8000-000000000069','notification.read','Consulter ses notifications personnelles.'),
 ('61000000-0000-4000-8000-000000000070','notification.update','Marquer ses notifications comme lues.')
ON CONFLICT ("key") DO NOTHING;
