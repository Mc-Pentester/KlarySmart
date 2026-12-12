-- The first school is provisioned only by the dedicated onboarding service.
-- The SECURITY DEFINER claim serializes concurrent setup requests globally and
-- checks the complete Organization table despite tenant RLS.
CREATE POLICY "AuthCredential_onboarding_insert" ON public."AuthCredential"
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public."Membership" AS membership
      WHERE membership."userId" = "AuthCredential"."userId"
        AND membership."organizationId" = app_current_organization_id()
        AND membership."status" = 'ACTIVE'
    )
  );

CREATE OR REPLACE FUNCTION public.onboarding_claim_initial_setup()
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  -- A fixed transaction-scoped lock prevents two first-run requests from
  -- both observing an empty database and creating competing administrators.
  PERFORM pg_advisory_xact_lock(73194721003811);
  RETURN NOT EXISTS (SELECT 1 FROM public."Organization");
END
$function$;

ALTER FUNCTION public.onboarding_claim_initial_setup() OWNER TO klarysmart_auth_definer;

SET ROLE klarysmart_auth_definer;
REVOKE ALL ON FUNCTION public.onboarding_claim_initial_setup() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.onboarding_claim_initial_setup() TO klarysmart_provisioner;
RESET ROLE;

DO $onboarding_acl_contract$
BEGIN
  IF (SELECT pg_get_userbyid(proowner) FROM pg_proc
      WHERE oid = 'public.onboarding_claim_initial_setup()'::regprocedure)
      <> 'klarysmart_auth_definer' THEN
    RAISE EXCEPTION 'Initial onboarding claim must be owned by klarysmart_auth_definer';
  END IF;
  IF NOT has_function_privilege('klarysmart_provisioner',
      'public.onboarding_claim_initial_setup()', 'EXECUTE') THEN
    RAISE EXCEPTION 'Provisioner must be able to claim initial onboarding';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM pg_proc p
    CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
    WHERE p.oid = 'public.onboarding_claim_initial_setup()'::regprocedure
      AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Initial onboarding claim must not be executable by PUBLIC';
  END IF;
END
$onboarding_acl_contract$;
