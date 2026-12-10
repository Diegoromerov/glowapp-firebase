-- Migración 220: Fix app_usuario_para_login para incluir email_verificado
-- Las migraciones 217 y 219 usan CREATE OR REPLACE que no permite cambiar RETURNS TABLE en PostgreSQL.
-- Esta migración usa DROP FUNCTION + CREATE FUNCTION para definir la firma completa
-- incluyendo email_verificado (de 217) y el filtro is_active (de 219).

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
