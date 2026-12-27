-- 231: Índice para las preguntas frecuentes de Aura (getFaq agrupa por
-- intención y ordena por fecha dentro de un salón).
-- Idempotente: segura para el arranque (prepareRlsDatabase.js la reejecuta).

CREATE INDEX IF NOT EXISTS idx_salon_aura_queries_intencion
  ON salon_aura_queries (salon_id, intencion, creado_en DESC);
