// backend/src/tests/mySalonsContext.test.js
//
// Fase 5 · T5.1/T5.2 — Lista de salones de la persona (esfera "Salón") y vuelta
// al contexto personal (independiente).

'use strict';

jest.mock('../config/db', () => ({ pool: {}, systemPool: {} }));
jest.mock('../config/redis', () => ({ get: jest.fn(), set: jest.fn(), del: jest.fn(), on: jest.fn() }));
jest.mock('../models', () => ({ Membership: {}, BusinessProfile: {}, Booking: {}, Service: {}, User: {}, Transaction: {} }));
jest.mock('../config/tenantRouting', () => ({
  runAsSystem: async (_deps, fn) => fn(global.__mySalonsClient),
}));

const jwt = require('jsonwebtoken');
const { getMySalons } = require('../controllers/salonController');
const { switchPersonalContext } = require('../controllers/authController');

function resMock() {
  const r = { statusCode: 200, body: null };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
}

describe('GET /api/salon/my-salons', () => {
  test('devuelve solo salones donde soy miembro activo sin ser dueño', async () => {
    const llamadas = [];
    global.__mySalonsClient = {
      query: async (sql, params) => {
        llamadas.push({ sql: String(sql).replace(/\s+/g, ' '), params });
        return { rows: [
          { salon_id: '21', nombre_salon: 'salon prueba adrian', role: 'MEMBER', sub_rol: 'EMPLEADO', business_profile_id: 'bp-21' },
          { salon_id: '17', nombre_salon: 'QA Salón Fase 2', role: 'ADMIN', sub_rol: 'ADMINISTRADOR', business_profile_id: 'bp-17' },
        ] };
      },
    };
    const res = resMock();
    await getMySalons({ user: { id: 64 } }, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.salones).toEqual([
      { salon_id: 21, nombre_salon: 'salon prueba adrian', role: 'MEMBER', sub_rol: 'EMPLEADO', business_profile_id: 'bp-21' },
      { salon_id: 17, nombre_salon: 'QA Salón Fase 2', role: 'ADMIN', sub_rol: 'ADMINISTRADOR', business_profile_id: 'bp-17' },
    ]);
    const sql = llamadas[0].sql;
    expect(sql).toContain("m.status = 'ACTIVE'");
    expect(sql).toContain("UPPER(COALESCE(m.role, '')) <> 'OWNER'");
    expect(sql).toContain('s.id_dueno IS DISTINCT FROM $1');
    expect(llamadas[0].params).toEqual([64]);
  });

  test('lista vacía cuando no pertenece a ningún salón como trabajadora', async () => {
    global.__mySalonsClient = { query: async () => ({ rows: [] }) };
    const res = resMock();
    await getMySalons({ user: { id: 999 } }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.salones).toEqual([]);
  });

  test('sin usuario autenticado → 401', async () => {
    const res = resMock();
    await getMySalons({}, res);
    expect(res.statusCode).toBe(401);
  });
});

describe('POST /api/auth/context/personal', () => {
  test('emite token sin businessProfileId (contexto independiente)', async () => {
    const res = resMock();
    await switchPersonalContext({
      user: { id: 64, email: 'sonia@test.co', role: 'PRESTADOR', rol: 'PRESTADOR' },
    }, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ success: true, personal: true, active_context: null });
    const decoded = jwt.decode(res.body.token);
    expect(decoded.id).toBe(64);
    expect(decoded.rol).toBe('PRESTADOR');
    expect(decoded.businessProfileId).toBeUndefined();
    expect(decoded.audience).toBe('provider');
  });
});
