-- Fase 2 · T2.2 — Horario de la trabajadora POR SALÓN (D9.2 · D10).
--
-- Una fila por (salon_id, user_id) con el horario en formato “de salón”
-- ({ lunes: { open: true, start: '09:00', end: '18:00' } }).
-- Sin fila → el horario de la trabajadora en ese salón es igual al
-- `salones.horario_atencion`. El horario guardado solo puede acotarse dentro
-- del horario del salón (validado en la app).
--
-- Aditiva e idempotente; RLS por tenant (mismo patrón de la migración 194).

CREATE TABLE IF NOT EXISTS public.salon_worker_horarios (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        VARCHAR(36) NOT NULL,
  salon_id         INTEGER NOT NULL REFERENCES public.salones(id) ON DELETE CASCADE,
  user_id          INTEGER NOT NULL REFERENCES public.usuarios(id) ON DELETE CASCADE,
  weekly_schedule  JSONB NOT NULL,
  creado_en        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actualizado_en   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT salon_worker_horario_unico UNIQUE (salon_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_salon_worker_horarios_salon
  ON public.salon_worker_horarios (tenant_id, salon_id);

ALTER TABLE public.salon_worker_horarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.salon_worker_horarios FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
     WHERE c.relname = 'salon_worker_horarios'
  ) THEN
    CREATE POLICY tenant_isolation_salon_worker_horarios ON public.salon_worker_horarios
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
  END IF;
END $$;

COMMENT ON TABLE public.salon_worker_horarios IS
  'Horario semanal de cada trabajador en un salón (formato salones.horario_atencion). Sin fila = igual al horario_atencion del salón.';
