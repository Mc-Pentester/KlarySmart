-- The onboarding provisioner must be allowed to insert the first credential.
-- Row-level access remains restricted by AuthCredential_onboarding_insert.
GRANT INSERT ON TABLE public."AuthCredential" TO klarysmart_provisioner;

-- Fail the migration if the expected least-privilege grant was not applied.
DO $onboarding_auth_credential_acl$
BEGIN
  IF NOT has_table_privilege(
    'klarysmart_provisioner',
    'public."AuthCredential"',
    'INSERT'
  ) THEN
    RAISE EXCEPTION
      'klarysmart_provisioner must have INSERT on public."AuthCredential"';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'AuthCredential'
      AND policyname = 'AuthCredential_onboarding_insert'
      AND cmd = 'INSERT'
  ) THEN
    RAISE EXCEPTION
      'AuthCredential_onboarding_insert policy is required for onboarding';
  END IF;
END
$onboarding_auth_credential_acl$;
