-- Allow the SaaS direct-booking counter already used by the booking flow.
-- Previous CHECK constraints omitted this feature, so every counter insert
-- failed even though the catalog and controller exposed DIRECT_BOOKINGS.
--
-- Idempotente y tolerante a features posteriores (AURA_QUERIES de 207): si ya
-- existen filas con features más nuevas, el subtransaction revierte el DROP y
-- se conserva la constraint vigente; 207 fija la lista completa después.
DO $$
BEGIN
  BEGIN
    ALTER TABLE public.usage_metrics
      DROP CONSTRAINT IF EXISTS usage_metrics_feature_check;

    ALTER TABLE public.usage_metrics
      ADD CONSTRAINT usage_metrics_feature_check
      CHECK (feature IN (
        'MAP_VISIBILITY',
        'ONLINE_BOOKING',
        'DIRECT_BOOKINGS',
        'TEAM_SEATS',
        'API_CALLS',
        'ADVANCED_ANALYTICS',
        'CUSTOM_BRANDING',
        'WHATSAPP_INTEGRATION',
        'POS_INTEGRATION'
      ));
  EXCEPTION WHEN check_violation THEN
    RAISE NOTICE 'usage_metrics ya tiene features extendidas; se conserva la constraint vigente (204)';
  END;
END $$;
