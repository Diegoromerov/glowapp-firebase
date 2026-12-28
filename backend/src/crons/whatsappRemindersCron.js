// backend/src/crons/whatsappRemindersCron.js
//
// Cron de recordatorios de cita por WhatsApp (F1): cada 5 min (configurable
// con WHATSAPP_REMINDERS_INTERVAL_MS) busca citas futuras con opt-in vigente y
// encola la plantilla UTILITY 24 h / 2 h. El envío lo hace el worker de la
// outbox (whatsappOutboxCron). Si Cloud API no está configurado no hace nada.

'use strict';

const { pool, systemPool } = require('../config/db');
const { runAsSystem } = require('../config/tenantRouting');
const waClient = require('../services/whatsappClient');
const { encolarRecordatorios } = require('../services/whatsappReminderService');

let timer = null;

function clienteSistema() {
  return {
    query: (sql, params) => runAsSystem({ pool, systemPool }, (c) => c.query(sql, params)),
  };
}

async function ejecutarWhatsappRecordatorios({ ahora, env = process.env } = {}) {
  if (!waClient.isConfigured()) return { omitido: 'no_configurado' };
  try {
    const r = await encolarRecordatorios({ client: clienteSistema(), ahora, env });
    if (r.encolados > 0) {
      console.log(JSON.stringify({ evento: 'wa_rem_cron', ...r }));
    }
    return r;
  } catch (e) {
    console.error(
      JSON.stringify({ evento: 'wa_rem_cron_error', motivo: String(e.message || e).slice(0, 160) })
    );
    return { error: e.message };
  }
}

function iniciarWhatsappRemindersCron() {
  if (timer) return timer;
  const ms =
    Number(process.env.WHATSAPP_REMINDERS_INTERVAL_MS) > 0
      ? Math.max(60000, Number(process.env.WHATSAPP_REMINDERS_INTERVAL_MS))
      : 5 * 60 * 1000;
  console.log(`[WA REMINDERS] recordatorios de cita cada ${Math.round(ms / 1000)} s`);
  timer = setInterval(() => {
    ejecutarWhatsappRecordatorios().catch(() => {});
  }, ms);
  if (timer.unref) timer.unref();
  return timer;
}

module.exports = { iniciarWhatsappRemindersCron, ejecutarWhatsappRecordatorios };
