-- Fix app_usuario_para_login to reject inactive users during login
-- This ensures login fails for inactive accounts (complements migration 218)
--
-- IDEMPOTENCIA: se re-aplica en cada arranque (MIGRACIONES_ARRANQUE). Como
-- CREATE OR REPLACE no permite cambiar RETURNS TABLE, se hace DROP previo y se
-- deja la firma canónica completa (incluye email_verificado, como la 220) para
-- no degradar la firma respecto de la migración 124/217.
DROP FUNCTION IF EXISTS app_usuario_para_login(text);

CREATE OR REPLACE FUNCTION app_usuario_para_login(p_email text)
RETURNS TABLE (
  id             integer,
  email          varchar,
  nombre         varchar,
  password_hash  varchar,
  rol            tipo_rol,
  auth_provider  tipo_auth_provider,
  provider_id    varchar,
  tenant_id      integer,
  onboarding_completo boolean,
  is_active      boolean,
  foto_url       text,
  email_verificado boolean
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT u.id, u.email, u.nombre, u.password_hash, u.rol, u.auth_provider,
         u.provider_id, u.tenant_id, u.onboarding_completo, u.is_active, u.foto_url,
         u.email_verificado
    FROM usuarios u
   WHERE lower(u.email) = lower(p_email)
     AND u.is_active IS NOT FALSE
   LIMIT 1;
$$;

-- Solo el rol de la aplicación puede invocarla; los demás roles no necesitan.
REVOKE ALL ON FUNCTION app_usuario_para_login(text) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rls_user') THEN
    GRANT EXECUTE ON FUNCTION app_usuario_para_login(text) TO app_rls_user;
  END IF;
END $$;