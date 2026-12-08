-- Authentication functions are the only interface available to the dedicated auth role.
BEGIN;

INSERT INTO public."Organization" ("id","name","slug","updatedAt")
VALUES ('a1000000-0000-4000-8000-000000000001','Auth Test School','auth-test-school',now());
INSERT INTO public."User" ("id","email","displayName")
VALUES ('a2000000-0000-4000-8000-000000000001','auth-test@example.ht','Auth Test');
INSERT INTO public."Membership" ("id","organizationId","userId","status")
VALUES ('a3000000-0000-4000-8000-000000000001',
        'a1000000-0000-4000-8000-000000000001',
        'a2000000-0000-4000-8000-000000000001','ACTIVE');
INSERT INTO public."AuthCredential" ("userId","passwordHash")
VALUES ('a2000000-0000-4000-8000-000000000001','scrypt-test-hash');

SET LOCAL ROLE klarysmart_auth_service;

DO $auth_test$
DECLARE
  identity_count integer;
  session_count integer;
  returned_user uuid;
  returned_org uuid;
  returned_membership uuid;
  returned_session uuid;
  direct_read_denied boolean := false;
  wrong_membership_denied boolean := false;
BEGIN
  SELECT count(*) INTO identity_count
  FROM public.auth_find_login_identity('AUTH-TEST@example.ht','auth-test-school');
  SELECT "userId", "organizationId", "membershipId"
    INTO returned_user, returned_org, returned_membership
  FROM public.auth_find_login_identity('AUTH-TEST@example.ht','auth-test-school');

  IF identity_count <> 1
     OR returned_user <> 'a2000000-0000-4000-8000-000000000001'::uuid
     OR returned_org <> 'a1000000-0000-4000-8000-000000000001'::uuid
     OR returned_membership <> 'a3000000-0000-4000-8000-000000000001'::uuid THEN
    RAISE EXCEPTION 'Auth login identity lookup returned an unexpected tenant identity';
  END IF;

  BEGIN
    PERFORM 1 FROM public."AuthCredential";
  EXCEPTION WHEN insufficient_privilege THEN
    direct_read_denied := true;
  END;
  IF NOT direct_read_denied THEN
    RAISE EXCEPTION 'Auth role unexpectedly has direct credential table access';
  END IF;

  PERFORM public.auth_create_session(
    repeat('a',64),
    'a2000000-0000-4000-8000-000000000001'::uuid,
    'a1000000-0000-4000-8000-000000000001'::uuid,
    'a3000000-0000-4000-8000-000000000001'::uuid,
    now(), now() + interval '1 hour', now()
  );

  SELECT count(*) INTO session_count
  FROM public.auth_find_session(repeat('a',64));
  SELECT id INTO returned_session
  FROM public.auth_find_session(repeat('a',64));
  IF session_count <> 1 OR returned_session IS NULL THEN
    RAISE EXCEPTION 'Auth session lookup failed';
  END IF;

  BEGIN
    PERFORM public.auth_create_session(
      repeat('b',64),
      'a2000000-0000-4000-8000-000000000001'::uuid,
      'a1000000-0000-4000-8000-000000000001'::uuid,
      'a3000000-0000-4000-8000-000000000099'::uuid,
      now(), now() + interval '1 hour', now()
    );
  EXCEPTION WHEN insufficient_privilege THEN
    wrong_membership_denied := true;
  END;
  IF NOT wrong_membership_denied THEN
    RAISE EXCEPTION 'Auth service created a session for a non-member';
  END IF;

  PERFORM public.auth_revoke_session(repeat('a',64), now());
  SELECT count(*) INTO session_count
  FROM public.auth_find_session(repeat('a',64))
  WHERE "revokedAt" IS NOT NULL;
  IF session_count <> 1 THEN
    RAISE EXCEPTION 'Auth session revocation did not persist';
  END IF;
END
$auth_test$;

ROLLBACK;
