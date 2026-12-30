-- 244: Business Intelligence — Insights, acciones y reportes para tab "Inteligencia de Negocio".
-- Permite a Aura IA generar hallazgos accionables, que el dueño/gerente confirme y se auditen resultados.

-- 1) Insights generados por motor analítico (reglas + LLM opcional)
CREATE TABLE IF NOT EXISTS salon_insights (
  id BIGSERIAL PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  salon_id INTEGER NOT NULL REFERENCES salones(id) ON DELETE CASCADE,
  tipo VARCHAR(30) NOT NULL
    CHECK (tipo IN ('revenue','occupancy','retention','inventory','staff','cashflow','gap','cross_sell')),
  severidad VARCHAR(16) NOT NULL
    CHECK (severidad IN ('critica','atencion','oportunidad')),
  hallazgo TEXT NOT NULL,                          -- 1 frase en lenguaje gerente
  evidencia_json JSONB NOT NULL DEFAULT '{}'::jsonb,  -- {query, params, rows[], resumen}
  accion_propuesta JSONB NOT NULL DEFAULT '{}'::jsonb, -- {tipo, parametros, labelBoton}
  impacto_estimado_cop BIGINT NOT NULL DEFAULT 0,    -- COP, puede ser negativo (ahorro)
  confianza REAL NOT NULL DEFAULT 0.5,               -- 0-1, peso de la regla
  estado VARCHAR(16) NOT NULL DEFAULT 'nuevo'
    CHECK (estado IN ('nuevo','visto','ejecutado','descartado','expirado')),
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expira_en TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '7 days'),
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb    -- {periodoAnalisis, kpisClave}
);

CREATE INDEX IF NOT EXISTS idx_salon_insights_salon
  ON salon_insights (salon_id, estado, creado_en DESC);

CREATE INDEX IF NOT EXISTS idx_salon_insights_tipo_severidad
  ON salon_insights (salon_id, tipo, severidad, creado_en DESC);

ALTER TABLE salon_insights ENABLE ROW LEVEL SECURITY;
ALTER TABLE salon_insights FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
     WHERE c.relname = 'salon_insights'
  ) THEN
    CREATE POLICY tenant_isolation_salon_insights ON salon_insights
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
  END IF;
END $$;

-- 2) Trazabilidad de decisiones sobre insights (loop de aprendizaje)
CREATE TABLE IF NOT EXISTS salon_insight_actions (
  id BIGSERIAL PRIMARY KEY,
  insight_id BIGINT NOT NULL REFERENCES salon_insights(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  accion VARCHAR(16) NOT NULL
    CHECK (accion IN ('confirmar','descartar','programar')),
  parametros_extra JSONB NULL,           -- overrides si el usuario ajusta la propuesta
  ejecutada_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resultado_real_json JSONB NULL,        -- {real_impacto_cop, real_metricas, notas}
  notas TEXT NULL
);

CREATE INDEX IF NOT EXISTS idx_salon_insight_actions_insight
  ON salon_insight_actions (insight_id, ejecutada_en DESC);

CREATE INDEX IF NOT EXISTS idx_salon_insight_actions_user
  ON salon_insight_actions (user_id, ejecutada_en DESC);

ALTER TABLE salon_insight_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE salon_insight_actions FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
     WHERE c.relname = 'salon_insight_actions'
  ) THEN
    CREATE POLICY tenant_isolation_salon_insight_actions ON salon_insight_actions
      USING (
        insight_id IN (
          SELECT id FROM salon_insights
           WHERE tenant_id = current_setting('app.tenant_id', true)
        )
      )
      WITH CHECK (
        insight_id IN (
          SELECT id FROM salon_insights
           WHERE tenant_id = current_setting('app.tenant_id', true)
        )
      );
  END IF;
END $$;

-- 3) Reportes PDF generados (historial + descarga)
CREATE TABLE IF NOT EXISTS salon_reports (
  id BIGSERIAL PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  salon_id INTEGER NOT NULL REFERENCES salones(id) ON DELETE CASCADE,
  tipo VARCHAR(20) NOT NULL
    CHECK (tipo IN ('diario','semanal','mensual','personalizado')),
  periodo_inicio DATE NOT NULL,
  periodo_fin DATE NOT NULL,
  pdf_path TEXT NOT NULL,                 -- ruta en storage (R2/S3/local)
  generado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  generado_por INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE SET NULL,
  estado VARCHAR(16) NOT NULL DEFAULT 'generado'
    CHECK (estado IN ('generando','generado','error','expirado')),
  error_mensaje TEXT NULL
);

CREATE INDEX IF NOT EXISTS idx_salon_reports_salon
  ON salon_reports (salon_id, tipo, periodo_inicio DESC);

ALTER TABLE salon_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE salon_reports FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
     WHERE c.relname = 'salon_reports'
  ) THEN
    CREATE POLICY tenant_isolation_salon_reports ON salon_reports
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
  END IF;
END $$;