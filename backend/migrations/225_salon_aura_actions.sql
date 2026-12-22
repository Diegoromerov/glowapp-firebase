-- 225: Aura F3 — propuestas de acciones (escritura) con confirmación y auditoría.
-- Cada propuesta se guarda con un token de un solo uso; el usuario confirma o
-- cancela desde la hoja de Aura. Una fila = quién pidió qué, con qué parámetros
-- y en qué terminó (ejecutada, rechazada o error).

CREATE TABLE IF NOT EXISTS salon_aura_actions (
  id BIGSERIAL PRIMARY KEY,
  token VARCHAR(64) NOT NULL,
  tenant_id VARCHAR(64) NOT NULL,
  salon_id INTEGER NOT NULL REFERENCES salones(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  accion VARCHAR(40) NOT NULL,
  parametros JSONB NOT NULL DEFAULT '{}'::jsonb,
  resumen TEXT NOT NULL DEFAULT '',
  estado VARCHAR(16) NOT NULL DEFAULT 'PROPUESTA'
    CHECK (estado IN ('PROPUESTA','EN_CURSO','EJECUTADA','RECHAZADA','ERROR')),
  resultado JSONB NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ejecutado_en TIMESTAMPTZ NULL,
  CONSTRAINT uq_aura_action_token UNIQUE (tenant_id, salon_id, token)
);

CREATE INDEX IF NOT EXISTS idx_salon_aura_actions_salon
  ON salon_aura_actions (salon_id, creado_en DESC);

ALTER TABLE salon_aura_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE salon_aura_actions FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
     WHERE c.relname = 'salon_aura_actions'
  ) THEN
    CREATE POLICY tenant_isolation_aura_actions ON salon_aura_actions
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
  END IF;
END $$;
