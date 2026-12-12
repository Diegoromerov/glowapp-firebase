-- El login debe resolver un usuario por email ANTES de tener contexto de
-- inquilino. Con RLS activo, un SELECT directo sobre `usuarios` devuelve 0 filas
-- y el login responde 401 aunque las credenciales sean correctas.
--
-- SECURITY DEFINER con `search_path` fijo y devolviendo SOLO las columnas que la
-- autenticación necesita: nunca el usuario completo.
--
-- IDEMPOTENCIA: `CREATE OR REPLACE FUNCTION` NO permite cambiar el tipo de
-- retorno (RETURNS TABLE) de una función existente; PostgreSQL aborta con
-- "cannot change return type of existing function". Como esta migración se
-- re-aplica en cada arranque (MIGRACIONES_ARRANQUE), se hace DROP previo para
-- dejar siempre la MISMA firma canónica, venga la base de donde venga. Esa
-- firma incluye `email_verificado` (migración 217) y el filtro de inactivos
-- (migración 219), igual que la migración 220.
-- Se asegura la columna que consume la firma canónica (idempotente) para que la
-- función no falle en una base antigua creada antes de 165.
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS email_verificado BOOLEAN DEFAULT FALSE;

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

-- Se aplica en cada arranque para que un `CREATE OR REPLACE` posterior no pierda
-- los permisos.