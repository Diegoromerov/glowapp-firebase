// backend/src/controllers/whatsappOptinController.js
//
// Consentimiento de WhatsApp del cliente (F1, Ley 1581):
//   GET    /api/whatsapp/optin   → estado del consentimiento del usuario.
//   POST   /api/whatsapp/optin   → otorga el consentimiento (texto versionado).
//   DELETE /api/whatsapp/optin   → revoca ("baja").
// El teléfono es el del usuario autenticado (o uno explícito en el cuerpo).

'use strict';

const { pool, systemPool } = require('../config/db');
const { runAsSystem } = require('../config/tenantRouting');
const { normalizarTelefono } = require('../services/whatsappTemplates');

const CONSENT_VERSION = '2026-12-whatsapp-v1';
const CONSENT_TEXT =
  'Autorizo a GlowApp y al salón donde reservo a enviarme por WhatsApp confirmaciones, ' +
  'recordatorios y avisos de mis citas. Puedo retirar este permiso cuando quiera desde la app ' +
  'o respondiendo BAJA.';

function enteroPositivo(valor) {
  const n = Number(valor);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

function telefonoE164(tel) {
  const n = normalizarTelefono(tel);
  return n ? `+${n}` : null;
}

async function ejecutar(fn) {
  return runAsSystem({ pool, systemPool }, fn);
}

async function contextoUsuario(client, userId, salonId) {
  const u = await client.query('SELECT phone FROM usuarios WHERE id = $1', [userId]);
  let tenantId = 'default';
  if (salonId) {
    const t = await client.query(
      `SELECT COALESCE(bp.tenant_id, 'default') AS tenant_id
         FROM salones s
         LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
        WHERE s.id = $1`,
      [salonId]
    );
    if (t.rows[0]) tenantId = t.rows[0].tenant_id;
  }
  return { userPhone: u.rows[0] ? u.rows[0].phone : null, tenantId };
}

/** GET /api/whatsapp/optin */
async function getOptin(req, res) {
  try {
    const userId = req.user && req.user.id;
    if (!userId) return res.status(401).json({ success: false, error: 'No autorizado.' });
    const salonId = enteroPositivo(req.query.salon_id);

    const r = await ejecutar(async (client) => {
      const ctx = await contextoUsuario(client, userId, salonId);
      const tel = telefonoE164(ctx.userPhone);
      if (!tel) return { telefono: null, optin: null };
      const q = await client.query(
        `SELECT phone_e164, consented_at, revoked_at, consent_text, source
           FROM whatsapp_optins
          WHERE phone_e164 = $1 AND COALESCE(salon_id, 0) = COALESCE($2::int, 0)
          LIMIT 1`,
        [tel, salonId]
      );
      return { telefono: tel, optin: q.rows[0] || null };
    });

    return res.json({
      success: true,
      telefono: r.telefono,
      activo: Boolean(r.optin && !r.optin.revoked_at),
      consentido_en: r.optin ? r.optin.consented_at : null,
      revocado_en: r.optin ? r.optin.revoked_at : null,
      texto_version: CONSENT_VERSION,
    });
  } catch (e) {
    console.error(
      JSON.stringify({ evento: 'wa_optin_error', detalle: String(e.message || e).slice(0, 160) })
    );
    return res.status(500).json({ success: false, error: 'No se pudo consultar el consentimiento.' });
  }
}

/** POST /api/whatsapp/optin { salon_id?, phone? } */
async function postOptin(req, res) {
  try {
    const userId = req.user && req.user.id;
    if (!userId) return res.status(401).json({ success: false, error: 'No autorizado.' });
    const b = req.body || {};
    const salonId = enteroPositivo(b.salon_id);

    const r = await ejecutar(async (client) => {
      const ctx = await contextoUsuario(client, userId, salonId);
      const tel = telefonoE164(b.phone || ctx.userPhone);
      if (!tel) return { error: 'TELEFONO' };
      if (salonId) {
        const s = await client.query('SELECT 1 FROM salones WHERE id = $1', [salonId]);
        if (!s.rows[0]) return { error: 'SALON' };
      }
      const texto = `${CONSENT_TEXT} (${CONSENT_VERSION})`;
      const existente = await client.query(
        `SELECT id FROM whatsapp_optins
          WHERE phone_e164 = $1 AND COALESCE(salon_id, 0) = COALESCE($2::int, 0)
          LIMIT 1`,
        [tel, salonId]
      );
      if (existente.rows[0]) {
        await client.query(
          `UPDATE whatsapp_optins
              SET revoked_at = NULL, consented_at = NOW(), consent_text = $2,
                  source = 'settings', user_id = $3, tenant_id = $4
            WHERE id = $1`,
          [existente.rows[0].id, texto, userId, ctx.tenantId]
        );
      } else {
        await client.query(
          `INSERT INTO whatsapp_optins
             (tenant_id, salon_id, user_id, phone_e164, consent_text, source)
           VALUES ($1, $2, $3, $4, $5, 'settings')`,
          [ctx.tenantId, salonId, userId, tel, texto]
        );
      }
      return { telefono: tel };
    });

    if (r.error === 'TELEFONO') {
      return res.status(400).json({
        success: false,
        error: 'No hay un teléfono válido para WhatsApp. Agrégalo en tu perfil o envíalo en la solicitud.',
      });
    }
    if (r.error === 'SALON') return res.status(404).json({ success: false, error: 'Salón no encontrado.' });
    return res.json({
      success: true,
      activo: true,
      telefono: r.telefono,
      texto_version: CONSENT_VERSION,
    });
  } catch (e) {
    console.error(
      JSON.stringify({ evento: 'wa_optin_error', detalle: String(e.message || e).slice(0, 160) })
    );
    return res.status(500).json({ success: false, error: 'No se pudo guardar el consentimiento.' });
  }
}

/** DELETE /api/whatsapp/optin { salon_id? } */
async function deleteOptin(req, res) {
  try {
    const userId = req.user && req.user.id;
    if (!userId) return res.status(401).json({ success: false, error: 'No autorizado.' });
    const b = req.body || {};
    const salonId = enteroPositivo(b.salon_id ?? req.query.salon_id);

    const r = await ejecutar(async (client) => {
      const ctx = await contextoUsuario(client, userId, salonId);
      const tel = telefonoE164(b.phone || ctx.userPhone);
      if (!tel) return { error: 'TELEFONO' };
      const upd = await client.query(
        `UPDATE whatsapp_optins
            SET revoked_at = NOW()
          WHERE phone_e164 = $1
            AND COALESCE(salon_id, 0) = COALESCE($2::int, 0)
            AND revoked_at IS NULL`,
        [tel, salonId]
      );
      return { telefono: tel, revocados: upd.rowCount || 0 };
    });

    if (r.error === 'TELEFONO') {
      return res.status(400).json({ success: false, error: 'No hay un teléfono válido para WhatsApp.' });
    }
    return res.json({ success: true, activo: false, telefono: r.telefono, revocados: r.revocados });
  } catch (e) {
    console.error(
      JSON.stringify({ evento: 'wa_optin_error', detalle: String(e.message || e).slice(0, 160) })
    );
    return res.status(500).json({ success: false, error: 'No se pudo revocar el consentimiento.' });
  }
}

module.exports = { getOptin, postOptin, deleteOptin, CONSENT_TEXT, CONSENT_VERSION };
