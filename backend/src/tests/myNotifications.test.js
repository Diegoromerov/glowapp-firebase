// backend/src/tests/myNotifications.test.js
//
// Fase 5 — GET /api/salon/my-notifications: bandeja de avisos del usuario
// (adelantos, horario, cancelaciones), deduplicada por evento.

'use strict';

jest.mock('../config/db', () => ({ pool: {}, systemPool: {} }));
jest.mock('../config/redis', () => ({ get: jest.fn(), set: jest.fn(), del: jest.fn(), on: jest.fn() }));
jest.mock('../models', () => ({ Membership: {}, BusinessProfile: {}, Booking: {}, Service: {}, User: {}, Transaction: {} }));
jest.mock('../config/tenantRouting', () => ({
  runAsSystem: async (_deps, fn) => fn(global.__myNotifClient),
}));

const { getMyNotifications } = require('../controllers/salonController');

function resMock() {
  const r = { statusCode: 200, body: null };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
}

describe('GET /api/salon/my-notifications', () => {
  test('devuelve los avisos del usuario normalizados y limitados', async () => {
    const llamadas = [];
    global.__myNotifClient = {
      query: async (sql, params) => {
        llamadas.push({ sql: String(sql).replace(/\s+/g, ' '), params });
        return { rows: [
          { evento_tipo: 'adelanto_aprobado', asunto: 'Adelanto aprobado', cuerpo: 'Tu adelanto por $50.000 fue aprobado.', referencia_tipo: 'advance_request', referencia_id: '9', creado_en: '2026-12-29T07:00:00.000Z' },
          { evento_tipo: 'cita_cancelada', asunto: 'Cita cancelada', cuerpo: 'La clienta canceló su cita.', referencia_tipo: 'booking', referencia_id: null, creado_en: '2026-12-29T06:00:00.000Z' },
        ] };
      },
    };
    const res = resMock();
    await getMyNotifications({ user: { id: 64 }, query: { limit: '10' } }, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.notifications).toEqual([
      { evento_tipo: 'adelanto_aprobado', asunto: 'Adelanto aprobado', cuerpo: 'Tu adelanto por $50.000 fue aprobado.', referencia_tipo: 'advance_request', referencia_id: 9, creado_en: '2026-12-29T07:00:00.000Z' },
      { evento_tipo: 'cita_cancelada', asunto: 'Cita cancelada', cuerpo: 'La clienta canceló su cita.', referencia_tipo: 'booking', referencia_id: null, creado_en: '2026-12-29T06:00:00.000Z' },
    ]);
    const sql = llamadas[0].sql;
    expect(sql).toContain('FROM notificaciones_log');
    expect(sql).toContain('usuario_id = $1');
    expect(sql).toContain('GROUP BY');
    expect(llamadas[0].params[0]).toBe(64);
    expect(llamadas[0].params[1]).toEqual(expect.arrayContaining(['adelanto_aprobado', 'cita_cancelada', 'horario_cambiado']));
    expect(llamadas[0].params[2]).toBe(10);
  });

  test('limit por defecto 30 y tope 100', async () => {
    const params = [];
    global.__myNotifClient = {
      query: async (_sql, p) => { params.push(p[2]); return { rows: [] }; },
    };
    await getMyNotifications({ user: { id: 64 }, query: {} }, resMock());
    await getMyNotifications({ user: { id: 64 }, query: { limit: '9999' } }, resMock());
    expect(params).toEqual([30, 100]);
  });

  test('sin usuario autenticado → 401', async () => {
    const res = resMock();
    await getMyNotifications({}, res);
    expect(res.statusCode).toBe(401);
  });

  test('error de base de datos → 500 con mensaje genérico', async () => {
    global.__myNotifClient = { query: async () => { throw new Error('boom interno'); } };
    const res = resMock();
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    await getMyNotifications({ user: { id: 64 } }, res);
    spy.mockRestore();
    expect(res.statusCode).toBe(500);
    expect(res.body.error).toBe('Error al obtener tus avisos');
  });
});
