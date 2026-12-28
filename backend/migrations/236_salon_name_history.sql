-- Historial y cola de revisión de cambios de nombre comercial del salón.
-- Reglas en backend/src/services/salonNameService.js:
--   · aprobado: el cambio se aplicó (máximo 2 por salón cada 365 días)
--   · pendiente: nombre sospechoso en cola de revisión (el salón conserva el anterior)
--   · rechazado: revisión negativa de GlowApp / soporte
CREATE TABLE IF NOT EXISTS public.salon_name_history (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id          INTEGER NOT NULL REFERENCES public.salones(id) ON DELETE CASCADE,
  nombre_anterior   VARCHAR(150),
  nombre_nuevo      VARCHAR(150) NOT NULL,
  estado            VARCHAR(20) NOT NULL DEFAULT 'aprobado'
                    CHECK (estado IN ('aprobado', 'pendiente', 'rechazado')),
  motivo_revision   TEXT,
  cambiado_por      INTEGER REFERENCES public.usuarios(id) ON DELETE SET NULL,
  origen            VARCHAR(20) NOT NULL DEFAULT 'dueno'
                    CHECK (origen IN ('dueno', 'soporte', 'sistema')),
  revisado_por      INTEGER REFERENCES public.usuarios(id) ON DELETE SET NULL,
  revisado_en       TIMESTAMPTZ,
  creado_en         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_salon_name_history_salon_creado
  ON public.salon_name_history (salon_id, creado_en DESC);

CREATE INDEX IF NOT EXISTS idx_salon_name_history_pendientes
  ON public.salon_name_history (creado_en ASC)
  WHERE estado = 'pendiente';
