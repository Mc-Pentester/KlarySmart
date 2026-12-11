DO $acl_diagnostic$
DECLARE
  v_acl text;
  v_migrator_create boolean;
BEGIN
  SELECT COALESCE(array_to_string(nspacl, ', '), '<default ACL>')
    INTO v_acl
    FROM pg_namespace
   WHERE nspname = 'public';

  v_migrator_create := has_schema_privilege('klarysmart_migrator', 'public', 'CREATE');

  RAISE NOTICE 'Schema public ACL diagnostic: current_user=%, session_user=%, effective_current_create=%, migrator_create=%, nspacl=%',
    current_user,
    session_user,
    has_schema_privilege(current_user, 'public', 'CREATE'),
    v_migrator_create,
    v_acl;

  IF NOT has_schema_privilege(current_user, 'public', 'CREATE') THEN
    RAISE EXCEPTION 'Missing CREATE on schema public: current_user=%, session_user=%, migrator_create=%, nspacl=%',
      current_user, session_user, v_migrator_create, v_acl;
  END IF;
END
$acl_diagnostic$;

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
REVOKE ALL ON FUNCTION public.auth_consume_login_attempt(text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.auth_consume_login_attempt(text, timestamptz) TO klarysmart_auth_service;
