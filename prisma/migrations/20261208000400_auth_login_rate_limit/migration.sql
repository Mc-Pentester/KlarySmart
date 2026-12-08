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
