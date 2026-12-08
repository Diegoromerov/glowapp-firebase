-- FORCE REAPPLY $(date)
-- Reject access tokens after the account has been deactivated or deleted.
-- Existing JWTs are otherwise valid until expiration because the identity
-- lookup used by authMiddleware returned inactive users as normal identities.

CREATE OR REPLACE FUNCTION app_usuario_identidad(p_id integer)
RETURNS TABLE(rol public.tipo_rol, tenant_id integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.rol, u.tenant_id
  FROM public.usuarios AS u
  WHERE u.id = p_id
    AND u.is_active IS NOT FALSE
$$;
