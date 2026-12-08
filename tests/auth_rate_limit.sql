\set ON_ERROR_STOP on
SELECT has_function_privilege('klarysmart_auth_service','public.auth_consume_login_attempt(text,timestamptz)','EXECUTE') AS can_consume \gset
\if :can_consume
\else
  \echo 'Authentication service must execute the rate-limit function'
  \quit 2
\endif
SELECT NOT has_table_privilege('klarysmart_auth_service','public."AuthLoginRateLimit"','SELECT') AS cannot_read_table \gset
\if :cannot_read_table
\else
  \echo 'Authentication service must not read the rate-limit table directly'
  \quit 2
\endif
DO $$
DECLARE test_key text := repeat('a', 64); result boolean; i integer;
BEGIN
  DELETE FROM public."AuthLoginRateLimit" WHERE "keyHash" = test_key;
  FOR i IN 1..5 LOOP
    SELECT public.auth_consume_login_attempt(test_key, timestamptz '2026-12-08 10:00:00+00') INTO result;
    IF NOT result THEN RAISE EXCEPTION 'Attempt % should be allowed', i; END IF;
  END LOOP;
  SELECT public.auth_consume_login_attempt(test_key, timestamptz '2026-12-08 10:00:00+00') INTO result;
  IF result THEN RAISE EXCEPTION 'Sixth attempt must be blocked'; END IF;
  SELECT public.auth_consume_login_attempt(test_key, timestamptz '2026-12-08 10:15:00+00') INTO result;
  IF NOT result THEN RAISE EXCEPTION 'Attempt after window reset should be allowed'; END IF;
  DELETE FROM public."AuthLoginRateLimit" WHERE "keyHash" = test_key;
END $$;
DO $$
BEGIN
  BEGIN
    PERFORM public.auth_consume_login_attempt('invalid', now());
    RAISE EXCEPTION 'Invalid key should be rejected';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END $$;

-- Opportunistic cleanup removes expired records in bounded batches.
INSERT INTO public."AuthLoginRateLimit" ("keyHash", "windowStartedAt", "attemptCount")
VALUES (repeat('b', 64), now() - interval '48 hours', 1)
ON CONFLICT ("keyHash") DO UPDATE
SET "windowStartedAt" = EXCLUDED."windowStartedAt", "attemptCount" = 1;
SELECT public.auth_consume_login_attempt(repeat('c', 64), now());
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public."AuthLoginRateLimit" WHERE "keyHash" = repeat('b', 64)) THEN
    RAISE EXCEPTION 'Expired rate-limit entry was not cleaned up';
  END IF;
  DELETE FROM public."AuthLoginRateLimit" WHERE "keyHash" = repeat('c', 64);
END $$;
