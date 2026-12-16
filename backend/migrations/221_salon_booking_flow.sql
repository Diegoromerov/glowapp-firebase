-- 221_salon_booking_flow.sql
-- Nuevo flujo de reserva para salones (lado cliente):
--   * `bookings.payment_mode`: GATEWAY (flujo actual de prestadores) | AT_SALON
--     (reserva ejecutada con pago pendiente en el punto físico del salón).
--   * `salon_service_professionals`: qué servicios está habilitado a prestar
--     cada profesional del salón. Sin filas activas para un servicio, aplican
--     todos los profesionales activos del salón (fallback acordado).
--
-- Aditivo: las filas existentes quedan con payment_mode = 'GATEWAY' y el flujo
-- de proveedores no cambia.

BEGIN;

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS payment_mode VARCHAR(20) NOT NULL DEFAULT 'GATEWAY';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'bookings_payment_mode_valido'
       AND conrelid = 'bookings'::regclass
  ) THEN
    ALTER TABLE bookings
      ADD CONSTRAINT bookings_payment_mode_valido
      CHECK (payment_mode IN ('GATEWAY', 'AT_SALON'));
  END IF;
END $$;

COMMENT ON COLUMN bookings.payment_mode IS
  'GATEWAY: cobro por pasarela (flujo de prestadores). AT_SALON: reserva ejecutada con pago pendiente en el punto físico del salón.';

CREATE TABLE IF NOT EXISTS salon_service_professionals (
  id              BIGSERIAL PRIMARY KEY,
  salon_id        INTEGER NOT NULL REFERENCES salones(id) ON DELETE CASCADE,
  professional_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  service_id      UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  activo          BOOLEAN NOT NULL DEFAULT true,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_salon_service_professional UNIQUE (salon_id, professional_id, service_id)
);

CREATE INDEX IF NOT EXISTS idx_ssp_salon_service
  ON salon_service_professionals (salon_id, service_id) WHERE activo;

CREATE INDEX IF NOT EXISTS idx_ssp_salon_professional
  ON salon_service_professionals (salon_id, professional_id);

COMMENT ON TABLE salon_service_professionals IS
  'Servicios que cada profesional del salón está habilitado para prestar. Sin filas activas para un servicio, aplican todos los profesionales activos del salón.';

COMMIT;
