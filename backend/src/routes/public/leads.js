'use strict';
const express = require('express');
const { rateLimitByIP } = require('../../middleware/rateLimiter');
const { runAsSystem } = require('../../config/tenantRouting');
const publicPool = require('../../config/publicPool');

const router = express.Router();
const oneMinute = rateLimitByIP({ windowMs: 60 * 1000, limit: 5 });
const oneHour = rateLimitByIP({ windowMs: 60 * 60 * 1000, limit: 20 });
const validRoles = new Set(['client', 'professional', 'salon']);
const str = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max;
const optionalStr = (value, max) => value === undefined || value === null || value === '' || (typeof value === 'string' && value.trim().length <= max);
const normalizeContact = (type, contact) => type === 'email' ? contact.trim().toLowerCase() : contact.replace(/[^+\d]/g, '');

/**
 * @swagger
 * /api/public/leads:
 *   post:
 *     summary: Registra una solicitud de interés de la landing
 *     tags: [public]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [role, name, contactType, contact, city, consent, consentTextVersion, turnstileToken]
 *             properties:
 *               role: { type: string, enum: [client, professional, salon] }
 *               name: { type: string, maxLength: 120 }
 *               businessName: { type: string, maxLength: 160 }
 *               contactType: { type: string, enum: [email, whatsapp] }
 *               contact: { type: string, maxLength: 200 }
 *               city: { type: string, maxLength: 100 }
 *               neighborhood: { type: string, maxLength: 100 }
 *               referralCode: { type: string, maxLength: 40 }
 *               consent: { type: boolean, enum: [true] }
 *               consentTextVersion: { type: string, maxLength: 40 }
 *               turnstileToken: { type: string }
 *               website: { type: string, description: Honeypot; dejar vacío }
 *               utm: { type: object }
 *     responses:
 *       202: { description: Solicitud aceptada, incluso si ya existía }
 *       400: { description: Cuerpo inválido o verificación fallida }
 *       429: { description: Límite de solicitudes excedido }
 *       503: { description: Servicio temporalmente no disponible }
 */

async function verifyTurnstile(token, ip) {
  if (!process.env.TURNSTILE_SECRET || !token) return false;
  const body = new URLSearchParams({ secret: process.env.TURNSTILE_SECRET, response: token });
  if (ip) body.set('remoteip', ip);
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(4000) });
    const result = await response.json();
    return result.success === true;
  } catch { return false; }
}

router.post('/leads', oneMinute, oneHour, async (req, res) => {
  const body = req.body || {};
  if (typeof body.website === 'string' && body.website.trim()) return res.status(202).json({ ok: true });
  const emailOk = body.contactType !== 'email' || (typeof body.contact === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.contact.trim()));
  const phoneDigits = typeof body.contact === 'string' ? body.contact.replace(/\D/g, '').length : 0;
  const phoneOk = body.contactType !== 'whatsapp' || (typeof body.contact === 'string' && /^[+\d\s().-]+$/.test(body.contact.trim()) && phoneDigits >= 7 && phoneDigits <= 15);
  const roleFieldsOk = body.role === 'salon' ? str(body.businessName, 160) : str(body.neighborhood, 100);
  if (!validRoles.has(body.role) || !str(body.name, 120) || !['email', 'whatsapp'].includes(body.contactType) || !str(body.contact, 200) || !emailOk || !phoneOk || !str(body.city, 100) || !optionalStr(body.businessName, 160) || !optionalStr(body.neighborhood, 100) || !roleFieldsOk || !optionalStr(body.referralCode, 40) || body.consent !== true || !str(body.consentTextVersion, 40) || !str(body.turnstileToken, 2048) || !optionalStr(body.website, 200) || (body.utm !== undefined && (!body.utm || typeof body.utm !== 'object' || Array.isArray(body.utm) || !['source', 'medium', 'campaign'].every(k => optionalStr(body.utm[k], 200))))) {
    return res.status(400).json({ ok: false, error: 'invalid_request' });
  }
  if (!process.env.TURNSTILE_SECRET) {
    console.error('[public-leads] configuration_missing', 'TURNSTILE_SECRET');
    return res.status(503).json({ ok: false, error: 'temporarily_unavailable' });
  }
  if (!(await verifyTurnstile(body.turnstileToken, req.ip))) return res.status(400).json({ ok: false, error: 'verification_failed' });
  if (!publicPool) return res.status(503).json({ ok: false, error: 'temporarily_unavailable' });
  try {
    const ipSalt = process.env.LANDING_IP_HASH_SALT;
    if (!ipSalt) {
      console.error('[public-leads] configuration_missing', 'LANDING_IP_HASH_SALT');
      return res.status(503).json({ ok: false, error: 'temporarily_unavailable' });
    }
    const crypto = require('node:crypto');
    const ipHash = crypto.createHmac('sha256', ipSalt).update(String(req.ip || '')).digest('hex');
    await runAsSystem({ pool: publicPool }, client => client.query(
      `INSERT INTO landing_leads (role, name, business_name, contact_type, contact_normalized, city, neighborhood, referral_code, consent, consent_text_version, consent_at, utm, ip_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,TRUE,$9,NOW(),$10::jsonb,$11)
       ON CONFLICT (role, contact_normalized) DO NOTHING`,
      [body.role, body.name.trim(), body.businessName?.trim() || null, body.contactType, normalizeContact(body.contactType, body.contact), body.city.trim(), body.neighborhood?.trim() || null, body.referralCode?.trim() || null, body.consentTextVersion.trim(), JSON.stringify(body.utm || {}), ipHash]
    ));
    return res.status(202).json({ ok: true });
  } catch (error) {
    // Sin datos personales en logs.
    console.error('[public-leads] insert_failed', error.code || 'unknown');
    return res.status(503).json({ ok: false, error: 'temporarily_unavailable' });
  }
});

// POST /api/public/seed-test-users — Endpoint temporal SOLO PARA STAGING para crear usuarios de prueba
// SOLO PARA USO ÚNICO - REMOVER DESPUÉS DE USAR
router.post('/seed-test-users', async (req, res) => {
  // Solo permitir en staging
  const isStaging = process.env.RAILWAY_ENVIRONMENT_NAME === 'staging' || process.env.NODE_ENV === 'staging';
  if (!isStaging) {
    return res.status(403).json({ error: 'Solo disponible en entorno staging' });
  }

  try {
    const bcrypt = require('bcryptjs');
    const { pool } = require('../../config/db');

    const PASSWORD = 'TestGlow2026!';
    const PASSWORD_HASH = await bcrypt.hash(PASSWORD, 10);

    const client = await pool.connect();

    try {
      await client.query('BEGIN');

      const t = await client.query('SELECT id FROM tenants ORDER BY es_plataforma DESC, id ASC LIMIT 1');
      const tenantId = t.rows.length ? t.rows[0].id : null;

      const cfg = await client.query(
        "SELECT key, value FROM platform_config WHERE key IN ('gps_centro_latitud', 'gps_centro_longitud')"
      );
      const mapa = Object.fromEntries(cfg.rows.map(r => [r.key, parseFloat(r.value)]));
      const CENTRO = {
        lat: Number.isFinite(mapa.gps_centro_latitud) ? mapa.gps_centro_latitud : 4.6735,
        lon: Number.isFinite(mapa.gps_centro_longitud) ? mapa.gps_centro_longitud : -74.1422,
      };

      const resultados = [];

      // 1. PROVEEDOR
      const provUser = await client.query(
        `INSERT INTO usuarios (email, nombre, foto_url, auth_provider, provider_id, rol, password_hash, onboarding_completo, tenant_id)
         VALUES ($1, $2, $3, 'LOCAL', $4, 'PRESTADOR', $5, true, $6)
         ON CONFLICT (email) DO UPDATE SET
           nombre = EXCLUDED.nombre,
           foto_url = EXCLUDED.foto_url,
           onboarding_completo = true,
           is_active = true,
           tenant_id = COALESCE(usuarios.tenant_id, EXCLUDED.tenant_id),
           password_hash = COALESCE(usuarios.password_hash, EXCLUDED.password_hash),
           rol = EXCLUDED.rol
         RETURNING id`,
        ['proveedor.test@glowapp.test', 'Proveedor Test',
         'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=300&h=300&fit=crop&crop=faces&auto=format',
         'demo_proveedor.test', PASSWORD_HASH, tenantId]
      );
      const provId = provUser.rows[0].id;

      await client.query(
        `INSERT INTO perfiles_prestador (id, business_name, description, estatus_verificacion, is_active, rating_avg, rating_count, tenant_id, ubicacion, weekly_schedule, active_start_hour, active_end_hour)
         VALUES ($1, $2, $3, 'APROBADO', true, $4, $5, $6,
                 ST_SetSRID(ST_MakePoint($7, $8), 4326)::geography,
                 $9::jsonb, 9, 19)
         ON CONFLICT (id) DO UPDATE SET
           business_name = EXCLUDED.business_name,
           description = EXCLUDED.description,
           estatus_verificacion = 'APROBADO',
           is_active = true,
           rating_avg = EXCLUDED.rating_avg,
           rating_count = EXCLUDED.rating_count,
           ubicacion = EXCLUDED.ubicacion,
           weekly_schedule = EXCLUDED.weekly_schedule,
           active_start_hour = 9,
           active_end_hour = 19,
           tenant_id = COALESCE(perfiles_prestador.tenant_id, EXCLUDED.tenant_id)`,
        [provId, 'Studio Proveedor Test',
         'Proveedor de prueba para testing con clientes. Servicios de cabello, uñas y maquillaje.',
         4.9, 25, tenantId,
         CENTRO.lon, CENTRO.lat,
         JSON.stringify({
           lunes: {activo:true,inicio:9,fin:19}, martes:{activo:true,inicio:9,fin:19},
           miercoles:{activo:true,inicio:9,fin:19}, jueves:{activo:true,inicio:9,fin:19},
           viernes:{activo:true,inicio:9,fin:20}, sabado:{activo:true,inicio:9,fin:17},
           domingo:{activo:false}
         })]
      );

      const servicios = [
        ['Corte y peinado', 'Corte con lavado y secado', 65000, 45, 'Cabello'],
        ['Manicure semipermanente', 'Esmaltado de larga duracion', 55000, 50, 'Unas'],
        ['Maquillaje social', 'Look de dia o de noche', 120000, 75, 'Maquillaje'],
      ];
      for (const [name, desc, price, dur, cat] of servicios) {
        await client.query(
          `INSERT INTO services (provider_id, name, description, price, duration_minutes, category, is_active, tenant_id)
           VALUES ($1, $2, $3, $4, $5, $6, true, $7)
           ON CONFLICT (provider_id, name) DO UPDATE SET
             description = EXCLUDED.description,
             price = EXCLUDED.price,
             duration_minutes = EXCLUDED.duration_minutes,
             category = EXCLUDED.category,
             is_active = true`,
          [provId, name, desc, price, dur, cat, tenantId]
        );
      }

      await client.query('DELETE FROM portfolio_items WHERE provider_id = $1', [provId]);
      await client.query(
        `INSERT INTO portfolio_items (provider_id, image_url, title, category, tenant_id) VALUES
         ($1, $2, $3, $4, $5), ($1, $6, $7, $8, $5)`,
        [provId,
         'https://images.unsplash.com/photo-1560869713-7d0a29430803?w=600&auto=format', 'Corte moderno', 'Cabello',
         'https://images.unsplash.com/photo-1522337360788-8b13dee7a37e?w=600&auto=format', 'Unas decoradas', 'Unas',
         tenantId]
      );
      resultados.push({ email: 'proveedor.test@glowapp.test', rol: 'PRESTADOR', id: provId });

      // 2. SALON
      const salonUser = await client.query(
        `INSERT INTO usuarios (email, nombre, foto_url, auth_provider, provider_id, rol, password_hash, onboarding_completo, tenant_id)
         VALUES ($1, $2, $3, 'LOCAL', $4, 'SALON', $5, true, $6)
         ON CONFLICT (email) DO UPDATE SET
           nombre = EXCLUDED.nombre,
           foto_url = EXCLUDED.foto_url,
           onboarding_completo = true,
           is_active = true,
           tenant_id = COALESCE(usuarios.tenant_id, EXCLUDED.tenant_id),
           password_hash = COALESCE(usuarios.password_hash, EXCLUDED.password_hash),
           rol = EXCLUDED.rol
         RETURNING id`,
        ['salon.test@glowapp.test', 'Salon Test',
         'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=300&h=300&fit=crop&crop=faces&auto=format',
         'demo_salon.test', PASSWORD_HASH, tenantId]
      );
      const salonId = salonUser.rows[0].id;

      const bpRes = await client.query(
        `INSERT INTO business_profiles (name, city, tenant_id, created_by)
         VALUES ($1, 'Bogota', $2, $3)
         ON CONFLICT DO NOTHING RETURNING id`,
        ['Salon de Belleza Test', tenantId, salonId]
      );
      let bpId = bpRes.rows[0]?.id;
      if (!bpId) {
        const existing = await client.query(
          `SELECT id FROM business_profiles WHERE name = $1 AND tenant_id = $2 AND created_by = $3`,
          ['Salon de Belleza Test', tenantId, salonId]
        );
        bpId = existing.rows[0]?.id;
      }

      const salonRes = await client.query(
        `INSERT INTO salones (business_profile_id, nombre, direccion, ciudad, telefono, id_dueno, is_active, tenant_id)
         VALUES ($1, $2, 'Calle 123 #45-67', 'Bogota', '+573001234567', $3, true, $4)
         ON CONFLICT DO NOTHING RETURNING id`,
        [bpId, 'Salon de Belleza Test - Sede Principal', salonId, tenantId]
      );
      let salonSedeId = salonRes.rows[0]?.id;
      if (!salonSedeId) {
        const existing = await client.query(
          `SELECT id FROM salones WHERE business_profile_id = $1 AND id_dueno = $2`,
          [bpId, salonId]
        );
        salonSedeId = existing.rows[0]?.id;
      }

      await client.query(
        `INSERT INTO memberships (user_id, business_profile_id, role, status, salon_id, tenant_id)
         VALUES ($1, $2, 'ADMIN', 'ACTIVE', $3, $4)
         ON CONFLICT (user_id, business_profile_id) DO UPDATE SET
           role = 'ADMIN', status = 'ACTIVE', salon_id = $3`,
        [salonId, bpId, salonSedeId, tenantId]
      );
      resultados.push({ email: 'salon.test@glowapp.test', rol: 'SALON', id: salonId, businessProfileId: bpId, salonId: salonSedeId });

      // 3. CLIENTE
      await client.query(
        `INSERT INTO usuarios (email, nombre, auth_provider, provider_id, rol, password_hash, onboarding_completo, tenant_id)
         VALUES ($1, $2, 'LOCAL', $3, 'CLIENTE', $4, true, $5)
         ON CONFLICT (email) DO UPDATE SET
           nombre = EXCLUDED.nombre,
           onboarding_completo = true,
           is_active = true,
           tenant_id = COALESCE(usuarios.tenant_id, EXCLUDED.tenant_id),
           password_hash = COALESCE(usuarios.password_hash, EXCLUDED.password_hash),
           rol = EXCLUDED.rol`,
        ['cliente.test@glowapp.test', 'Cliente Test', 'demo_cliente.test', PASSWORD_HASH, tenantId]
      );
      resultados.push({ email: 'cliente.test@glowapp.test', rol: 'CLIENTE' });

      await client.query('COMMIT');

      res.json({ success: true, message: 'Usuarios de prueba creados/actualizados (endpoint publico temporal)', usuarios: resultados, password: PASSWORD });
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error('ERROR SEED TEST USERS (public):', error.message);
    res.status(500).json({ error: 'Error al crear usuarios de prueba', details: error.message });
  }
});

module.exports = router;
