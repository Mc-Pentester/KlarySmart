-- Check the exact execution identity and effective schema ACL before DDL.
DO $schema_acl_preflight$
DECLARE
  v_acl aclitem[];
BEGIN
  SELECT nspacl INTO v_acl FROM pg_namespace WHERE nspname = 'public';
  IF NOT has_schema_privilege(current_user, 'public', 'USAGE')
     OR NOT has_schema_privilege(current_user, 'public', 'CREATE')
     OR NOT has_schema_privilege('klarysmart_auth_definer', 'public', 'CREATE') THEN
    RAISE EXCEPTION
      'Cannot create AuthLoginRateLimit: current_user=%, session_user=%, public ACL=%',
      current_user, session_user, v_acl;
  END IF;
END
$schema_acl_preflight$;

CREATE TABLE public."AuthLoginRateLimit" (
  "keyHash" char(64) PRIMARY KEY,
  "windowStartedAt" timestamptz NOT NULL,
  "attemptCount" integer NOT NULL CHECK ("attemptCount" > 0)
);
CREATE INDEX "AuthLoginRateLimit_window_idx" ON public."AuthLoginRateLimit" ("windowStartedAt");
ALTER TABLE public."AuthLoginRateLimit" ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public."AuthLoginRateLimit" TO klarysmart_auth_definer;

CREATE OR REPLACE FUNCTION public.auth_consume_login_attempt(p_key_hash text, p_now timestamptz)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE current_count integer;
BEGIN
  IF p_key_hash !~ '^[0-9a-f]{64}$' OR p_now IS NULL THEN
    RAISE EXCEPTION 'Invalid login rate-limit parameters' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public."AuthLoginRateLimit" AS rate_limit ("keyHash", "windowStartedAt", "attemptCount")
  VALUES (p_key_hash, p_now, 1)
  ON CONFLICT ("keyHash") DO UPDATE
    SET "windowStartedAt" = CASE
          WHEN p_now - rate_limit."windowStartedAt" >= interval '15 minutes'
            THEN p_now ELSE rate_limit."windowStartedAt" END,
        "attemptCount" = CASE
          WHEN p_now - rate_limit."windowStartedAt" >= interval '15 minutes'
            THEN 1 ELSE rate_limit."attemptCount" + 1 END
  RETURNING "attemptCount" INTO current_count;
  RETURN current_count <= 5;
END
$function$;
ALTER FUNCTION public.auth_consume_login_attempt(text, timestamptz) OWNER TO klarysmart_auth_definer;

-- Apply function ACL changes as the new owner, not as the former owner.
SET ROLE klarysmart_auth_definer;
REVOKE ALL ON FUNCTION public.auth_consume_login_attempt(text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.auth_consume_login_attempt(text, timestamptz) TO klarysmart_auth_service;
RESET ROLE;

DO $rate_limit_acl_contract$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM pg_proc p
      CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
     WHERE p.oid = 'public.auth_consume_login_attempt(text,timestamp with time zone)'::regprocedure
       AND a.grantee = 0
       AND a.privilege_type = 'EXECUTE'
  )
     OR NOT has_function_privilege('klarysmart_auth_service',
          'public.auth_consume_login_attempt(text,timestamp with time zone)', 'EXECUTE')
     OR (SELECT pg_get_userbyid(proowner) FROM pg_proc
          WHERE oid = 'public.auth_consume_login_attempt(text,timestamp with time zone)'::regprocedure)
          <> 'klarysmart_auth_definer' THEN
    RAISE EXCEPTION 'Authentication rate-limit function ACL/owner contract is incomplete';
  END IF;
END
$rate_limit_acl_contract$;
