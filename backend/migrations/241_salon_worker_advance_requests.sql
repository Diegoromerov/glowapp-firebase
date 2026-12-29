-- Fase 3 · T3.1 — Solicitudes de adelanto del trabajador con aprobación del
-- dueño/administrador (D8.3).
--
-- Flujo: el trabajador crea una solicitud (`SOLICITADO`) con monto y motivo;
-- dueño/admin la aprueba (`APROBADO`, crea la fila real en
-- `salon_worker_advances` y la enlaza) o la rechaza (`RECHAZADO`); el
-- trabajador puede retirarla mientras esté `SOLICITADO` (`RETIRADO`).
-- Reglas: una sola solicitud pendiente por (salon_id, worker_id); solo se
-- aprueba el monto pedido (si el monto difiere se rechaza y se crea otra).
--
-- Aditiva e idempotente; RLS por tenant (patrón migración 194/223).

CREATE TABLE IF NOT EXISTS public.salon_worker_advance_requests (
  id                BIGSERIAL PRIMARY KEY,
  tenant_id         VARCHAR(64) NOT NULL,
  salon_id          INTEGER NOT NULL REFERENCES public.salones(id) ON DELETE CASCADE,
  worker_id         INTEGER NOT NULL REFERENCES public.usuarios(id) ON DELETE CASCADE,
  monto             NUMERIC(12,2) NOT NULL CHECK (monto > 0),
  motivo            TEXT NOT NULL CHECK (length(btrim(motivo)) > 0),
  estado            VARCHAR(20) NOT NULL DEFAULT 'SOLICITADO'
                    CHECK (estado IN ('SOLICITADO', 'APROBADO', 'RECHAZADO', 'RETIRADO')),
  creado_en         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resuelto_por      INTEGER NULL REFERENCES public.usuarios(id) ON DELETE SET NULL,
  resuelto_en       TIMESTAMPTZ NULL,
  nota_resolucion   TEXT NULL,
  advance_id        BIGINT NULL REFERENCES public.salon_worker_advances(id) ON DELETE SET NULL,
  idempotency_key   VARCHAR(100) NULL
);

-- Una sola solicitud pendiente por trabajador en el salón.
CREATE UNIQUE INDEX IF NOT EXISTS uq_advance_request_pendiente
  ON public.salon_worker_advance_requests (salon_id, worker_id)
  WHERE estado = 'SOLICITADO';

CREATE UNIQUE INDEX IF NOT EXISTS uq_advance_request_idem
  ON public.salon_worker_advance_requests (tenant_id, salon_id, worker_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_advance_requests_salon_estado
  ON public.salon_worker_advance_requests (tenant_id, salon_id, estado, creado_en DESC);

ALTER TABLE public.salon_worker_advance_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.salon_worker_advance_requests FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
     WHERE c.relname = 'salon_worker_advance_requests'
  ) THEN
    CREATE POLICY tenant_isolation_salon_worker_advance_requests
      ON public.salon_worker_advance_requests
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
  END IF;
END $$;

COMMENT ON TABLE public.salon_worker_advance_requests IS
  'Solicitudes de adelanto del trabajador; al aprobarse crean un salon_worker_advances PENDIENTE_DESCUENTO por el monto pedido.';
