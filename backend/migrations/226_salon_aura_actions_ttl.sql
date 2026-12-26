-- 226: Aura F3 — vencimiento de propuestas y detección de ejecuciones colgadas.
-- Una propuesta de escritura (caja, cita, adelanto, sin cita) vale 30 minutos:
-- confirmar una propuesta vieja podía agendar una cita en el pasado o registrar
-- un movimiento de caja en el día equivocado. Además, si el proceso muere entre
-- el reclamo (EN_CURSO) y el cierre, la fila quedaba en EN_CURSO para siempre.
--
-- Idempotente: segura para el arranque (prepareRlsDatabase.js la reejecuta).

ALTER TABLE salon_aura_actions
  ADD COLUMN IF NOT EXISTS expira_en TIMESTAMPTZ;

ALTER TABLE salon_aura_actions
  ADD COLUMN IF NOT EXISTS en_curso_desde TIMESTAMPTZ;

-- Filas históricas: vencen 30 minutos después de haberse creado.
UPDATE salon_aura_actions
   SET expira_en = creado_en + INTERVAL '30 minutes'
 WHERE expira_en IS NULL;

ALTER TABLE salon_aura_actions
  ALTER COLUMN expira_en SET DEFAULT (NOW() + INTERVAL '30 minutes');
ALTER TABLE salon_aura_actions
  ALTER COLUMN expira_en SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_salon_aura_actions_pendientes
  ON salon_aura_actions (salon_id, estado, creado_en DESC);
