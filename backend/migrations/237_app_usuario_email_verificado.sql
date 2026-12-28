-- Correos LOCAL (registro por correo) no tenían forma de verificar su email:
-- email_verificado se quedaba en FALSE y requireEmailVerified bloqueaba compras
-- y reservas con 403 EMAIL_NOT_VERIFIED. El nuevo flujo de OTP (Redis +
-- email.service) marca el flag, y authMiddleware lee este valor desde la base
-- (no solo del claim del JWT) mediante esta función SECURITY DEFINER.
CREATE OR REPLACE FUNCTION public.app_usuario_email_verificado(p_id integer)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((SELECT email_verificado FROM public.usuarios WHERE id = p_id), false);
$$;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT rolname FROM pg_roles WHERE rolname IN ('app_rls_user', 'app_system')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.app_usuario_email_verificado(integer) TO %I', r.rolname);
  END LOOP;
END $$;
