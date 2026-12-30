-- Migración 246: Baseline y ventana de cierre para loop de aprendizaje real de insights
ALTER TABLE salon_insight_actions ADD COLUMN IF NOT EXISTS baseline_json JSONB NULL;
ALTER TABLE salon_insight_actions ADD COLUMN IF NOT EXISTS ventana_dias INTEGER NOT NULL DEFAULT 7;
ALTER TABLE salon_insight_actions ADD COLUMN IF NOT EXISTS cerrado_en TIMESTAMPTZ NULL;

CREATE INDEX IF NOT EXISTS idx_sia_pendiente_cierre
  ON salon_insight_actions (ejecutada_en)
  WHERE cerrado_en IS NULL;
