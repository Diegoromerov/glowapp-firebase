// Test regresión: approve/reject provider verification
// Verifica: approve → 404 si 0 filas; reject → 404 si 0 filas; approve → profile devuelve APROBADO

const request = require('supertest');
const { pool } = require('../config/db');
const { generateToken, generateAdminToken } = require('./testAuthHelpers');

const app = require('../../index');

describe('POST /api/glow-admin/provider/approve|reject', () => {
  let providerId, adminId, adminToken, providerToken;

  beforeAll(async () => {
    // Crear admin
    const adminRes = await pool.query(
      `INSERT INTO usuarios (email, nombre, rol, password_hash) VALUES ('admin@test.com', 'Admin', 'ADMIN', 'hash') RETURNING id`
    );
    adminId = adminRes.rows[0].id;
    adminToken = generateAdminToken(adminId);

    // Crear prestador PENDIENTE
    const provRes = await pool.query(
      `INSERT INTO usuarios (email, nombre, rol, password_hash) VALUES ('prov@test.com', 'Prov', 'PRESTADOR', 'hash') RETURNING id`
    );
    providerId = provRes.rows[0].id;
    await pool.query(
      `INSERT INTO perfiles_prestador (id, estatus_verificacion) VALUES ($1, 'PENDIENTE')`,
      [providerId]
    );
    providerToken = generateToken(providerId, 'provider');
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM perfiles_prestador WHERE id = $1`, [providerId]);
    await pool.query(`DELETE FROM usuarios WHERE id IN ($1, $2)`, [providerId, adminId]);
    await pool.end();
  });

  test('approve en ID inexistente → 404', async () => {
    const res = await request(app)
      .post('/api/glow-admin/provider/approve')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ providerId: 999999 });
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
  });

  test('reject en ID inexistente → 404', async () => {
    const res = await request(app)
      .post('/api/glow-admin/provider/reject')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ providerId: 999999, nota: 'Test' });
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
  });

  test('approve → GET /api/users/profile devuelve estatus_verificacion=APROBADO', async () => {
    // Asegurar estado PENDIENTE antes del test
    await pool.query(`UPDATE perfiles_prestador SET estatus_verificacion = 'PENDIENTE' WHERE id = $1`, [providerId]);

    const res = await request(app)
      .post('/api/glow-admin/provider/approve')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ providerId });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    // Verificar en perfil del prestador
    const profile = await request(app)
      .get('/api/users/profile')
      .set('Authorization', `Bearer ${providerToken}`);
    expect(profile.status).toBe(200);
    expect(profile.body.user.estatus_verificacion).toBe('APROBADO');
  });

  test('reject → GET /api/users/profile devuelve estatus_verificacion=RECHAZADO', async () => {
    // Resetear a PENDIENTE
    await pool.query(`UPDATE perfiles_prestador SET estatus_verificacion = 'PENDIENTE', rechazo_verificacion_nota = NULL WHERE id = $1`, [providerId]);

    const res = await request(app)
      .post('/api/glow-admin/provider/reject')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ providerId, nota: 'Documento ilegible' });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    // Verificar en perfil del prestador
    const profile = await request(app)
      .get('/api/users/profile')
      .set('Authorization', `Bearer ${providerToken}`);
    expect(profile.status).toBe(200);
    expect(profile.body.user.estatus_verificacion).toBe('RECHAZADO');
  });
});