-- Creates only new CLIENTE accounts and their Firebase UID mapping. Existing
-- business accounts are never claimed by matching an email address.
CREATE OR REPLACE FUNCTION public.app_register_firebase_client(
  p_project_id TEXT,
  p_subject TEXT,
  p_email TEXT,
  p_email_verified BOOLEAN,
  p_full_name TEXT,
  p_phone TEXT,
  p_terms_version TEXT,
  p_terms_ip TEXT,
  p_ip_hash TEXT,
  p_device_hash TEXT
)
RETURNS TABLE (
  user_id INTEGER,
  email VARCHAR,
  rol public.tipo_rol,
  tenant_id INTEGER,
  onboarding_completo BOOLEAN,
  created BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_user_id INTEGER;
  v_email VARCHAR;
  v_role public.tipo_rol;
  v_tenant_id INTEGER;
  v_onboarding BOOLEAN;
BEGIN
  IF p_project_id IS NULL
     OR length(p_project_id) < 6
     OR length(p_project_id) > 30
     OR p_subject IS NULL
     OR length(p_subject) < 1
     OR length(p_subject) > 128
     OR p_email IS NULL
     OR length(p_email) < 3
     OR length(p_email) > 100
     OR p_full_name IS NULL
     OR length(btrim(p_full_name)) < 1
     OR length(p_full_name) > 100
     OR (p_phone IS NOT NULL AND length(p_phone) > 20)
     OR p_terms_version IS NULL
     OR length(p_terms_version) < 1
     OR length(p_terms_version) > 40 THEN
    RETURN;
  END IF;

  -- Idempotent retry after a committed transaction or a lost HTTP response.
  SELECT u.id, u.email, u.rol, u.tenant_id, u.onboarding_completo
    INTO v_user_id, v_email, v_role, v_tenant_id, v_onboarding
    FROM public.usuario_auth_identities AS ai
    JOIN public.usuarios AS u ON u.id = ai.user_id
   WHERE ai.provider = 'FIREBASE'
     AND ai.project_id = p_project_id
     AND ai.issuer = 'https://securetoken.google.com/' || p_project_id
     AND ai.subject = p_subject
     AND ai.revoked_at IS NULL
     AND u.is_active IS NOT FALSE
   LIMIT 1;

  IF v_user_id IS NOT NULL THEN
    RETURN QUERY SELECT v_user_id, v_email, v_role, v_tenant_id, v_onboarding, FALSE;
    RETURN;
  END IF;

  -- Email is conflict detection only; it never links an external UID to an
  -- existing user. The caller returns the same generic conflict either way.
  IF EXISTS (
    SELECT 1 FROM public.usuarios AS u WHERE lower(u.email) = lower(p_email)
  ) THEN
    RETURN;
  END IF;

  INSERT INTO public.usuarios AS created_user (
    nombre, email, password_hash, phone, auth_provider, provider_id, rol,
    onboarding_completo, is_active, ip_hash, device_hash, tenant_id
  )
  VALUES (
    btrim(p_full_name), lower(btrim(p_email)), NULL, NULLIF(btrim(p_phone), ''),
    'LOCAL', 'firebase:' || p_project_id || ':' || p_subject, 'CLIENTE',
    TRUE, TRUE, p_ip_hash, p_device_hash,
    COALESCE(public.app_platform_tenant_id(), (SELECT t.id FROM public.tenants AS t ORDER BY t.id LIMIT 1))
  )
  RETURNING created_user.id, created_user.email, created_user.rol,
            created_user.tenant_id, created_user.onboarding_completo
       INTO v_user_id, v_email, v_role, v_tenant_id, v_onboarding;

  UPDATE public.usuarios
     SET terminos_accepted_at = pg_catalog.now(),
         terminos_ip = p_terms_ip,
         terminos_version = p_terms_version
   WHERE id = v_user_id;

  INSERT INTO public.user_consents (user_id, consent_type, granted, granted_at)
  VALUES (v_user_id, 'terms', TRUE, pg_catalog.now());

  INSERT INTO public.usuario_auth_identities (
    user_id, provider, project_id, issuer, subject, email_snapshot, email_verified
  )
  VALUES (
    v_user_id, 'FIREBASE', p_project_id,
    'https://securetoken.google.com/' || p_project_id,
    p_subject, lower(btrim(p_email)), COALESCE(p_email_verified, FALSE)
  );

  RETURN QUERY SELECT v_user_id, v_email, v_role, v_tenant_id, v_onboarding, TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.app_register_firebase_client(
  TEXT, TEXT, TEXT, BOOLEAN, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC;
DO $$
DECLARE
  r TEXT;
BEGIN
  FOREACH r IN ARRAY ARRAY['app_rls_user', 'app_runtime_user', 'beauty_app_user'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format(
        'GRANT EXECUTE ON FUNCTION public.app_register_firebase_client(TEXT, TEXT, TEXT, BOOLEAN, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO %I',
        r
      );
    END IF;
  END LOOP;
END $$;
