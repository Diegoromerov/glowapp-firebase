// backend/src/services/whatsappOutboxService.js
//
// Worker de la outbox de WhatsApp: reclama filas OUT en QUEUED
// (FOR UPDATE SKIP LOCKED), envía por el cliente de Cloud API y actualiza
// estado. 4xx de Meta (plantilla inválida, número inválido) = fallo permanente;
// 429/5xx/red = reintento con backoff 1, 5 y 30 minutos hasta 3 intentos.

'use strict';

const BACKOFF_MIN = Object.freeze([1, 5, 30]);

async function processOutbox({ client, waClient, limit = 20, ahora = new Date(), logger = console } = {}) {
  const resultado = { reclamados: 0, enviados: 0, reintentos: 0, fallidos: 0 };
  if (!client || !waClient) return resultado;
  if (typeof waClient.isConfigured === 'function' && !waClient.isConfigured()) {
    return { ...resultado, omitido: 'no_configurado' };
  }

  const claim = await client.query(
    `WITH c AS (
       SELECT id FROM whatsapp_messages
        WHERE direction = 'OUT' AND status = 'QUEUED' AND attempts < 3
          AND (next_attempt_at IS NULL OR next_attempt_at <= $2)
        ORDER BY creado_en ASC
        LIMIT $1
        FOR UPDATE SKIP LOCKED
     )
     UPDATE whatsapp_messages m
        SET status = 'SENDING', attempts = m.attempts + 1, actualizado_en = NOW()
       FROM c
      WHERE m.id = c.id
     RETURNING m.*`,
    [limit, ahora]
  );
  const filas = (claim && claim.rows) || [];
  resultado.reclamados = filas.length;

  for (const fila of filas) {
    const payload = fila.payload || {};
    try {
      let res;
      if (fila.kind === 'TEMPLATE') {
        res = await waClient.sendTemplate({
          to: fila.phone_e164,
          templateName: fila.template_name,
          language: payload.language || 'es',
          components: payload.components,
          phoneNumberId: payload.phone_number_id,
        });
      } else {
        res = await waClient.sendText({
          to: fila.phone_e164,
          text: payload.text || payload.body || '',
          phoneNumberId: payload.phone_number_id,
        });
      }
      const wamid = res && res.wamid ? res.wamid : null;
      await client.query(
        `UPDATE whatsapp_messages
            SET status = 'SENT', wamid = $2, error_code = NULL, actualizado_en = NOW()
          WHERE id = $1 AND status = 'SENDING'`,
        [fila.id, wamid]
      );
      if (payload.delivery_id) {
        await client.query(
          `UPDATE booking_reminder_deliveries
              SET status = 'SENT', provider_message_id = $2, error_code = NULL
            WHERE id = $1 AND status IN ('PENDING', 'FAILED')`,
          [payload.delivery_id, wamid]
        );
      }
      resultado.enviados += 1;
    } catch (e) {
      const status = e && e.status;
      const permanente =
        (status >= 400 && status < 500 && status !== 429) || (e && e.code === 'INVALID_ARGS');
      const attempts = Number(fila.attempts) || 1;
      const codigo = String((e && (e.code || e.message)) || 'ERROR').slice(0, 80);
      if (permanente || attempts >= 3) {
        await client.query(
          `UPDATE whatsapp_messages
              SET status = 'FAILED', error_code = $2, actualizado_en = NOW()
            WHERE id = $1 AND status = 'SENDING'`,
          [fila.id, codigo]
        );
        if (payload.delivery_id) {
          await client.query(
            `UPDATE booking_reminder_deliveries
                SET status = 'FAILED', error_code = $2
              WHERE id = $1 AND status = 'PENDING'`,
            [payload.delivery_id, codigo]
          );
        }
        resultado.fallidos += 1;
      } else {
        const minutos = BACKOFF_MIN[Math.min(attempts - 1, BACKOFF_MIN.length - 1)];
        await client.query(
          `UPDATE whatsapp_messages
              SET status = 'QUEUED', error_code = $2,
                  next_attempt_at = $3::timestamptz + ($4 * INTERVAL '1 minute'),
                  actualizado_en = NOW()
            WHERE id = $1 AND status = 'SENDING'`,
          [fila.id, codigo, ahora, minutos]
        );
        resultado.reintentos += 1;
      }
      logger.warn(
        JSON.stringify({
          evento: 'wa_out_error',
          id: fila.id,
          motivo: codigo,
          permanente: permanente || attempts >= 3,
        })
      );
    }
  }

  return resultado;
}

module.exports = { processOutbox, BACKOFF_MIN };
