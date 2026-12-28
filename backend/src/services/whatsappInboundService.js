// backend/src/services/whatsappInboundService.js
//
// Procesa los eventos del webhook de WhatsApp Cloud API ya verificados:
//   · mensajes entrantes → resolver salón (número dedicado → REF-<id> → hilo →
//     último booking del teléfono) → upsert del hilo (ventana 24 h) → INSERT
//     idempotente en whatsapp_messages (ON CONFLICT (wamid) DO NOTHING).
//   · estados (sent/delivered/read/failed) → actualizar el mensaje saliente.
// No envía nada ni llama a IA (eso es F1/F2). Nunca cruza datos entre salones.

'use strict';

const { maskPhone } = require('./whatsappSignature');

const ESTADOS_META = Object.freeze({
  sent: 'SENT',
  delivered: 'DELIVERED',
  read: 'READ',
  failed: 'FAILED',
});

/** Extrae mensajes y estados del cuerpo del webhook (formato Meta). */
function parseWebhook(body) {
  const mensajes = [];
  const estados = [];
  const entries = Array.isArray(body && body.entry) ? body.entry : [];
  for (const entry of entries) {
    const cambios = Array.isArray(entry && entry.changes)
      ? entry.changes
      : Array.isArray(entry && entry.change)
        ? entry.change
        : [];
    for (const change of cambios) {
      const value = change && change.value ? change.value : null;
      if (!value) continue;
      const phoneNumberId =
        value.metadata && value.metadata.phone_number_id ? String(value.metadata.phone_number_id) : null;
      for (const m of Array.isArray(value.messages) ? value.messages : []) {
        if (!m || !m.id || !m.from) continue;
        const reply = m.interactive && m.interactive.button_reply ? m.interactive.button_reply : null;
        mensajes.push({
          wamid: String(m.id),
          from: String(m.from),
          phoneNumberId,
          tipo: String(m.type || 'text'),
          texto: m.text && typeof m.text.body === 'string' ? m.text.body : null,
          boton: m.button ? String(m.button.text || '') : reply ? String(reply.title || '') : null,
          botonId: reply ? String(reply.id || '') : null,
          botonPayload: m.button && m.button.payload ? String(m.button.payload) : reply ? String(reply.id || '') : null,
          timestamp: m.timestamp ? new Date(Number(m.timestamp) * 1000) : null,
        });
      }
      for (const s of Array.isArray(value.statuses) ? value.statuses : []) {
        if (!s || !s.id) continue;
        estados.push({
          wamid: String(s.id),
          status: String(s.status || '').toLowerCase(),
          errorCode: s.errors && s.errors[0] && s.errors[0].code != null ? String(s.errors[0].code) : null,
          phoneNumberId,
        });
      }
    }
  }
  return { mensajes, estados };
}

/** Resuelve a qué salón pertenece un mensaje entrante (por prioridad). */
async function resolverSalon(client, msg) {
  if (msg.phoneNumberId) {
    const r = await client.query(
      `SELECT wa.salon_id, COALESCE(bp.tenant_id, 'default') AS tenant_id
         FROM whatsapp_accounts wa
         JOIN salones s ON s.id = wa.salon_id
         LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
        WHERE wa.phone_number_id = $1 AND wa.mode = 'DEDICATED' AND wa.status = 'ACTIVE'
        LIMIT 1`,
      [msg.phoneNumberId]
    );
    if (r.rows[0]) {
      return { salonId: Number(r.rows[0].salon_id), tenantId: r.rows[0].tenant_id, origen: 'dedicado' };
    }
  }
  if (msg.texto) {
    const m = /\bREF-(\d{1,10})\b/i.exec(msg.texto);
    if (m) {
      const r = await client.query(
        `SELECT s.id AS salon_id, COALESCE(bp.tenant_id, 'default') AS tenant_id
           FROM salones s
           LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
          WHERE s.id = $1
          LIMIT 1`,
        [Number(m[1])]
      );
      if (r.rows[0]) {
        return { salonId: Number(r.rows[0].salon_id), tenantId: r.rows[0].tenant_id, origen: 'ref' };
      }
    }
  }
  const th = await client.query(
    `SELECT salon_id, tenant_id FROM whatsapp_threads
      WHERE phone_e164 = $1 ORDER BY actualizado_en DESC LIMIT 1`,
    [msg.from]
  );
  if (th.rows[0]) {
    return { salonId: Number(th.rows[0].salon_id), tenantId: th.rows[0].tenant_id, origen: 'hilo' };
  }
  const digitos = String(msg.from || '').replace(/\D/g, '').slice(-10);
  if (digitos.length === 10) {
    const bk = await client.query(
      `SELECT s.id AS salon_id, COALESCE(bp.tenant_id, 'default') AS tenant_id
         FROM usuarios u
         JOIN bookings b ON b.client_id = u.id
         JOIN salones s ON s.business_profile_id = b.business_profile_id
         LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
        WHERE RIGHT(REGEXP_REPLACE(COALESCE(u.phone, ''), '\\D', '', 'g'), 10) = $1
        ORDER BY b.created_at DESC
        LIMIT 1`,
      [digitos]
    );
    if (bk.rows[0]) {
      return { salonId: Number(bk.rows[0].salon_id), tenantId: bk.rows[0].tenant_id, origen: 'booking' };
    }
  }
  return { salonId: null, tenantId: 'whatsapp-shared', origen: 'sin_salon' };
}

async function procesarConCliente(body, client, logger) {
  const { mensajes, estados } = parseWebhook(body);
  const resumen = { inbound: 0, duplicados: 0, estados: 0, sinSalon: 0 };

  for (const msg of mensajes) {
    const inicio = Date.now();
    try {
      const destino = await resolverSalon(client, msg);
      const kind = msg.tipo === 'interactive' || msg.tipo === 'button' ? 'INTERACTIVE' : 'TEXT';
      let threadId = null;
      if (destino.salonId) {
        const th = await client.query(
          `INSERT INTO whatsapp_threads
             (tenant_id, salon_id, phone_e164, last_inbound_at, window_expires_at, actualizado_en)
           VALUES ($1, $2, $3, NOW(), NOW() + INTERVAL '24 hours', NOW())
           ON CONFLICT (salon_id, phone_e164) DO UPDATE
             SET last_inbound_at = NOW(),
                 window_expires_at = NOW() + INTERVAL '24 hours',
                 actualizado_en = NOW()
           RETURNING id`,
          [destino.tenantId, destino.salonId, msg.from]
        );
        threadId = th.rows[0] ? th.rows[0].id : null;
      }
      const ins = await client.query(
        `INSERT INTO whatsapp_messages
           (tenant_id, salon_id, thread_id, direction, wamid, phone_e164, kind, status, payload)
         VALUES ($1, $2, $3, 'IN', $4, $5, $6, 'DELIVERED', $7::jsonb)
         ON CONFLICT (wamid) DO NOTHING
         RETURNING id`,
        [
          destino.tenantId,
          destino.salonId,
          threadId,
          msg.wamid,
          msg.from,
          kind,
          JSON.stringify({
            tipo: msg.tipo,
            texto: msg.texto,
            boton: msg.boton,
            boton_id: msg.botonId,
            boton_payload: msg.botonPayload,
            phone_number_id: msg.phoneNumberId,
          }),
        ]
      );
      if (!ins.rows || ins.rows.length === 0) {
        resumen.duplicados += 1;
      } else {
        resumen.inbound += 1;
        if (!destino.salonId) resumen.sinSalon += 1;
        if (destino.salonId && msg.botonPayload) {
          const { procesarRespuestaBoton } = require('./whatsappReminderService');
          await procesarRespuestaBoton({
            client,
            payloadBoton: msg.botonPayload,
            salonId: destino.salonId,
            tenantId: destino.tenantId,
            threadId,
            from: msg.from,
            logger,
          }).catch((e) =>
            logger.error(
              JSON.stringify({ evento: 'wa_boton_error', motivo: String(e.message || e).slice(0, 160) })
            )
          );
        }
      }
      logger.log(
        JSON.stringify({
          evento: 'wa_in',
          salonId: destino.salonId,
          origen: destino.origen,
          tipo: msg.tipo,
          phone: maskPhone(msg.from),
          ms: Date.now() - inicio,
        })
      );
    } catch (e) {
      logger.error(JSON.stringify({ evento: 'wa_in_error', motivo: String(e.message || e).slice(0, 160) }));
    }
  }

  for (const st of estados) {
    try {
      const nuevo = ESTADOS_META[st.status] || null;
      if (!nuevo) continue;
      const r = await client.query(
        `UPDATE whatsapp_messages
            SET status = $1,
                error_code = COALESCE($2, error_code),
                actualizado_en = NOW()
          WHERE wamid = $3 AND direction = 'OUT'`,
        [nuevo, st.errorCode, st.wamid]
      );
      resumen.estados += 1;
      if ((r.rowCount || 0) === 0) {
        logger.warn(JSON.stringify({ evento: 'wa_status_huerfano', status: st.status }));
      }
    } catch (e) {
      logger.error(JSON.stringify({ evento: 'wa_status_error', motivo: String(e.message || e).slice(0, 160) }));
    }
  }

  return resumen;
}

/**
 * Punto de entrada del webhook. Si no se inyecta client, corre dentro de
 * runAsSystem (rol app_system con BYPASSRLS) como los jobs del servidor.
 */
async function procesarEventos(body, { client, logger = console } = {}) {
  if (client) return procesarConCliente(body, client, logger);
  const { pool, systemPool } = require('../config/db');
  const { runAsSystem } = require('../config/tenantRouting');
  return runAsSystem({ pool, systemPool }, (c) => procesarConCliente(body, c, logger));
}

module.exports = { parseWebhook, procesarConCliente, procesarEventos, resolverSalon, ESTADOS_META };
