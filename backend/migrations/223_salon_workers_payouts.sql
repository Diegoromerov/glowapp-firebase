-- 223_salon_workers_payouts.sql
-- Trabajadores del salón: comisión por trabajador, periodicidad de liquidación,
-- adelantos (vouchers) y liquidaciones (pago al trabajador → egreso en caja).
--
-- Aditivo. El flujo de reservas/caja existente no cambia.
BEGIN;

-- Periodicidad de liquidación configurable por salón (perfil empresarial).
ALTER TABLE business_profiles
  ADD COLUMN IF NOT EXISTS periodo_liquidacion VARCHAR(12) NOT NULL DEFAULT 'QUINCENA';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'business_profiles_periodo_liquidacion_valido'
       AND conrelid = 'business_profiles'::regclass
  ) THEN
    ALTER TABLE business_profiles
      ADD CONSTRAINT business_profiles_periodo_liquidacion_valido
      CHECK (periodo_liquidacion IN ('SEMANA', 'QUINCENA', 'MES'));
  END IF;
END $$;

-- Configuración del trabajador en su membresía del salón.
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS comision_porcentaje NUMERIC(5,2);
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS recibe_pagos BOOLEAN NOT NULL DEFAULT FALSE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'memberships_comision_porcentaje_valido'
       AND conrelid = 'memberships'::regclass
  ) THEN
    ALTER TABLE memberships
      ADD CONSTRAINT memberships_comision_porcentaje_valido
      CHECK (comision_porcentaje IS NULL OR (comision_porcentaje >= 0 AND comision_porcentaje <= 100));
  END IF;
END $$;

-- Adelantos (vouchers) al trabajador. Se registran como pendientes y se
-- descuentan en la siguiente liquidación (sin egreso de caja al crearse: el
-- único egreso de caja es el pago final por el neto).
CREATE TABLE IF NOT EXISTS salon_worker_advances (
  id BIGSERIAL PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  salon_id INTEGER NOT NULL REFERENCES salones(id) ON DELETE CASCADE,
  worker_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  monto NUMERIC(12,2) NOT NULL CHECK (monto > 0),
  descripcion TEXT,
  metodo_pago VARCHAR(16) NOT NULL DEFAULT 'EFECTIVO'
    CHECK (metodo_pago IN ('EFECTIVO','TARJETA','TRANSFERENCIA','NEQUI','DAVIPLATA','OTRO')),
  voucher_ref VARCHAR(40) NOT NULL,
  estado VARCHAR(20) NOT NULL DEFAULT 'PENDIENTE_DESCUENTO'
    CHECK (estado IN ('PENDIENTE_DESCUENTO','DESCONTADO','ANULADO')),
  payout_id BIGINT NULL,
  creado_por INTEGER NOT NULL REFERENCES usuarios(id),
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  anulado_por INTEGER NULL,
  anulado_en TIMESTAMPTZ NULL,
  idempotency_key VARCHAR(100),
  CONSTRAINT uq_advance_voucher UNIQUE (tenant_id, salon_id, voucher_ref)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_advance_idem
  ON salon_worker_advances (tenant_id, salon_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- Liquidaciones: pago del salón al trabajador por un periodo.
CREATE TABLE IF NOT EXISTS salon_worker_payouts (
  id BIGSERIAL PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  salon_id INTEGER NOT NULL REFERENCES salones(id) ON DELETE CASCADE,
  worker_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  periodo_tipo VARCHAR(12) NOT NULL CHECK (periodo_tipo IN ('SEMANA','QUINCENA','MES')),
  periodo_desde DATE NOT NULL,
  periodo_hasta DATE NOT NULL,
  monto_bruto NUMERIC(12,2) NOT NULL DEFAULT 0,
  comision_porcentaje NUMERIC(5,2) NOT NULL,
  monto_comision NUMERIC(12,2) NOT NULL DEFAULT 0,
  monto_adelantos NUMERIC(12,2) NOT NULL DEFAULT 0,
  monto_neto NUMERIC(12,2) NOT NULL DEFAULT 0,
  concepto_caja VARCHAR(16) NOT NULL CHECK (concepto_caja IN ('NOMINA','COMISION')),
  metodo_pago VARCHAR(16) NOT NULL DEFAULT 'EFECTIVO',
  voucher_ref VARCHAR(40) NOT NULL,
  estado VARCHAR(16) NOT NULL DEFAULT 'PAGADA' CHECK (estado IN ('PAGADA','ANULADA')),
  caja_movimiento_id UUID NULL REFERENCES caja_movimientos(id) ON DELETE SET NULL,
  pagado_por INTEGER NOT NULL REFERENCES usuarios(id),
  pagado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  descripcion TEXT,
  idempotency_key VARCHAR(100),
  CONSTRAINT uq_payout_voucher UNIQUE (tenant_id, salon_id, voucher_ref),
  CONSTRAINT payout_periodo_valido CHECK (periodo_hasta >= periodo_desde)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_payout_idem
  ON salon_worker_payouts (tenant_id, salon_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- Servicios (movimientos de caja INGRESO/SERVICIO) cubiertos por una liquidación.
CREATE TABLE IF NOT EXISTS salon_worker_payout_items (
  payout_id BIGINT NOT NULL REFERENCES salon_worker_payouts(id) ON DELETE CASCADE,
  caja_movimiento_id UUID NOT NULL REFERENCES caja_movimientos(id) ON DELETE RESTRICT,
  monto_servicio NUMERIC(12,2) NOT NULL,
  monto_comision NUMERIC(12,2) NOT NULL,
  PRIMARY KEY (payout_id, caja_movimiento_id)
);

-- Un movimiento de caja se liquida una sola vez.
CREATE UNIQUE INDEX IF NOT EXISTS uq_payout_item_mov
  ON salon_worker_payout_items (caja_movimiento_id);

-- Adelantos aplicados a una liquidación.
CREATE TABLE IF NOT EXISTS salon_worker_advance_items (
  payout_id BIGINT NOT NULL REFERENCES salon_worker_payouts(id) ON DELETE CASCADE,
  advance_id BIGINT NOT NULL REFERENCES salon_worker_advances(id) ON DELETE RESTRICT,
  monto NUMERIC(12,2) NOT NULL,
  PRIMARY KEY (payout_id, advance_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_advance_item_adv
  ON salon_worker_advance_items (advance_id);

CREATE INDEX IF NOT EXISTS idx_worker_payouts_salon_worker
  ON salon_worker_payouts (salon_id, worker_id, periodo_desde DESC);

CREATE INDEX IF NOT EXISTS idx_worker_advances_salon_worker
  ON salon_worker_advances (salon_id, worker_id, estado);

-- RLS por tenant (mismo patrón que caja_movimientos, migración 116).
ALTER TABLE salon_worker_advances ENABLE ROW LEVEL SECURITY;
ALTER TABLE salon_worker_advances FORCE ROW LEVEL SECURITY;
ALTER TABLE salon_worker_payouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE salon_worker_payouts FORCE ROW LEVEL SECURITY;
ALTER TABLE salon_worker_payout_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE salon_worker_payout_items FORCE ROW LEVEL SECURITY;
ALTER TABLE salon_worker_advance_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE salon_worker_advance_items FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid WHERE c.relname = 'salon_worker_advances') THEN
    CREATE POLICY tenant_isolation_worker_advances ON salon_worker_advances
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid WHERE c.relname = 'salon_worker_payouts') THEN
    CREATE POLICY tenant_isolation_worker_payouts ON salon_worker_payouts
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid WHERE c.relname = 'salon_worker_payout_items') THEN
    CREATE POLICY tenant_isolation_worker_payout_items ON salon_worker_payout_items
      USING (EXISTS (
        SELECT 1 FROM salon_worker_payouts p WHERE p.id = payout_id
          AND p.tenant_id = current_setting('app.tenant_id', true)
      ))
      WITH CHECK (EXISTS (
        SELECT 1 FROM salon_worker_payouts p WHERE p.id = payout_id
          AND p.tenant_id = current_setting('app.tenant_id', true)
      ));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid WHERE c.relname = 'salon_worker_advance_items') THEN
    CREATE POLICY tenant_isolation_worker_advance_items ON salon_worker_advance_items
      USING (EXISTS (
        SELECT 1 FROM salon_worker_payouts p WHERE p.id = payout_id
          AND p.tenant_id = current_setting('app.tenant_id', true)
      ))
      WITH CHECK (EXISTS (
        SELECT 1 FROM salon_worker_payouts p WHERE p.id = payout_id
          AND p.tenant_id = current_setting('app.tenant_id', true)
      ));
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON salon_worker_advances TO app_rls_user, app_system;
GRANT SELECT, INSERT, UPDATE, DELETE ON salon_worker_payouts TO app_rls_user, app_system;
GRANT SELECT, INSERT, UPDATE, DELETE ON salon_worker_payout_items TO app_rls_user, app_system;
GRANT SELECT, INSERT, UPDATE, DELETE ON salon_worker_advance_items TO app_rls_user, app_system;
GRANT USAGE, SELECT ON SEQUENCE salon_worker_advances_id_seq TO app_rls_user, app_system;
GRANT USAGE, SELECT ON SEQUENCE salon_worker_payouts_id_seq TO app_rls_user, app_system;

COMMIT;
