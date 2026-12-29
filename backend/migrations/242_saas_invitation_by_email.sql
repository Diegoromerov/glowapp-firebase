-- 242_saas_invitation_by_email.sql
-- Invitaciones a correos que aún no tienen cuenta GlowApp.
--
-- Antes: saasMembershipService.invite exigía que el correo existiera en
-- `usuarios`; el dueño quedaba bloqueado si la trabajadora no se había
-- registrado todavía. Ahora la invitación PENDING puede quedar con
-- user_id NULL y se reclama al aceptarla con la sesión del correo invitado.
-- RLS y el trigger de membresías se amplían de forma acotada: solo una
-- invitación PENDING/INVITED con user_id NULL e invite_email igual al correo
-- de la sesión puede verse y activarse.
-- Idempotente: se puede re-ejecutar sin efecto adicional.

BEGIN;

ALTER TABLE public.memberships ALTER COLUMN user_id DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.app_saas_invitation_email_matches(p_invite_email text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.usuarios u
     WHERE u.id = NULLIF(current_setting('app.user_id', true), '')::integer
       AND lower(COALESCE(u.email, '')) = lower(COALESCE(p_invite_email, ''))
  )
$$;

REVOKE ALL ON FUNCTION public.app_saas_invitation_email_matches(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_saas_invitation_email_matches(text) TO app_rls_user;

DROP POLICY IF EXISTS saas_memberships_select_scoped ON public.memberships;
CREATE POLICY saas_memberships_select_scoped ON public.memberships
  FOR SELECT TO app_rls_user
  USING (
    user_id = NULLIF(current_setting('app.user_id', true), '')::integer
    OR (
      user_id IS NULL
      AND status IN ('PENDING', 'INVITED')
      AND public.app_saas_invitation_email_matches(invite_email)
    )
    OR (
      business_profile_id = public.app_saas_current_business_profile_id()
      AND public.app_saas_is_member(business_profile_id)
    )
  );

DROP POLICY IF EXISTS saas_memberships_self_accept ON public.memberships;
CREATE POLICY saas_memberships_self_accept ON public.memberships
  FOR UPDATE TO app_rls_user
  USING (
    (
      user_id = NULLIF(current_setting('app.user_id', true), '')::integer
      OR (
        user_id IS NULL
        AND public.app_saas_invitation_email_matches(invite_email)
      )
    )
    AND status IN ('PENDING', 'INVITED')
  )
  WITH CHECK (
    user_id = NULLIF(current_setting('app.user_id', true), '')::integer
    AND business_profile_id = public.app_saas_current_business_profile_id()
    AND status = 'ACTIVE'
    AND id::text = NULLIF(current_setting('app.membership_accepting_id', true), '')
  );

CREATE OR REPLACE FUNCTION public.prevent_unsafe_membership_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id integer := NULLIF(current_setting('app.user_id', true), '')::integer;
  v_accept_id text := NULLIF(current_setting('app.membership_accepting_id', true), '');
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Las membresías se retiran mediante cambio de estado';
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.business_profile_id <> OLD.business_profile_id THEN
    RAISE EXCEPTION 'No se puede mover una membresía entre negocios';
  END IF;

  IF TG_OP = 'UPDATE'
     AND (
       OLD.user_id = v_user_id
       OR (OLD.user_id IS NULL AND public.app_saas_invitation_email_matches(OLD.invite_email))
     )
     AND OLD.status IN ('PENDING','INVITED')
     AND NEW.status = 'ACTIVE'
     AND v_accept_id = OLD.id::text THEN
    IF NEW.user_id IS DISTINCT FROM v_user_id
       OR NEW.business_profile_id <> OLD.business_profile_id
       OR NEW.role <> OLD.role
       OR COALESCE(NEW.sub_rol, '') <> COALESCE(OLD.sub_rol, '')
       OR lower(COALESCE(NEW.invite_email, '')) <> lower(COALESCE(OLD.invite_email, ''))
       OR NEW.invited_by IS DISTINCT FROM OLD.invited_by
       OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
       OR NEW.invited_at IS DISTINCT FROM OLD.invited_at
       OR NEW.removed_at IS DISTINCT FROM OLD.removed_at
       OR NEW.removed_by IS DISTINCT FROM OLD.removed_by
       OR NEW.invite_token IS NOT NULL
       OR NEW.invite_token_hash IS NOT NULL
       OR NEW.invite_expires_at IS NOT NULL
       OR NEW.accepted_at IS NULL THEN
      RAISE EXCEPTION 'La aceptación solo puede activar la invitación propia sin alterar su alcance';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.role = 'OWNER'
     AND (NEW.role <> OLD.role OR NEW.status <> OLD.status) THEN
    RAISE EXCEPTION 'No se puede cambiar el rol o estado del propietario';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.user_id = v_user_id
     AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'No puedes cambiar el estado de tu propia membresía';
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.role IS DISTINCT FROM OLD.role
     AND NOT public.app_saas_is_owner(OLD.business_profile_id, v_user_id) THEN
    RAISE EXCEPTION 'Solo el propietario puede cambiar roles';
  END IF;

  IF TG_OP = 'INSERT' AND NEW.role = 'OWNER'
     AND NOT (
       NEW.user_id = v_user_id AND NEW.status = 'ACTIVE'
       AND EXISTS (SELECT 1 FROM public.business_profiles bp
                    WHERE bp.id = NEW.business_profile_id AND bp.provider_id = v_user_id)
       AND (
         NOT public.app_saas_has_any_membership(NEW.business_profile_id)
         OR EXISTS (
           SELECT 1 FROM public.memberships existing
            WHERE existing.user_id = NEW.user_id
              AND existing.business_profile_id = NEW.business_profile_id
              AND existing.role = 'OWNER' AND existing.status = 'ACTIVE'
         )
       )
     ) THEN
    RAISE EXCEPTION 'No se puede asignar un propietario adicional';
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.role = 'OWNER' AND OLD.role <> 'OWNER' THEN
    RAISE EXCEPTION 'No se puede promover una membresía existente a propietario';
  END IF;

  RETURN NEW;
END;
$$;

COMMIT;
