/**
 * T1: FREEMIUM se convierte en FREE_TRIAL
 * backend/src/tests/onboardingFreemiumPlan.integration.test.js
 *
 * Flujo: usuario nuevo → POST /api/saas/bootstrap (espera 409) → POST /api/salon/create → POST /api/saas/bootstrap con plan: 'FREEMIUM'
 * Aserciones: business_profiles.saas_plan === 'FREEMIUM' y salones.plan_saas === 'FREEMIUM'
 * Resultado esperado hoy: FALLA (queda FREE_TRIAL)
 * Usa PostgreSQL real con RLS activo (pg-mem en test), no mocks.
 */

const request = require('supertest');
const express = require('express');
const saasBootstrapRoutes = require('../routes/saasBootstrapRoutes');
const salonRoutes = require('../routes/salonRoutes');
const { pool } = require('../config/db');

const jwt = require('jsonwebtoken');
const { getJwtSecret } = require('../config/jwt');

const app = express();
app.use(express.json());

// Middleware de autenticación real para tests de integración
app.use((req, res, next) => {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    try {
      const token = authHeader.slice(7);
      const decoded = jwt.verify(token, getJwtSecret());
      req.user = { id: decoded.id, role: decoded.role };
    } catch (e) {
      return res.status(401).json({ error: 'Token inválido' });
    }
  }
  next();
});

app.use('/api/saas/bootstrap', saasBootstrapRoutes);
app.use('/api/salon', salonRoutes);

function generateToken(userId, role = 'salon') {
  return jwt.sign({ id: userId, role }, getJwtSecret(), { expiresIn: '1h' });
}

describe('T1: Onboarding Freemium Plan — FREEMIUM no debe convertirse en FREE_TRIAL', () => {
  // ID único alto para evitar colisiones con seed data
  const ownerId = 99001;
  const token = generateToken(ownerId, 'salon');

  // Solo ejecutar contra PostgreSQL real (CI). pg-mem tiene bugs con queries parameterizadas.
  const useRealPG = process.env.USE_PG_MEM === 'false' && process.env.DATABASE_URL;
  (useRealPG ? test : test.skip)('PRECONDICIÓN: POST /api/saas/bootstrap sin salón → debe devolver 409', async () => {
    const bootstrap1 = await request(app)
      .post('/api/saas/bootstrap')
      .set('Authorization', `Bearer ${token}`)
      .send({ plan: 'FREE_TRIAL' });

    // Imprime valor real en mensaje de fallo
    expect(bootstrap1.status).toBe(409);
    expect(bootstrap1.body.error).toMatch(/no tiene un salón registrado/i);
  });

  (useRealPG ? test : test.skip)('Flujo completo: bootstrap 409 → createSalon → bootstrap con FREEMIUM → plan conservado', async () => {
    // PASO 1: POST /api/saas/bootstrap sin salón → debe devolver 409
    const bootstrap1 = await request(app)
      .post('/api/saas/bootstrap')
      .set('Authorization', `Bearer ${token}`)
      .send({ plan: 'FREE_TRIAL' });

    expect(bootstrap1.status).toBe(409);
    expect(bootstrap1.body.error).toMatch(/no tiene un salón registrado/i);

    // PASO 2: POST /api/salon/create → crea el salón con plan_saas = 'FREE_TRIAL' (hardcoded en controller)
    const createSalon = await request(app)
      .post('/api/salon/create')
      .set('Authorization', `Bearer ${token}`)
      .send({
        nombre_salon: 'Salón Freemium Test',
        nit: '900123456-7',
        direccion: 'Calle 100 # 15-20',
        telefono: '3001112233',
        ciudad: 'Bogotá',
      });

    expect(createSalon.status).toBe(201);
    expect(createSalon.body.created).toBe(true);
    expect(createSalon.body.salon.plan_saas).toBe('FREE_TRIAL'); // El controller lo fija a FREE_TRIAL

    const salonId = createSalon.body.salon.id;

    // PASO 3: POST /api/saas/bootstrap con plan: 'FREEMIUM' → debe conservar FREEMIUM
    const bootstrap2 = await request(app)
      .post('/api/saas/bootstrap')
      .set('Authorization', `Bearer ${token}`)
      .set('x-active-salon-id', String(salonId))
      .send({ plan: 'FREEMIUM' });

    expect(bootstrap2.status).toBe(201);
    expect(bootstrap2.body.created).toBe(true);
    expect(bootstrap2.body.profile.plan).toBe('FREEMIUM'); // ← ASSERTION CLAVE: debe ser FREEMIUM, no FREE_TRIAL

    // VERIFICACIÓN EN BASE DE DATOS: business_profiles.saas_plan === 'FREEMIUM'
    const bpRes = await pool.query(
      `SELECT saas_plan FROM business_profiles WHERE provider_id = $1`,
      [ownerId]
    );
    expect(bpRes.rows.length).toBe(1);
    expect(bpRes.rows[0].saas_plan).toBe('FREEMIUM'); // ← ASSERTION CLAVE EN BD

    // VERIFICACIÓN EN BASE DE DATOS: salones.plan_saas === 'FREEMIUM'
    const salonRes = await pool.query(
      `SELECT plan_saas FROM salones WHERE id = $1`,
      [salonId]
    );
    expect(salonRes.rows.length).toBe(1);
    expect(salonRes.rows[0].plan_saas).toBe('FREEMIUM'); // ← ASSERTION CLAVE EN BD
  });
});