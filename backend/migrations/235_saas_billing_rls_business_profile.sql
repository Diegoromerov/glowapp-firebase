-- Las facturas y suscripciones SaaS se indexan por tenant_id = business_profile.id
-- ("salon-21", UUID, etc.), pero la política genérica de 120 filtraba solo por
-- app.tenant_id (id numérico legado del usuario). En el request de facturación
-- saasContext fija app.business_profile_id (no app.tenant_id), así que
-- GET /api/saas/billing/ leía subscriptions/invoices como vacíos aunque las
-- filas existieran (RLS). La política ahora acepta app.business_profile_id y
-- como respaldo app.tenant_id (mismo comportamiento anterior si coincide).
DO $$
DECLARE
  t text;
  expr text;
BEGIN
  FOREACH t IN ARRAY ARRAY['invoices', 'subscriptions'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'tenant_isolation_' || t, t);
      expr := 'tenant_id = COALESCE(NULLIF(current_setting(''app.business_profile_id'', true), ''''), NULLIF(current_setting(''app.tenant_id'', true), ''''), ''default'')';
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR ALL USING (%s) WITH CHECK (%s)',
        'tenant_isolation_' || t, t, expr, expr
      );
      RAISE NOTICE '235: política tenant_isolation_% actualizada con app.business_profile_id', t;
    END IF;
  END LOOP;
END $$;
