// backend/src/controllers/whatsappSalonController.js
//
// Configuración de WhatsApp del salón (F0): GET estado + PUT preferencias
// (activar recordatorios/IA). El envío real de recordatorios llega en F1.

'use strict';

const { pool, systemPool } = require('../config/db');
const { runAsSystem } = require('../config/tenantRouting');
const waClient = require('../services/whatsappClient');

function enteroPositivo(valor) {
  const n = Number(valor);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

function bool(valor, porDefecto) {
  if (valor === undefined || valor === null) return porDefecto;
  if (typeof valor === 'boolean') return valor;
  const s = String(valor).trim().toLowerCase();
  if (s === 'true' || s === '1') return true;
  if (s === 'false' || s === '0') return false;
  return porDefecto;
}

async function contextoSalon(salonId) {
  const res = await runAsSystem({ pool, systemPool }, (client) =>
    client.query(
      `SELECT s.id, COALESCE(bp.tenant_id, 'default') AS tenant_id
         FROM salones s
         LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
        WHERE s.id = $1`,
      [salonId]
    )
  );
  return res.rows[0] || null;
}

/** GET /api/salon/:salonId/whatsapp */
async function getConfig(req, res) {
  try {
    const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
    if (!salonId) return res.status(400).json({ success: false, error: 'salon_id inválido.' });
    const ctx = await contextoSalon(salonId);
    if (!ctx) return res.status(404).json({ success: false, error: 'Salón no encontrado.' });

    const r = await runAsSystem({ pool, systemPool }, async (client) => {
      const s = await client.query(
        `SELECT notificaciones_activas, recordatorio_24h, recordatorio_2h, ia_activa, actualizado_en
           FROM whatsapp_salon_settings WHERE salon_id = $1`,
        [salonId]
      );
      const a = await client.query(
        `SELECT mode, display_phone, status, quality_rating
           FROM whatsapp_accounts WHERE salon_id = $1`,
        [salonId]
      );
      const uso = await client.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE status IN ('SENT', 'DELIVERED', 'READ'))::int AS enviados
           FROM whatsapp_messages
          WHERE salon_id = $1 AND direction = 'OUT'
            AND creado_en >= date_trunc('month', NOW())`,
        [salonId]
      );
      const optins = await client.query(
        `SELECT COUNT(*)::int AS total FROM whatsapp_optins
          WHERE salon_id = $1 AND revoked_at IS NULL`,
        [salonId]
      );
      return {
        settings: s.rows[0] || null,
        cuenta: a.rows[0] || null,
        mensajes_mes: (uso.rows[0] && uso.rows[0].total) || 0,
        mensajes_enviados_mes: (uso.rows[0] && uso.rows[0].enviados) || 0,
        optins_activos: (optins.rows[0] && optins.rows[0].total) || 0,
      };
    });

    const settings = r.settings || {
      notificaciones_activas: false,
      recordatorio_24h: true,
      recordatorio_2h: true,
      ia_activa: false,
    };
    return res.json({
      success: true,
      proveedor: process.env.WHATSAPP_PROVIDER || 'meta',
      configurado: waClient.isConfigured(),
      modo: r.cuenta ? r.cuenta.mode : 'SHARED',
      numero_compartido: Boolean(process.env.META_WHATSAPP_PHONE_NUMBER_ID),
      cuenta: r.cuenta
        ? {
            modo: r.cuenta.mode,
            telefono: r.cuenta.display_phone,
            estado: r.cuenta.status,
            calidad: r.cuenta.quality_rating,
          }
        : null,
      settings: {
        notificaciones_activas: settings.notificaciones_activas === true,
        recordatorio_24h: settings.recordatorio_24h !== false,
        recordatorio_2h: settings.recordatorio_2h !== false,
        ia_activa: settings.ia_activa === true,
      },
      mensajes_mes: r.mensajes_mes || 0,
      mensajes_enviados_mes: r.mensajes_enviados_mes || 0,
      optins_activos: r.optins_activos || 0,
    });
  } catch (e) {
    console.error(JSON.stringify({ evento: 'wa_config_error', detalle: String(e.message || e).slice(0, 160) }));
    return res.status(500).json({ success: false, error: 'No se pudo obtener la configuración de WhatsApp.' });
  }
}

/** PUT /api/salon/:salonId/whatsapp/config */
async function putConfig(req, res) {
  try {
    const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
    if (!salonId) return res.status(400).json({ success: false, error: 'salon_id inválido.' });
    const ctx = await contextoSalon(salonId);
    if (!ctx) return res.status(404).json({ success: false, error: 'Salón no encontrado.' });

    const b = req.body || {};
    const guardar = {
      notificaciones_activas: bool(b.notificaciones_activas, false),
      recordatorio_24h: bool(b.recordatorio_24h, true),
      recordatorio_2h: bool(b.recordatorio_2h, true),
      ia_activa: bool(b.ia_activa, false),
    };
    const r = await runAsSystem({ pool, systemPool }, (client) =>
      client.query(
        `INSERT INTO whatsapp_salon_settings
           (salon_id, tenant_id, notificaciones_activas, recordatorio_24h, recordatorio_2h,
            ia_activa, actualizado_en, actualizado_por)
         VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7)
         ON CONFLICT (salon_id) DO UPDATE
           SET notificaciones_activas = EXCLUDED.notificaciones_activas,
               recordatorio_24h = EXCLUDED.recordatorio_24h,
               recordatorio_2h = EXCLUDED.recordatorio_2h,
               ia_activa = EXCLUDED.ia_activa,
               actualizado_en = NOW(),
               actualizado_por = EXCLUDED.actualizado_por
         RETURNING notificaciones_activas, recordatorio_24h, recordatorio_2h, ia_activa, actualizado_en`,
        [
          salonId,
          ctx.tenant_id,
          guardar.notificaciones_activas,
          guardar.recordatorio_24h,
          guardar.recordatorio_2h,
          guardar.ia_activa,
          req.user ? req.user.id : null,
        ]
      )
    );
    return res.json({ success: true, settings: r.rows[0] });
  } catch (e) {
    console.error(JSON.stringify({ evento: 'wa_config_error', detalle: String(e.message || e).slice(0, 160) }));
    return res.status(500).json({ success: false, error: 'No se pudo guardar la configuración de WhatsApp.' });
  }
}

module.exports = { getConfig, putConfig };
