-- Phase 10: tenant-scoped academic, financial and administrative statistics.
INSERT INTO public."Permission"("id","key","description")
VALUES ('d8a2c4e6-1f30-4a7b-9c52-8e6f0a1b2c34','report.statistics.read','Consulter les rapports et indicateurs académiques, financiers et administratifs.')
ON CONFLICT ("key") DO NOTHING;

-- Grant only the built-in Direction role (local or global template), never custom roles.
INSERT INTO public."RolePermission"("roleId","permissionId")
SELECT role."id", permission."id"
FROM public."Role" role
JOIN public."Permission" permission ON permission."key" = 'report.statistics.read'
WHERE role."key" = 'direction'
ON CONFLICT DO NOTHING;
