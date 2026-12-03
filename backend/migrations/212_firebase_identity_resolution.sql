-- Firebase authentication identities remain separate from the numeric business
-- identity in usuarios.id. Linking is explicit and never inferred from email.
CREATE TABLE IF NOT EXISTS public.usuario_auth_identities (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES public.usuarios(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider = 'FIREBASE'),
  project_id TEXT NOT NULL CHECK (length(project_id) BETWEEN 6 AND 30),
  issuer TEXT NOT NULL,
  subject VARCHAR(128) NOT NULL CHECK (length(subject) > 0),
  email_snapshot VARCHAR(255),
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_authenticated_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  CONSTRAINT usuario_auth_identities_issuer_project_ck
    CHECK (issuer = 'https://securetoken.google.com/' || project_id),
  CONSTRAINT usuario_auth_identities_issuer_subject_uk UNIQUE (issuer, subject)
);

CREATE INDEX IF NOT EXISTS idx_usuario_auth_identities_user_id
  ON public.usuario_auth_identities(user_id);

REVOKE ALL ON TABLE public.usuario_auth_identities FROM PUBLIC;
DO $$
DECLARE
  r TEXT;
BEGIN
  FOREACH r IN ARRAY ARRAY['app_rls_user', 'app_runtime_user', 'beauty_app_user'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.usuario_auth_identities FROM %I', r);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.app_resolve_firebase_identity(
  p_project_id TEXT,
  p_subject TEXT,
  p_verified_email TEXT,
  p_email_verified BOOLEAN
)
RETURNS TABLE (
  user_id INTEGER,
  email VARCHAR,
  rol public.tipo_rol,
  tenant_id INTEGER,
  onboarding_completo BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_project_id IS NULL OR p_subject IS NULL OR p_email_verified IS NOT TRUE THEN
    RETURN;
  END IF;

  RETURN QUERY
  UPDATE public.usuario_auth_identities AS identity
     SET last_authenticated_at = pg_catalog.now(),
         email_snapshot = p_verified_email,
         email_verified = TRUE
    FROM public.usuarios AS u
   WHERE identity.user_id = u.id
     AND identity.provider = 'FIREBASE'
     AND identity.project_id = p_project_id
     AND identity.issuer = 'https://securetoken.google.com/' || p_project_id
     AND identity.subject = p_subject
     AND identity.revoked_at IS NULL
     AND u.is_active IS NOT FALSE
  RETURNING u.id, u.email, u.rol, u.tenant_id, u.onboarding_completo;
END;
$$;

REVOKE ALL ON FUNCTION public.app_resolve_firebase_identity(TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC;
DO $$
DECLARE
  r TEXT;
BEGIN
  FOREACH r IN ARRAY ARRAY['app_rls_user', 'app_runtime_user', 'beauty_app_user'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format(
        'GRANT EXECUTE ON FUNCTION public.app_resolve_firebase_identity(TEXT, TEXT, TEXT, BOOLEAN) TO %I',
        r
      );
    END IF;
  END LOOP;
END $$;
