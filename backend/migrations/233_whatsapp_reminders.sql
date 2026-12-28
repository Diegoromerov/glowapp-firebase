-- 233: WhatsApp F1 — recordatorios de cita 24 h / 2 h.
-- Solo agrega índices de apoyo; no cambia columnas ni constraints existentes.
--   · claim del ledger de recordatorios por (kind, canal, estado, fecha).
--   · búsqueda de opt-in vigente por teléfono (el índice único ya existe).
-- Idempotente: segura para el arranque (prepareRlsDatabase.js la reejecuta).

DO $$
BEGIN
  IF to_regclass('public.booking_reminder_deliveries') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_booking_reminder_whatsapp_claim
      ON booking_reminder_deliveries (reminder_kind, channel, status, attempted_at DESC);
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public.whatsapp_optins') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_whatsapp_optins_phone_vigente
      ON whatsapp_optins (phone_e164) WHERE revoked_at IS NULL;
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public.whatsapp_messages') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_phone_out
      ON whatsapp_messages (phone_e164, creado_en DESC) WHERE direction = 'OUT';
  END IF;
END $$;
