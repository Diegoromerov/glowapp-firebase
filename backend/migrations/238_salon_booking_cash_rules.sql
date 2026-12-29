-- D11.3 · D12 — Devolución en caja de citas cobradas en el salón (AT_SALON).
--
-- 1) `caja_movimientos.concepto` admite 'DEVOLUCION' (movimiento GASTO) para
--    registrar la devolución total de una cita pagada en efectivo.
-- 2) `bookings.devuelto_en` / `devuelto_por` guardan cuándo y quién devolvió.
--
-- Aditiva e idempotente.

-- 1) Concepto DEVOLUCION en caja_movimientos
DO $$
DECLARE
  c record;
BEGIN
  -- Elimina la restricción vieja (cualquiera sea su nombre) que no incluye DEVOLUCION
  FOR c IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'public.caja_movimientos'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) ILIKE '%concepto%'
  LOOP
    EXECUTE format('ALTER TABLE public.caja_movimientos DROP CONSTRAINT %I', c.conname);
  END LOOP;

  ALTER TABLE public.caja_movimientos
    ADD CONSTRAINT caja_concepto_valido
    CHECK (concepto IN (
      'SERVICIO', 'PRODUCTO', 'PROPINA', 'ALQUILER',
      'COMISION', 'INSUMO', 'NOMINA', 'OTRO', 'DEVOLUCION'
    ));
END $$;

-- 2) Marcas de devolución en la cita
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS devuelto_en TIMESTAMPTZ;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS devuelto_por INTEGER REFERENCES public.usuarios(id) ON DELETE SET NULL;

-- 3) Lo devuelto no bloquea la agenda ni se puede cobrar/calificar de nuevo.
--    (El estado NO_ASISTIO no tiene CHECK en bookings.estado; no hay que alterarlo.)
COMMENT ON COLUMN public.bookings.devuelto_en IS 'Momento en que se devolvió en caja el efectivo de una cita AT_SALON.';
COMMENT ON COLUMN public.bookings.devuelto_por IS 'Usuario (dueño/admin/recepción) que registró la devolución.';
