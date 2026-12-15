/**
 * T4: Concurrencia e idempotencia
 * backend/src/tests/salonCreateConcurrency.integration.test.js
 *
 * Lanzar 3 llamadas concurrentes (Promise.all) a POST /api/salon/create con el mismo usuario.
 * Aserciones: exactamente 1 fila en salones y 1 membresía OWNER activa para ese owner;
 * todas las respuestas son 200/201 con el mismo salon_id.
 * Este test puede pasar hoy; igual se entrega, es la línea base para la Fase 1.
 */

const request = require('supertest');
const express = require('express');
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

app.use('/api/salon', salonRoutes);

function generateToken(userId, role = 'salon') {
  return jwt.sign({ id: userId, role }, getJwtSecret(), { expiresIn: '1h' });
}

describe('T4: Salon Create Concurrency — 3 POST concurrentes = 1 salón + 1 membership OWNER', () => {
  const ownerId = 99004;
  const token = generateToken(ownerId, 'salon');

  // Solo ejecutar contra PostgreSQL real (CI). pg-mem tiene bugs con queries parameterizadas.
  const useRealPG = process.env.USE_PG_MEM === 'false' && process.env.DATABASE_URL;

  (useRealPG ? test : test.skip)('3 llamadas concurrentes a POST /api/salon/create → 1 salón, 1 membership OWNER, mismo salon_id', async () => {
    const payload = {
      nombre_salon: 'Salón Concurrencia Test',
      nit: '900123456-0',
      direccion: 'Av. El Dorado # 68C-61',
      telefono: '3004445566',
      ciudad: 'Bogotá',
    };

    // Lanzar 3 requests concurrentes
    const promises = [
      request(app).post('/api/salon/create').set('Authorization', `Bearer ${token}`).send(payload),
      request(app).post('/api/salon/create').set('Authorization', `Bearer ${token}`).send(payload),
      request(app).post('/api/salon/create').set('Authorization', `Bearer ${token}`).send(payload),
    ];

    const responses = await Promise.all(promises);

    // ASSERTIONES DE RESPUESTA HTTP
    // Todas deben ser 200 o 201 (una creada, dos reintentos idempotentes)
    responses.forEach((res, i) => {
      expect([200, 201]).toContain(res.status);
      expect(res.body.success).toBe(true);
      expect(res.body.salon).toBeTruthy();
      expect(res.body.salon.id).toBeDefined();
      console.log(`[T4] Response ${i + 1}: status=${res.status}, created=${res.body.created}, salon_id=${res.body.salon.id}`);
    });

    // Todas deben devolver el MISMO salon_id
    const salonIds = responses.map(r => r.body.salon.id);
    const uniqueSalonIds = [...new Set(salonIds)];
    expect(uniqueSalonIds.length).toBe(1);
    const theSalonId = uniqueSalonIds[0];
    console.log(`[T4] Salon ID único: ${theSalonId}`);

    // ASSERTIONES EN BASE DE DATOS
    // 1. Exactamente 1 fila en salones para este owner
    const salonesRes = await pool.query(
      `SELECT id, nombre_salon, id_dueno FROM salones WHERE id_dueno = $1`,
      [ownerId]
    );
    expect(salonesRes.rows.length).toBe(1);
    expect(salonesRes.rows[0].id).toBe(theSalonId);
    console.log(`[T4] Filas en salones: ${salonesRes.rows.length} (esperado: 1)`);

    // 2. Exactamente 1 membership OWNER ACTIVE para este owner en el business_profile del salón
    const bpRes = await pool.query(
      `SELECT bp.id FROM business_profiles bp
       JOIN salones s ON s.business_profile_id = bp.id
       WHERE s.id_dueno = $1`,
      [ownerId]
    );
    expect(bpRes.rows.length).toBe(1);
    const businessProfileId = bpRes.rows[0].id;

    const membershipsRes = await pool.query(
      `SELECT m.id, m.user_id, m.business_profile_id, m.role, m.status
       FROM memberships m
       WHERE m.user_id = $1 AND m.business_profile_id = $2 AND m.role = 'OWNER' AND m.status = 'ACTIVE'`,
      [ownerId, businessProfileId]
    );
    expect(membershipsRes.rows.length).toBe(1);
    console.log(`[T4] Memberships OWNER ACTIVE: ${membershipsRes.rows.length} (esperado: 1)`);

    // 3. Verificar que business_profile tiene saas_plan correcto
    const bpDetail = await pool.query(
      `SELECT saas_plan FROM business_profiles WHERE id = $1`,
      [businessProfileId]
    );
    expect(bpDetail.rows.length).toBe(1);
    console.log(`[T4] Business Profile plan: ${bpDetail.rows[0].saas_plan}`);

    // RESUMEN DEL TEST
    console.log('\n[T4] RESUMEN DE CONCURRENCIA:');
    console.log(`  - Requests concurrentes: 3`);
    console.log(`  - Responses status: ${responses.map(r => r.status).join(', ')}`);
    console.log(`  - Salon IDs devueltos: [${salonIds.join(', ')}]`);
    console.log(`  - Salon IDs únicos: ${uniqueSalonIds.length}`);
    console.log(`  - Filas en salones (BD): ${salonesRes.rows.length}`);
    console.log(`  - Memberships OWNER ACTIVE (BD): ${membershipsRes.rows.length}`);
    console.log(`  - Business Profile ID: ${businessProfileId}`);
  });
});