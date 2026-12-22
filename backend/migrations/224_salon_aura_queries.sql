-- 224: Registro de consultas a Aura del salón ("Preguntas frecuentes de tu salón").
-- F1: Aura responde consultas de lectura (caja, agenda, liquidaciones) y guarda
-- cada pregunta por salón para sugerir las más frecuentes.

CREATE TABLE IF NOT EXISTS salon_aura_queries (
  id BIGSERIAL PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  salon_id INTEGER NOT NULL REFERENCES salones(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  pregunta TEXT NOT NULL,
  intencion VARCHAR(40) NOT NULL,
  canal VARCHAR(12) NOT NULL DEFAULT 'texto'
    CHECK (canal IN ('texto','voz')),
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_salon_aura_queries_salon
  ON salon_aura_queries (salon_id, creado_en DESC);

ALTER TABLE salon_aura_queries ENABLE ROW LEVEL SECURITY;
ALTER TABLE salon_aura_queries FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
     WHERE c.relname = 'salon_aura_queries'
  ) THEN
    CREATE POLICY tenant_isolation_aura_queries ON salon_aura_queries
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
  END IF;
END $$;

-- F2: curaduría del dueño/admin sobre las preguntas frecuentes (fijar, ocultar
-- o renombrar una intención). Sin fila = comportamiento por frecuencia.
CREATE TABLE IF NOT EXISTS salon_aura_faq (
  salon_id INTEGER NOT NULL REFERENCES salones(id) ON DELETE CASCADE,
  intencion VARCHAR(40) NOT NULL,
  tenant_id VARCHAR(64) NOT NULL,
  pregunta VARCHAR(160) NOT NULL,
  fijada BOOLEAN NOT NULL DEFAULT FALSE,
  oculta BOOLEAN NOT NULL DEFAULT FALSE,
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (salon_id, intencion)
);

ALTER TABLE salon_aura_faq ENABLE ROW LEVEL SECURITY;
ALTER TABLE salon_aura_faq FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
     WHERE c.relname = 'salon_aura_faq'
  ) THEN
    CREATE POLICY tenant_isolation_aura_faq ON salon_aura_faq
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
  END IF;
END $$;
