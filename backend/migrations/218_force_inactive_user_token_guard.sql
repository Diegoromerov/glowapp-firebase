-- Force re-apply inactive user token guard (migration 210 was not properly applied)
-- This migration ensures app_usuario_identidad rejects inactive users

CREATE OR REPLACE FUNCTION app_usuario_identidad(p_id integer)
RETURNS TABLE(rol public.tipo_rol, tenant_id integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.rol, u.tenant_id
  FROM public.usuarios AS u
  WHERE u.id = p_id
    AND u.is_active IS NOT FALSE
$$;

-- Solo el rol de la aplicación puede invocarla; los demás roles no necesitan.
REVOKE ALL ON FUNCTION app_usuario_identidad(integer) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rls_user') THEN
    GRANT EXECUTE ON FUNCTION app_usuario_identidad(integer) TO app_rls_user;
  END IF;
END $$;