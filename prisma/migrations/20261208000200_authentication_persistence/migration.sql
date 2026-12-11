DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'klarysmart_auth_service') THEN
    RAISE EXCEPTION 'Missing required LOGIN role: klarysmart_auth_service';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'klarysmart_auth_definer') THEN
    RAISE EXCEPTION 'Missing required NOLOGIN BYPASSRLS role: klarysmart_auth_definer';
  END IF;
END $$;

DO $$
DECLARE r record;
BEGIN
  SELECT rolcanlogin, rolinherit, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls
    INTO r FROM pg_roles WHERE rolname = 'klarysmart_auth_service';
  IF NOT FOUND OR NOT r.rolcanlogin OR r.rolinherit OR r.rolsuper OR r.rolcreatedb
     OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls THEN
    RAISE EXCEPTION 'Unsafe klarysmart_auth_service role attributes';
  END IF;
  IF pg_has_role('klarysmart_auth_service','klarysmart_runtime','MEMBER')
     OR pg_has_role('klarysmart_auth_service','klarysmart_provisioner','MEMBER')
     OR pg_has_role('klarysmart_auth_service','klarysmart_platform_admin','MEMBER')
     OR pg_has_role('klarysmart_auth_service','klarysmart_migrator','MEMBER')
     OR pg_has_role('klarysmart_auth_service','klarysmart_auth_definer','MEMBER') THEN
    RAISE EXCEPTION 'Authentication role must be isolated from runtime, privileged and migration roles';
  END IF;
END $$;

DO $$
DECLARE r record;
BEGIN
  SELECT rolcanlogin, rolinherit, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls
    INTO r FROM pg_roles WHERE rolname = 'klarysmart_auth_definer';
  IF NOT FOUND OR r.rolcanlogin OR r.rolinherit OR r.rolsuper OR r.rolcreatedb
     OR r.rolcreaterole OR r.rolreplication OR NOT r.rolbypassrls THEN
    RAISE EXCEPTION 'klarysmart_auth_definer must be NOLOGIN, NOINHERIT, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION, BYPASSRLS';
  END IF;
END $$;

CREATE TABLE public."AuthCredential" (
  "userId" uuid PRIMARY KEY REFERENCES public."User"("id") ON DELETE CASCADE,
  "passwordHash" text NOT NULL,
  "passwordChangedAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public."AuthSession" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tokenHash" char(64) NOT NULL UNIQUE,
  "userId" uuid NOT NULL REFERENCES public."User"("id") ON DELETE CASCADE,
  "organizationId" uuid NOT NULL,
  "membershipId" uuid NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "expiresAt" timestamptz NOT NULL,
  "lastSeenAt" timestamptz NOT NULL DEFAULT now(),
  "revokedAt" timestamptz,
  CONSTRAINT "AuthSession_membership_tenant_fkey"
    FOREIGN KEY ("organizationId","membershipId")
    REFERENCES public."Membership"("organizationId","id") ON DELETE CASCADE,
  CONSTRAINT "AuthSession_expiry_check" CHECK ("expiresAt" > "createdAt")
);
CREATE INDEX "AuthSession_user_revoked_idx" ON public."AuthSession" ("userId","revokedAt");
CREATE INDEX "AuthSession_tenant_membership_idx" ON public."AuthSession" ("organizationId","membershipId");
CREATE INDEX "AuthSession_expiry_idx" ON public."AuthSession" ("expiresAt");
ALTER TABLE public."AuthCredential" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AuthSession" ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.auth_find_login_identity(p_email text,p_organization_slug text)
RETURNS TABLE ("userId" uuid,email text,"passwordHash" text,"organizationId" uuid,
 "membershipId" uuid,"membershipStatus" text,"organizationStatus" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public
AS $function$
 SELECT u.id,u.email,c."passwordHash",o.id,m.id,m.status::text,o.status::text
 FROM public."User" u JOIN public."AuthCredential" c ON c."userId"=u.id
 JOIN public."Membership" m ON m."userId"=u.id
 JOIN public."Organization" o ON o.id=m."organizationId"
 WHERE lower(u.email)=lower(btrim(p_email)) AND o.slug=lower(btrim(p_organization_slug))
 LIMIT 1
$function$;

CREATE OR REPLACE FUNCTION public.auth_create_session(
 p_token_hash text,p_user_id uuid,p_organization_id uuid,p_membership_id uuid,
 p_created_at timestamptz,p_expires_at timestamptz,p_last_seen_at timestamptz
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public
AS $function$
BEGIN
 IF p_token_hash !~ '^[0-9a-f]{64}$' OR p_expires_at<=p_created_at THEN
  RAISE EXCEPTION 'Invalid authentication session parameters' USING ERRCODE='22023';
 END IF;
 IF NOT EXISTS (
  SELECT 1 FROM public."Membership" m JOIN public."Organization" o ON o.id=m."organizationId"
  WHERE m.id=p_membership_id AND m."organizationId"=p_organization_id
   AND m."userId"=p_user_id AND m.status='ACTIVE' AND o.status='ACTIVE'
 ) THEN RAISE EXCEPTION 'Active membership required' USING ERRCODE='42501'; END IF;
 INSERT INTO public."AuthSession" ("tokenHash","userId","organizationId","membershipId","createdAt","expiresAt","lastSeenAt")
 VALUES (p_token_hash,p_user_id,p_organization_id,p_membership_id,p_created_at,p_expires_at,p_last_seen_at);
END
$function$;

CREATE OR REPLACE FUNCTION public.auth_find_session(p_token_hash text)
RETURNS TABLE (id uuid,"userId" uuid,"organizationId" uuid,"membershipId" uuid,
 "expiresAt" timestamptz,"lastSeenAt" timestamptz,"revokedAt" timestamptz,
 "membershipStatus" text,"organizationStatus" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public
AS $function$
 SELECT s.id,s."userId",s."organizationId",s."membershipId",s."expiresAt",s."lastSeenAt",
  s."revokedAt",m.status::text,o.status::text
 FROM public."AuthSession" s
 JOIN public."Membership" m ON m.id=s."membershipId" AND m."organizationId"=s."organizationId"
 JOIN public."Organization" o ON o.id=s."organizationId"
 WHERE s."tokenHash"=p_token_hash LIMIT 1
$function$;

CREATE OR REPLACE FUNCTION public.auth_touch_session(p_session_id uuid,p_at timestamptz)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public
AS $function$
 UPDATE public."AuthSession" SET "lastSeenAt"=p_at
 WHERE id=p_session_id AND "revokedAt" IS NULL AND "expiresAt">p_at
$function$;

CREATE OR REPLACE FUNCTION public.auth_revoke_session(p_token_hash text,p_at timestamptz)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public
AS $function$
 UPDATE public."AuthSession" SET "revokedAt"=COALESCE("revokedAt",p_at)
 WHERE "tokenHash"=p_token_hash
$function$;

-- A non-login BYPASSRLS role owns only these narrow SECURITY DEFINER functions.
-- CREATE is temporary during the migration batch: the DBA revokes it only
-- after every pending migration has completed, so the migrator's own schema
-- grant remains stable throughout the batch.
GRANT USAGE ON SCHEMA public TO klarysmart_auth_definer;
GRANT SELECT ON public."User", public."Membership", public."Organization",
  public."AuthCredential", public."AuthSession" TO klarysmart_auth_definer;
GRANT INSERT, UPDATE ON public."AuthSession" TO klarysmart_auth_definer;
GRANT CREATE ON SCHEMA public TO klarysmart_auth_definer;
ALTER FUNCTION public.auth_find_login_identity(text,text) OWNER TO klarysmart_auth_definer;
ALTER FUNCTION public.auth_create_session(text,uuid,uuid,uuid,timestamptz,timestamptz,timestamptz) OWNER TO klarysmart_auth_definer;
ALTER FUNCTION public.auth_find_session(text) OWNER TO klarysmart_auth_definer;
ALTER FUNCTION public.auth_touch_session(uuid,timestamptz) OWNER TO klarysmart_auth_definer;
ALTER FUNCTION public.auth_revoke_session(text,timestamptz) OWNER TO klarysmart_auth_definer;
-- CREATE on public is revoked by the DBA after the complete migration batch.

-- The migrator's USAGE/CREATE (including grant option) is provisioned
-- by the DBA before migrations. Do not re-grant it from this migration:
-- PostgreSQL rejects granting a privilege back to the role that granted it.
-- auth_definer retains temporary CREATE until the DBA revokes it after the
-- complete migration batch, preserving the migrator's own schema ACL.

DO $migration_check$
BEGIN
  IF NOT has_schema_privilege(current_user, 'public', 'USAGE')
     OR NOT has_schema_privilege(current_user, 'public', 'CREATE')
     OR NOT has_schema_privilege('klarysmart_auth_definer', 'public', 'CREATE') THEN
    RAISE EXCEPTION
      'Migration schema ACL contract incomplete: current_user=%, public ACL=%',
      current_user, (SELECT nspacl FROM pg_namespace WHERE nspname = 'public');
  END IF;
END
$migration_check$;

-- The migrator still owns the tables, so it removes direct table access first.
REVOKE ALL ON public."AuthCredential", public."AuthSession" FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO klarysmart_auth_service;

-- Ownership was transferred above. Only the effective function owner may now
-- reliably alter the function ACLs; doing this as the migrator produced
-- "no privileges could be revoked/granted" warnings on PostgreSQL.
SET ROLE klarysmart_auth_definer;
REVOKE ALL ON FUNCTION public.auth_find_login_identity(text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.auth_create_session(text,uuid,uuid,uuid,timestamptz,timestamptz,timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.auth_find_session(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.auth_touch_session(uuid,timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.auth_revoke_session(text,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.auth_find_login_identity(text,text) TO klarysmart_auth_service;
GRANT EXECUTE ON FUNCTION public.auth_create_session(text,uuid,uuid,uuid,timestamptz,timestamptz,timestamptz) TO klarysmart_auth_service;
GRANT EXECUTE ON FUNCTION public.auth_find_session(text) TO klarysmart_auth_service;
GRANT EXECUTE ON FUNCTION public.auth_touch_session(uuid,timestamptz) TO klarysmart_auth_service;
GRANT EXECUTE ON FUNCTION public.auth_revoke_session(text,timestamptz) TO klarysmart_auth_service;
RESET ROLE;

-- Fail closed if any authentication function is still executable by PUBLIC,
-- or if the dedicated login cannot execute every required entry point.
DO $acl_contract$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
     WHERE n.nspname = 'public'
       AND p.proname IN ('auth_find_login_identity','auth_create_session','auth_find_session','auth_touch_session','auth_revoke_session')
       AND a.grantee = 0
       AND a.privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Authentication SECURITY DEFINER functions must not be executable by PUBLIC';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname IN ('auth_find_login_identity','auth_create_session','auth_find_session','auth_touch_session','auth_revoke_session')
       AND (pg_get_userbyid(p.proowner) <> 'klarysmart_auth_definer'
            OR NOT has_function_privilege('klarysmart_auth_service', p.oid, 'EXECUTE'))
  ) THEN
    RAISE EXCEPTION 'Authentication function owner/EXECUTE grant contract is incomplete';
  END IF;

  IF NOT has_schema_privilege(current_user, 'public', 'USAGE')
     OR NOT has_schema_privilege(current_user, 'public', 'CREATE') THEN
    RAISE EXCEPTION 'Migrator lost USAGE/CREATE after authentication ownership transfer; ACL=%',
      (SELECT nspacl FROM pg_namespace WHERE nspname = 'public');
  END IF;
END
$acl_contract$;
