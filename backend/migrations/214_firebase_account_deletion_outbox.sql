-- Durable retries for Firebase Auth cleanup after local account deletion commits.
CREATE TABLE IF NOT EXISTS public.firebase_account_deletion_outbox (
  id BIGSERIAL PRIMARY KEY,
  firebase_uid VARCHAR(128) NOT NULL UNIQUE,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error_code VARCHAR(80),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE public.firebase_account_deletion_outbox FROM PUBLIC;
DO $$
DECLARE
  r TEXT;
BEGIN
  FOREACH r IN ARRAY ARRAY['app_rls_user', 'app_runtime_user', 'beauty_app_user'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.firebase_account_deletion_outbox FROM %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_system') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.firebase_account_deletion_outbox TO app_system;
    GRANT USAGE, SELECT ON SEQUENCE public.firebase_account_deletion_outbox_id_seq TO app_system;
  END IF;
END $$;
