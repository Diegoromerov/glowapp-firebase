// backend/src/crons/whatsappOutboxCron.js
//
// Arranca el worker de la outbox de WhatsApp cada 30 s (configurable con
// WHATSAPP_OUTBOX_INTERVAL_MS). Si Cloud API no está configurado, no hace
// nada: las filas QUEUED esperan a que se carguen las credenciales.

'use strict';

const { pool, systemPool } = require('../config/db');
const { runAsSystem } = require('../config/tenantRouting');
const waClient = require('../services/whatsappClient');
const { processOutbox } = require('../services/whatsappOutboxService');

let timer = null;

/** Cliente con los mismos métodos que pg.Client pero ejecutando como app_system. */
function clienteSistema() {
  return {
    query: (sql, params) => runAsSystem({ pool, systemPool }, (c) => c.query(sql, params)),
  };
}

async function ejecutarWhatsappOutbox() {
  if (!waClient.isConfigured()) return { omitido: 'no_configurado' };
  try {
    const r = await processOutbox({ client: clienteSistema(), waClient });
    if (r.reclamados > 0) {
      console.log(JSON.stringify({ evento: 'wa_outbox', ...r }));
    }
    return r;
  } catch (e) {
    console.error(JSON.stringify({ evento: 'wa_outbox_error', motivo: String(e.message || e).slice(0, 160) }));
    return { error: e.message };
  }
}

function iniciarWhatsappOutboxCron() {
  if (timer) return timer;
  const ms =
    Number(process.env.WHATSAPP_OUTBOX_INTERVAL_MS) > 0
      ? Number(process.env.WHATSAPP_OUTBOX_INTERVAL_MS)
      : 30000;
  console.log(`[WA OUTBOX] worker cada ${Math.max(1, Math.round(ms / 1000))} s`);
  timer = setInterval(() => {
    ejecutarWhatsappOutbox().catch(() => {});
  }, ms);
  if (timer.unref) timer.unref();
  return timer;
}

module.exports = { iniciarWhatsappOutboxCron, ejecutarWhatsappOutbox };
