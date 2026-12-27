-- 232: WhatsApp Cloud API — fundación multi-tenant (F0).
--   · Habilita el canal WHATSAPP en el ledger de recordatorios existente.
--   · Cuentas de WhatsApp (número compartido de GlowApp o número propio del salón).
--   · Preferencias del salón (activar notificaciones/IA).
--   · Consentimiento (Ley 1581) por teléfono y salón.
--   · Hilos de conversación (ventana de 24 h y estado IA/handoff).
--   · Mensajes: log + outbox (QUEUED → SENDING → SENT → DELIVERED/READ/FAILED).
-- Idempotente: segura para el arranque (prepareRlsDatabase.js la reejecuta).

DO $$
BEGIN
  -- La tabla 192 puede no existir en bases nuevas/CI (su runner es aparte).
  IF to_regclass('public.booking_reminder_deliveries') IS NOT NULL THEN
    ALTER TABLE booking_reminder_deliveries
      DROP CONSTRAINT IF EXISTS booking_reminder_deliveries_channel_check;
    ALTER TABLE booking_reminder_deliveries
      ADD CONSTRAINT booking_reminder_deliveries_channel_check
      CHECK (channel IN ('PUSH', 'EMAIL', 'WHATSAPP'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS whatsapp_accounts (
  id BIGSERIAL PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  salon_id INTEGER NOT NULL REFERENCES salones(id) ON DELETE CASCADE,
  mode VARCHAR(12) NOT NULL DEFAULT 'SHARED' CHECK (mode IN ('SHARED','DEDICATED')),
  waba_id VARCHAR(64),
  phone_number_id VARCHAR(64),
  display_phone VARCHAR(32),
  access_token_enc TEXT,
  status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','PAUSED','REVOKED')),
  quality_rating VARCHAR(12),
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_whatsapp_accounts_salon UNIQUE (salon_id)
);
CREATE INDEX IF NOT EXISTS idx_whatsapp_accounts_phone
  ON whatsapp_accounts (phone_number_id);

CREATE TABLE IF NOT EXISTS whatsapp_salon_settings (
  salon_id INTEGER PRIMARY KEY REFERENCES salones(id) ON DELETE CASCADE,
  tenant_id VARCHAR(64) NOT NULL,
  notificaciones_activas BOOLEAN NOT NULL DEFAULT FALSE,
  recordatorio_24h BOOLEAN NOT NULL DEFAULT TRUE,
  recordatorio_2h BOOLEAN NOT NULL DEFAULT TRUE,
  ia_activa BOOLEAN NOT NULL DEFAULT FALSE,
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actualizado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS whatsapp_optins (
  id BIGSERIAL PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  salon_id INTEGER REFERENCES salones(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  phone_e164 VARCHAR(20) NOT NULL,
  consent_text TEXT NOT NULL,
  source VARCHAR(24) NOT NULL DEFAULT 'booking_form',
  consented_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_whatsapp_optins_phone_salon
  ON whatsapp_optins (phone_e164, COALESCE(salon_id, 0));
CREATE INDEX IF NOT EXISTS idx_whatsapp_optins_salon
  ON whatsapp_optins (salon_id) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS whatsapp_threads (
  id BIGSERIAL PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  salon_id INTEGER NOT NULL REFERENCES salones(id) ON DELETE CASCADE,
  phone_e164 VARCHAR(20) NOT NULL,
  last_inbound_at TIMESTAMPTZ,
  window_expires_at TIMESTAMPTZ,
  state JSONB NOT NULL DEFAULT '{}'::jsonb,
  handoff_user_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_whatsapp_threads_salon_phone UNIQUE (salon_id, phone_e164)
);
CREATE INDEX IF NOT EXISTS idx_whatsapp_threads_phone
  ON whatsapp_threads (phone_e164, actualizado_en DESC);

CREATE TABLE IF NOT EXISTS whatsapp_messages (
  id BIGSERIAL PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  salon_id INTEGER REFERENCES salones(id) ON DELETE SET NULL,
  thread_id BIGINT REFERENCES whatsapp_threads(id) ON DELETE SET NULL,
  direction VARCHAR(8) NOT NULL CHECK (direction IN ('IN','OUT')),
  wamid VARCHAR(128),
  phone_e164 VARCHAR(20),
  kind VARCHAR(16) NOT NULL CHECK (kind IN ('TEMPLATE','TEXT','INTERACTIVE','STATUS')),
  template_name VARCHAR(80),
  category VARCHAR(16) CHECK (category IS NULL OR category IN ('UTILITY','MARKETING','AUTHENTICATION','SERVICE')),
  status VARCHAR(16) NOT NULL DEFAULT 'QUEUED'
    CHECK (status IN ('QUEUED','SENDING','SENT','DELIVERED','READ','FAILED')),
  error_code VARCHAR(80),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at TIMESTAMPTZ,
  payload JSONB,
  cost_amount NUMERIC(10,4),
  cost_currency CHAR(3),
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_whatsapp_messages_wamid
  ON whatsapp_messages (wamid);
CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_outbox
  ON whatsapp_messages (next_attempt_at, creado_en)
  WHERE direction = 'OUT' AND status = 'QUEUED';
CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_salon
  ON whatsapp_messages (salon_id, creado_en DESC);
CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_thread
  ON whatsapp_messages (thread_id, creado_en DESC);

-- RLS FORCE por tenant_id (mismo patrón que las tablas de Aura). El webhook y
-- el worker usan runAsSystem (rol app_system con BYPASSRLS).
ALTER TABLE whatsapp_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_accounts FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
                  WHERE c.relname = 'whatsapp_accounts') THEN
    CREATE POLICY tenant_isolation_whatsapp_accounts ON whatsapp_accounts
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
  END IF;
END $$;

ALTER TABLE whatsapp_salon_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_salon_settings FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
                  WHERE c.relname = 'whatsapp_salon_settings') THEN
    CREATE POLICY tenant_isolation_whatsapp_salon_settings ON whatsapp_salon_settings
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
  END IF;
END $$;

ALTER TABLE whatsapp_optins ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_optins FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
                  WHERE c.relname = 'whatsapp_optins') THEN
    CREATE POLICY tenant_isolation_whatsapp_optins ON whatsapp_optins
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
  END IF;
END $$;

ALTER TABLE whatsapp_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_threads FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
                  WHERE c.relname = 'whatsapp_threads') THEN
    CREATE POLICY tenant_isolation_whatsapp_threads ON whatsapp_threads
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
  END IF;
END $$;

ALTER TABLE whatsapp_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_messages FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
                  WHERE c.relname = 'whatsapp_messages') THEN
    CREATE POLICY tenant_isolation_whatsapp_messages ON whatsapp_messages
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_system') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON whatsapp_accounts TO app_system;
    GRANT SELECT, INSERT, UPDATE, DELETE ON whatsapp_salon_settings TO app_system;
    GRANT SELECT, INSERT, UPDATE, DELETE ON whatsapp_optins TO app_system;
    GRANT SELECT, INSERT, UPDATE, DELETE ON whatsapp_threads TO app_system;
    GRANT SELECT, INSERT, UPDATE, DELETE ON whatsapp_messages TO app_system;
    GRANT USAGE, SELECT ON SEQUENCE whatsapp_accounts_id_seq TO app_system;
    GRANT USAGE, SELECT ON SEQUENCE whatsapp_optins_id_seq TO app_system;
    GRANT USAGE, SELECT ON SEQUENCE whatsapp_threads_id_seq TO app_system;
    GRANT USAGE, SELECT ON SEQUENCE whatsapp_messages_id_seq TO app_system;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rls_user') THEN
    GRANT SELECT ON whatsapp_accounts, whatsapp_salon_settings, whatsapp_optins,
      whatsapp_threads, whatsapp_messages TO app_rls_user;
  END IF;
END $$;
