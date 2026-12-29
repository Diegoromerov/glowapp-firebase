// backend/src/services/whatsappReminderService.js
//
// Recordatorios de cita por WhatsApp (F1):
//   · encolarRecordatorios(): busca citas futuras con opt-in vigente y salón con
//     recordatorios activos, reclama la fila del ledger
//     (booking_reminder_deliveries: booking + APPOINTMENT_24H/2H + WHATSAPP) y
//     encola el mensaje de plantilla en whatsapp_messages (OUT, QUEUED).
//   · procesarRespuestaBoton(): aplica la respuesta rápida Confirmar / Cancelar
//     del cliente (payload CONFIRM:<bookingId> / CANCEL:<bookingId>) y responde
//     con un texto corto (ventana de 24 h abierta por el propio mensaje).
//
// Nunca cruza salones: el booking debe pertenecer al salón resuelto del hilo.
// Nunca simula envíos: solo encola; el outbox envía y actualiza el ledger.

'use strict';

const {
  nombrePlantilla,
  idiomaPlantilla,
  normalizarTelefono,
  formatearFechaHora,
  construirComponentesRecordatorio,
} = require('./whatsappTemplates');
const { maskPhone } = require('./whatsappSignature');

// Ventana de disparo de cada recordatorio, en horas antes de la cita:
//   24 h → entre 24 h y 2 h antes (tolerante a caídas del cron).
//   2 h  → entre 2 h 15 min y 1 h antes.
const VENTANAS = Object.freeze({
  APPOINTMENT_24H: { desdeHoras: 2, hastaHoras: 24, campoSetting: 'recordatorio_24h' },
  APPOINTMENT_2H: { desdeHoras: 1, hastaHoras: 2.25, campoSetting: 'recordatorio_2h' },
});

const MAX_LOTE = 100;

function servicioCuota(inyectado) {
  if (inyectado) return inyectado;
  // Carga diferida: permite tests sin base de datos.
  return require('./usageMeteringService');
}

async function encolarRecordatorios({
  client,
  ahora = new Date(),
  env = process.env,
  logger = console,
  limite = MAX_LOTE,
  cuota = null,
} = {}) {
  const resumen = { revisados: 0, encolados: 0, sinTelefono: 0, yaRegistrados: 0, omitidosCuota: 0 };
  if (!client) return resumen;
  const quotaSvc = servicioCuota(cuota);

  for (const kind of Object.keys(VENTANAS)) {
    const ventana = VENTANAS[kind];
    const templateName = nombrePlantilla(kind, env);
    const language = idiomaPlantilla(env);
    if (!templateName) continue;

    // El nombre de la columna de preferencia sale de una lista blanca fija
    // (no se interpola nada que venga del exterior).
    const campo = ventana.campoSetting === 'recordatorio_24h' ? 'recordatorio_24h' : 'recordatorio_2h';

    let candidatos = [];
    try {
      const r = await client.query(
        `SELECT b.id AS booking_id, b.business_profile_id, b.salon_id,
                COALESCE(bp.tenant_id, 'default') AS tenant_id,
                COALESCE(s.name, 'Servicio de belleza') AS servicio,
                COALESCE(uc.nombre, 'Hola') AS cliente_nombre,
                uc.phone AS client_phone,
                COALESCE(p.nombre, '') AS profesional,
                COALESCE(sl.nombre_salon, '') AS salon_nombre,
                sl.direccion AS salon_direccion,
                b.scheduled_at
           FROM bookings b
           JOIN business_profiles bp ON bp.id = b.business_profile_id
           JOIN whatsapp_salon_settings st ON st.salon_id = b.salon_id
           JOIN usuarios uc ON uc.id = b.client_id
           LEFT JOIN services s ON s.id = b.service_id
           LEFT JOIN usuarios p ON p.id = b.provider_id
           LEFT JOIN salones sl ON sl.id = b.salon_id
          WHERE st.notificaciones_activas = true
            AND st.${campo} = true
            AND b.estado::text IN ('CONFIRMADA', 'PENDIENTE_PAGO')
            AND b.salon_id IS NOT NULL
            AND b.scheduled_at > $2::timestamptz + ($3 * INTERVAL '1 hour')
            AND b.scheduled_at <= $2::timestamptz + ($4 * INTERVAL '1 hour')
            AND COALESCE(b.productos_adicionales->>'primary_booking_id', b.id::text) = b.id::text
            AND COALESCE(uc.phone, '') <> ''
            AND EXISTS (
              SELECT 1 FROM whatsapp_optins o
               WHERE o.revoked_at IS NULL
                 AND (o.salon_id = b.salon_id OR o.salon_id IS NULL)
                 AND RIGHT(REGEXP_REPLACE(o.phone_e164, '\\D', '', 'g'), 10)
                   = RIGHT(REGEXP_REPLACE(uc.phone, '\\D', '', 'g'), 10)
            )
            AND NOT EXISTS (
              SELECT 1 FROM booking_reminder_deliveries d
               WHERE d.booking_id = b.id AND d.reminder_kind = $1 AND d.channel = 'WHATSAPP'
                 AND (d.status IN ('PENDING', 'SENT', 'SKIPPED')
                      OR (d.status = 'FAILED' AND d.attempted_at > $2::timestamptz - INTERVAL '15 minutes'))
            )
          ORDER BY b.scheduled_at ASC
          LIMIT $5`,
        [kind, ahora, ventana.desdeHoras, ventana.hastaHoras, limite]
      );
      candidatos = (r && r.rows) || [];
    } catch (e) {
      logger.error(
        JSON.stringify({ evento: 'wa_rem_error', kind, motivo: String(e.message || e).slice(0, 160) })
      );
      continue;
    }

    for (const row of candidatos) {
      resumen.revisados += 1;
      const telefono = normalizarTelefono(row.client_phone);
      if (!telefono) {
        resumen.sinTelefono += 1;
        continue;
      }
      const componentes = construirComponentesRecordatorio({
        bookingId: row.booking_id,
        clienteNombre: row.cliente_nombre,
        servicio: row.servicio,
        profesional: row.profesional,
        fechaHora: formatearFechaHora(row.scheduled_at),
        salon: row.salon_direccion
          ? `${row.salon_nombre} - ${row.salon_direccion}`
          : row.salon_nombre,
      });
      if (!componentes) continue;

      try {
        // Claim idempotente: si ya hay fila PENDING/SENT/SKIPPED no devuelve nada;
        // solo se reintenta un FAILED con más de 15 minutos.
        const claim = await client.query(
          `INSERT INTO booking_reminder_deliveries
             (business_profile_id, booking_id, reminder_kind, channel, provider, status,
              attempt_count, attempted_at)
           VALUES ($1, $2, $3, 'WHATSAPP', 'META', 'PENDING', 1, $4)
           ON CONFLICT (booking_id, reminder_kind, channel) DO UPDATE
             SET status = 'PENDING',
                 attempt_count = booking_reminder_deliveries.attempt_count + 1,
                 attempted_at = $4,
                 error_code = NULL
           WHERE booking_reminder_deliveries.status = 'FAILED'
             AND booking_reminder_deliveries.attempted_at < $4::timestamptz - INTERVAL '15 minutes'
           RETURNING id`,
          [row.business_profile_id, row.booking_id, kind, ahora]
        );
        const delivery = claim && claim.rows && claim.rows[0];
        if (!delivery) {
          resumen.yaRegistrados += 1;
          continue;
        }

        // Cuota del plan (WHATSAPP_MESSAGES) por business_profile_id: consumo
        // atómico; si no hay cupo, el claim queda SKIPPED y no se encola nada.
        let consumo = { allowed: true };
        try {
          if (typeof quotaSvc.consumeUsage === 'function') {
            consumo = await quotaSvc.consumeUsage(String(row.business_profile_id), 'WHATSAPP_MESSAGES', 1);
          }
        } catch (e) {
          logger.error(
            JSON.stringify({ evento: 'wa_rem_cuota_error', motivo: String(e.message || e).slice(0, 160) })
          );
          consumo = { allowed: true, error: true };
        }
        if (consumo && consumo.allowed === false) {
          await client.query(
            `UPDATE booking_reminder_deliveries
                SET status = 'SKIPPED', error_code = 'CUOTA_AGOTADA'
              WHERE id = $1 AND status = 'PENDING'`,
            [delivery.id]
          );
          resumen.omitidosCuota += 1;
          logger.warn(
            JSON.stringify({
              evento: 'wa_rem_cuota',
              salonId: row.salon_id,
              motivo: consumo.reason || 'Límite excedido',
              plan: consumo.plan || null,
              limit: consumo.limit === undefined ? null : consumo.limit,
            })
          );
          continue;
        }

        await client.query(
          `INSERT INTO whatsapp_messages
             (tenant_id, salon_id, direction, phone_e164, kind, template_name, category, status, payload)
           VALUES ($1, $2, 'OUT', $3, 'TEMPLATE', $4, 'UTILITY', 'QUEUED', $5::jsonb)`,
          [
            row.tenant_id,
            row.salon_id,
            telefono,
            templateName,
            JSON.stringify({
              language,
              components: componentes,
              delivery_id: delivery.id,
              reminder_kind: kind,
              booking_id: row.booking_id,
            }),
          ]
        );
        resumen.encolados += 1;
      } catch (e) {
        logger.error(
          JSON.stringify({
            evento: 'wa_rem_error',
            kind,
            bookingId: row.booking_id,
            motivo: String(e.message || e).slice(0, 160),
          })
        );
      }
    }

    if (resumen.encolados > 0) {
      logger.log(
        JSON.stringify({
          evento: 'wa_rem',
          kind,
          template: templateName,
          revisados: resumen.revisados,
          encolados: resumen.encolados,
          phone: candidatos[0] ? maskPhone(normalizarTelefono(candidatos[0].client_phone)) : undefined,
        })
      );
    }
  }

  return resumen;
}

/** Encola una respuesta de texto libre (solo válida dentro de la ventana de 24 h). */
async function encolarTexto({ client, tenantId, salonId, threadId, to, text }) {
  await client.query(
    `INSERT INTO whatsapp_messages
       (tenant_id, salon_id, thread_id, direction, phone_e164, kind, status, payload)
     VALUES ($1, $2, $3, 'OUT', $4, 'TEXT', 'QUEUED', $5::jsonb)`,
    [tenantId, salonId, threadId || null, to, JSON.stringify({ text })]
  );
}

/**
 * Aplica la respuesta rápida de una plantilla de recordatorio.
 * `payloadBoton` es "CONFIRM:<bookingId>" o "CANCEL:<bookingId>".
 * Devuelve { accion: 'CONFIRM'|'CANCEL'|null, aplicada: boolean, motivo? }.
 */
async function procesarRespuestaBoton({
  client,
  payloadBoton,
  salonId,
  tenantId,
  threadId = null,
  from,
  logger = console,
} = {}) {
  const m = /^(CONFIRM|CANCEL):(\d{1,12})$/.exec(String(payloadBoton || '').trim());
  if (!m || !salonId) return { accion: null, aplicada: false };

  const accion = m[1];
  const bookingId = Number(m[2]);

  const b = await client.query(
    `SELECT b.id, b.estado::text AS estado, b.scheduled_at,
            COALESCE(s.name, 'tu servicio') AS servicio,
            COALESCE(sl.nombre_salon, 'el salón') AS salon_nombre
       FROM bookings b
       LEFT JOIN services s ON s.id = b.service_id
       LEFT JOIN salones sl ON sl.id = b.salon_id
      WHERE b.id = $1 AND b.salon_id = $2
      LIMIT 1`,
    [bookingId, salonId]
  );
  const cita = b && b.rows && b.rows[0];
  const vigente =
    cita &&
    !['CANCELADA', 'CANCELLED', 'COMPLETADA', 'NO_SHOW', 'NO_ASISTIO'].includes(cita.estado) &&
    new Date(cita.scheduled_at).getTime() > Date.now();

  let resultado = { accion, aplicada: false, bookingId };
  let texto;

  if (!vigente) {
    resultado.motivo = cita ? `estado_${cita.estado}` : 'no_encontrada';
    texto = 'No pudimos actualizar tu cita (ya fue modificada o no está disponible). Escríbenos para ayudarte.';
  } else if (accion === 'CONFIRM') {
    const r = await client.query(
      `UPDATE bookings
          SET estado = 'CONFIRMADA', updated_at = NOW()
        WHERE id = $1 AND salon_id = $2
          AND estado::text NOT IN ('CANCELADA', 'CANCELLED', 'COMPLETADA', 'NO_SHOW', 'NO_ASISTIO')
        RETURNING id`,
      [bookingId, salonId]
    );
    resultado.aplicada = Boolean(r && r.rowCount);
    texto = resultado.aplicada
      ? `¡Gracias! Tu cita de ${cita.servicio} en ${cita.salon_nombre} quedó confirmada. Te esperamos.`
      : 'No pudimos confirmar tu cita (ya fue modificada). Escríbenos para ayudarte.';
  } else {
    const r = await client.query(
      `UPDATE bookings
          SET estado = 'CANCELADA', cancelado_por = 'CLIENTE', cancelado_at = NOW(), updated_at = NOW()
        WHERE id = $1 AND salon_id = $2
          AND estado::text NOT IN ('CANCELADA', 'CANCELLED', 'COMPLETADA', 'NO_SHOW', 'NO_ASISTIO')
        RETURNING id`,
      [bookingId, salonId]
    );
    resultado.aplicada = Boolean(r && r.rowCount);
    texto = resultado.aplicada
      ? `Tu cita de ${cita.servicio} en ${cita.salon_nombre} quedó cancelada. Si quieres otra hora, respóndenos por aquí.`
      : 'No pudimos cancelar tu cita (ya fue modificada). Escríbenos para ayudarte.';
  }

  if (from) {
    await encolarTexto({ client, tenantId, salonId, threadId, to: from, text: texto });
  }
  logger.log(
    JSON.stringify({
      evento: 'wa_boton',
      accion,
      bookingId,
      salonId,
      aplicada: resultado.aplicada,
      motivo: resultado.motivo || null,
    })
  );
  return resultado;
}

module.exports = {
  VENTANAS,
  MAX_LOTE,
  encolarRecordatorios,
  procesarRespuestaBoton,
  encolarTexto,
};
