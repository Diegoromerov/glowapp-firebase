// backend/src/tests/salonAdvanceRequests.test.js
//
// Fase 3 · T3 — Solicitudes de adelanto con aprobación del dueño/admin (D8.3).

'use strict';

jest.mock('../config/db', () => ({ pool: {}, systemPool: {} }));
jest.mock('../config/tenantRouting', () => ({
  runAsSystem: async (_deps, fn) => fn(global.__advClient),
}));

const ctrl = require('../controllers/salonAdvanceRequestsController');

const SALON_ID = 21;
const SONIA_ID = 64;
const DUENO_ID = 10;
const REQUEST_ID = '301';

function resMock() {
  const r = { statusCode: 200, body: null };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
}

function reqMock(extra = {}) {
  return {
    user: { id: SONIA_ID },
    salonId: SALON_ID,
    salonMembership: { sub_rol: 'EMPLEADO' },
    params: { salonId: String(SALON_ID) },
    query: {},
    body: {},
    ...extra,
  };
}

function clienteFalso(reglas) {
  const llamadas = [];
  return {
    llamadas,
    query: async (sql, params = []) => {
      const limpio = String(sql).replace(/\s+/g, ' ').trim();
      llamadas.push({ sql: limpio, params });
      for (const [re, valor] of reglas) {
        if (re.test(limpio)) return typeof valor === 'function' ? valor(params, limpio) : valor;
      }
      return { rows: [] };
    },
  };
}

/** Reglas base: Sonia (64) con comisión 80%, bruto del periodo 100.000 → neto 80.000. */
function reglasBase(opts = {}) {
  const membresia = (params) => ({
    rows: params[1] === SONIA_ID
      ? [{ user_id: SONIA_ID, role: 'MEMBER', sub_rol: 'EMPLEADO', comision_porcentaje: 80, recibe_pagos: true }]
      : [],
  });
  return [
    [/FROM salones s LEFT JOIN business_profiles bp ON bp\.id = s\.business_profile_id WHERE s\.id = \$1/,
      opts.ctx === null ? { rows: [] } : { rows: [{ id: SALON_ID, business_profile_id: 'bp-1', tenant_id: 'tenant-1', periodo_liquidacion: 'MES' }] }],
    [/FROM memberships m LEFT JOIN usuarios u ON u\.id = m\.user_id WHERE m\.business_profile_id = \$1 AND m\.user_id = \$2 AND m\.status = 'ACTIVE'/, membresia],
    [/FROM caja_movimientos m WHERE m\.salon_id = \$1 AND m\.persona_id = \$2 AND m\.tipo = 'INGRESO'/, { rows: [{ n: 2, bruto: '100000.00' }] }],
    [/FROM salon_worker_advances WHERE salon_id = \$1 AND worker_id = \$2 AND estado = 'PENDIENTE_DESCUENTO'/,
      { rows: [{ total: opts.adelantosPendientes ?? '0' }] }],
    [/SELECT id, monto, creado_en FROM salon_worker_advance_requests WHERE salon_id = \$1 AND worker_id = \$2 AND estado = 'SOLICITADO' LIMIT 1/,
      { rows: opts.pendiente ? [opts.pendiente] : [] }],
    [/INSERT INTO salon_worker_advance_requests/,
      typeof opts.insertRequest === 'function' ? opts.insertRequest : { rows: opts.insertRequest || [] }],
    [/FROM salon_worker_advance_requests WHERE tenant_id = \$1 AND salon_id = \$2 AND worker_id = \$3 AND idempotency_key = \$4/,
      { rows: opts.prevByIden ? [opts.prevByIden] : [] }],
  ];
}

describe('POST /api/salon/:salonId/me/advance-requests', () => {
  const bodyOk = { monto: 50000, motivo: 'Cita médica', idempotency_key: 'k-1' };

  test('crea la solicitud SOLICITADO si el monto cabe en el cupo (80% de 100.000 = 80.000)', async () => {
    const client = clienteFalso(reglasBase({
      insertRequest: (params) => ({ rows: [{
        id: 900, tenant_id: 'tenant-1', salon_id: SALON_ID, worker_id: SONIA_ID,
        monto: params[3], motivo: params[4], estado: 'SOLICITADO', creado_en: new Date(),
      }] }),
    }));
    global.__advClient = client;
    const res = resMock();
    await ctrl.createMyAdvanceRequest(reqMock({ body: bodyOk }), res);

    expect(res.statusCode).toBe(201);
    expect(res.body.request).toMatchObject({ id: 900, estado: 'SOLICITADO', monto: 50000, motivo: 'Cita médica' });
    expect(res.body.cupo).toBe(80000);
    expect(res.body.devengado_neto).toBe(80000);
    const ins = client.llamadas.find((c) => c.sql.startsWith('INSERT INTO salon_worker_advance_requests'));
    expect(ins.params).toEqual(['tenant-1', SALON_ID, SONIA_ID, 50000, 'Cita médica', 'k-1']);
  });

  test('rechaza si el monto supera el cupo (ADVANCE_EXCEEDS_EARNINGS) y no inserta', async () => {
    const client = clienteFalso(reglasBase());
    global.__advClient = client;
    const res = resMock();
    await ctrl.createMyAdvanceRequest(reqMock({ body: { ...bodyOk, monto: 90000 } }), res);

    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('ADVANCE_EXCEEDS_EARNINGS');
    expect(res.body.cupo).toBe(80000);
    expect(client.llamadas.some((c) => c.sql.startsWith('INSERT'))).toBe(false);
  });

  test('descuenta adelantos pendientes de descuento del cupo', async () => {
    global.__advClient = clienteFalso(reglasBase({ adelantosPendientes: '30000' }));
    const res = resMock();
    await ctrl.createMyAdvanceRequest(reqMock({ body: { ...bodyOk, monto: 60000 } }), res);

    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('ADVANCE_EXCEEDS_EARNINGS');
    expect(res.body.cupo).toBe(50000);
    expect(res.body.adelantos_pendientes).toBe(30000);
  });

  test('no permite dos solicitudes pendientes (409 ADVANCE_REQUEST_PENDING)', async () => {
    const client = clienteFalso(reglasBase({ pendiente: { id: REQUEST_ID, monto: '20000', creado_en: new Date() } }));
    global.__advClient = client;
    const res = resMock();
    await ctrl.createMyAdvanceRequest(reqMock({ body: bodyOk }), res);

    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('ADVANCE_REQUEST_PENDING');
    expect(res.body.solicitud_id).toBe(REQUEST_ID);
  });

  test('conflicto de índice único (carrera) → 409 ADVANCE_REQUEST_PENDING', async () => {
    const client = clienteFalso(reglasBase({
      insertRequest: () => { const e = new Error('duplicate key'); e.code = '23505'; throw e; },
    }));
    global.__advClient = client;
    const res = resMock();
    await ctrl.createMyAdvanceRequest(reqMock({ body: bodyOk }), res);
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('ADVANCE_REQUEST_PENDING');
  });

  test('idempotencia: mismo idempotency_key devuelve la solicitud previa (200 repetido)', async () => {
    const prev = { id: 900, monto: '50000.00', motivo: 'Cita médica', estado: 'SOLICITADO', creado_en: new Date(), worker_id: SONIA_ID, salon_id: SALON_ID, tenant_id: 'tenant-1' };
    const client = clienteFalso(reglasBase({ insertRequest: { rows: [] }, prevByIden: prev }));
    global.__advClient = client;
    const res = resMock();
    await ctrl.createMyAdvanceRequest(reqMock({ body: bodyOk }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.repetido).toBe(true);
    expect(res.body.request.monto).toBe(50000);
  });

  test('exige motivo y idempotency_key', async () => {
    global.__advClient = clienteFalso(reglasBase());
    let res = resMock();
    await ctrl.createMyAdvanceRequest(reqMock({ body: { ...bodyOk, motivo: '   ' } }), res);
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('ADVANCE_REASON_REQUIRED');

    res = resMock();
    await ctrl.createMyAdvanceRequest(reqMock({ body: { monto: 10000, motivo: 'x' } }), res);
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('ADVANCE_IDEMPOTENCY_REQUIRED');

    res = resMock();
    await ctrl.createMyAdvanceRequest(reqMock({ body: { ...bodyOk, monto: 0 } }), res);
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('ADVANCE_AMOUNT_INVALID');
  });

  test('quien no es miembro activo del salón no puede pedir (403 NOT_SALON_MEMBER)', async () => {
    global.__advClient = clienteFalso(reglasBase());
    const res = resMock();
    await ctrl.createMyAdvanceRequest(reqMock({ user: { id: 9999 }, body: bodyOk }), res);
    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('NOT_SALON_MEMBER');
  });
});

describe('GET /api/salon/:salonId/me/advance-requests', () => {
  test('devuelve cupo y las solicitudes de la trabajadora', async () => {
    const client = clienteFalso([
      ...reglasBase(),
      [/FROM salon_worker_advance_requests r LEFT JOIN usuarios ru ON ru\.id = r\.resuelto_por WHERE r\.salon_id = \$1 AND r\.worker_id = \$2/,
        { rows: [{ id: 900, monto: '50000.00', motivo: 'Cita médica', estado: 'SOLICITADO', creado_en: new Date(), resuelto_en: null, nota_resolucion: null, advance_id: null, resuelto_por_nombre: null }] }],
    ]);
    global.__advClient = client;
    const res = resMock();
    await ctrl.listMyAdvanceRequests(reqMock(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.cupo).toBe(80000);
    expect(res.body.requests).toHaveLength(1);
    expect(res.body.requests[0].monto).toBe(50000);
  });
});

describe('PATCH /api/salon/:salonId/me/advance-requests/:requestId/withdraw', () => {
  test('retira una solicitud pendiente', async () => {
    const client = clienteFalso([
      [/UPDATE salon_worker_advance_requests SET estado = 'RETIRADO'/, { rows: [{ id: 900, monto: '50000.00', motivo: 'x', estado: 'RETIRADO', creado_en: new Date(), resuelto_en: new Date() }] }],
    ]);
    global.__advClient = client;
    const res = resMock();
    await ctrl.withdrawMyAdvanceRequest(reqMock({ params: { salonId: String(SALON_ID), requestId: '900' } }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.request.estado).toBe('RETIRADO');
    const upd = client.llamadas.find((c) => c.sql.startsWith('UPDATE'));
    expect(upd.params).toEqual([900, SALON_ID, SONIA_ID, SONIA_ID]);
  });

  test('solicitud ya resuelta → 409 ADVANCE_REQUEST_NOT_PENDING', async () => {
    global.__advClient = clienteFalso([
      [/UPDATE salon_worker_advance_requests SET estado = 'RETIRADO'/, { rows: [] }],
      [/FROM salon_worker_advance_requests WHERE id = \$1 AND salon_id = \$2 AND worker_id = \$3/,
        { rows: [{ id: 900, monto: '50000.00', motivo: 'x', estado: 'APROBADO', creado_en: new Date(), resuelto_en: new Date() }] }],
    ]);
    const res = resMock();
    await ctrl.withdrawMyAdvanceRequest(reqMock({ params: { salonId: String(SALON_ID), requestId: '900' } }), res);
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('ADVANCE_REQUEST_NOT_PENDING');
  });
});

describe('GET /api/salon/:salonId/advance-requests (dueño/admin)', () => {
  const adminReq = (extra = {}) => reqMock({ user: { id: DUENO_ID }, salonMembership: { sub_rol: 'DUEÑO' }, ...extra });

  test('lista las solicitudes del salón filtrando por estado', async () => {
    const client = clienteFalso([
      [/FROM salon_worker_advance_requests r LEFT JOIN usuarios u ON u\.id = r\.worker_id/, { rows: [{ id: 900, worker_id: SONIA_ID, monto: '50000.00', motivo: 'x', estado: 'SOLICITADO', worker_nombre: 'Sonia', creado_en: new Date() }] }],
    ]);
    global.__advClient = client;
    const res = resMock();
    await ctrl.listAdvanceRequests(adminReq({ query: { estado: 'SOLICITADO' } }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.requests[0]).toMatchObject({ id: 900, worker_nombre: 'Sonia', monto: 50000 });
    const q = client.llamadas[0];
    expect(q.params).toEqual([SALON_ID, 'SOLICITADO']);
  });

  test('una trabajadora no administradora no puede listar (403)', async () => {
    global.__advClient = clienteFalso([]);
    const res = resMock();
    await ctrl.listAdvanceRequests(reqMock(), res);
    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('FORBIDDEN_ROLE');
  });

  test('estado inválido → 400', async () => {
    global.__advClient = clienteFalso([]);
    const res = resMock();
    await ctrl.listAdvanceRequests(adminReq({ query: { estado: 'PAGADO' } }), res);
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('ADVANCE_STATE_INVALID');
  });
});

describe('PATCH /api/salon/:salonId/advance-requests/:requestId/resolve', () => {
  const adminReq = (body) => reqMock({
    user: { id: DUENO_ID },
    salonMembership: { sub_rol: 'DUEÑO' },
    params: { salonId: String(SALON_ID), requestId: REQUEST_ID },
    body,
  });
  const solicitud = { id: 301, tenant_id: 'tenant-1', salon_id: SALON_ID, worker_id: SONIA_ID, monto: '50000.00', motivo: 'Cita médica', estado: 'SOLICITADO', advance_id: null, creado_en: new Date() };

  test('APROBAR crea el adelanto real por el monto pedido y enlaza advance_id', async () => {
    const client = clienteFalso([
      ...reglasBase(),
      [/FROM salon_worker_advance_requests WHERE id = \$1 AND salon_id = \$2 FOR UPDATE/, { rows: [solicitud] }],
      [/INSERT INTO salon_worker_advances/, { rows: [{ id: 555, voucher_ref: 'AD-21-20261229-ABCD', monto: '50000.00', descripcion: 'Adelanto solicitado: Cita médica', estado: 'PENDIENTE_DESCUENTO', creado_en: new Date() }] }],
      [/UPDATE salon_worker_advance_requests SET estado = 'APROBADO'/, (params) => ({ rows: [{ ...solicitud, estado: 'APROBADO', advance_id: params[4], resuelto_por: DUENO_ID, resuelto_en: new Date() }] })],
    ]);
    global.__advClient = client;
    const res = resMock();
    await ctrl.resolveAdvanceRequest(adminReq({ decision: 'APROBAR' }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.request).toMatchObject({ estado: 'APROBADO', advance_id: 555 });
    expect(res.body.advance).toMatchObject({ id: 555, estado: 'PENDIENTE_DESCUENTO', monto: 50000 });
    const advIns = client.llamadas.find((c) => c.sql.startsWith('INSERT INTO salon_worker_advances'));
    expect(advIns.sql).toContain("'EFECTIVO'");
    // params: [tenant, salon, worker, monto, descripcion, voucher, creado_por, idem]
    expect(advIns.params).toEqual([
      'tenant-1', SALON_ID, SONIA_ID, 50000, 'Adelanto solicitado: Cita médica',
      expect.stringMatching(/^AD-21-\d{8}-[0-9A-F]{4}$/), DUENO_ID, 'advance-request-301',
    ]);
  });

  test('RECHAZAR actualiza la solicitud y no crea adelanto', async () => {
    const client = clienteFalso([
      ...reglasBase(),
      [/FROM salon_worker_advance_requests WHERE id = \$1 AND salon_id = \$2 FOR UPDATE/, { rows: [solicitud] }],
      [/UPDATE salon_worker_advance_requests SET estado = 'RECHAZADO'/, { rows: [{ ...solicitud, estado: 'RECHAZADO', resuelto_por: DUENO_ID, resuelto_en: new Date(), nota_resolucion: 'Habla conmigo' }] }],
    ]);
    global.__advClient = client;
    const res = resMock();
    await ctrl.resolveAdvanceRequest(adminReq({ decision: 'RECHAZAR', nota: 'Habla conmigo' }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.request.estado).toBe('RECHAZADO');
    expect(res.body.advance).toBeUndefined();
    expect(client.llamadas.some((c) => c.sql.startsWith('INSERT'))).toBe(false);
  });

  test('solicitud ya resuelta → 409 ADVANCE_REQUEST_NOT_PENDING', async () => {
    global.__advClient = clienteFalso([
      ...reglasBase(),
      [/FROM salon_worker_advance_requests WHERE id = \$1 AND salon_id = \$2 FOR UPDATE/, { rows: [{ ...solicitud, estado: 'APROBADO' }] }],
    ]);
    const res = resMock();
    await ctrl.resolveAdvanceRequest(adminReq({ decision: 'APROBAR' }), res);
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('ADVANCE_REQUEST_NOT_PENDING');
  });

  test('si la trabajadora ya no es miembro activo, no aprueba (409 WORKER_NOT_ACTIVE_IN_SALON)', async () => {
    global.__advClient = clienteFalso([
      ...reglasBase(),
      [/FROM salon_worker_advance_requests WHERE id = \$1 AND salon_id = \$2 FOR UPDATE/, { rows: [{ ...solicitud, worker_id: 9999 }] }],
    ]);
    const res = resMock();
    await ctrl.resolveAdvanceRequest(adminReq({ decision: 'APROBAR' }), res);
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('WORKER_NOT_ACTIVE_IN_SALON');
  });

  test('si el cupo actual ya no alcanza, no aprueba (409 ADVANCE_EXCEEDS_EARNINGS)', async () => {
    global.__advClient = clienteFalso([
      ...reglasBase({ adelantosPendientes: '40000' }), // cupo = 80.000 - 40.000 = 40.000 < 50.000
      [/FROM salon_worker_advance_requests WHERE id = \$1 AND salon_id = \$2 FOR UPDATE/, { rows: [solicitud] }],
    ]);
    const res = resMock();
    await ctrl.resolveAdvanceRequest(adminReq({ decision: 'APROBAR' }), res);
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('ADVANCE_EXCEEDS_EARNINGS');
    expect(res.body.cupo).toBe(40000);
  });

  test('decision inválida → 400; trabajadora no administradora → 403; solicitud inexistente → 404', async () => {
    global.__advClient = clienteFalso([]);
    let res = resMock();
    await ctrl.resolveAdvanceRequest(adminReq({ decision: 'TALVEZ' }), res);
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('ADVANCE_DECISION_INVALID');

    res = resMock();
    await ctrl.resolveAdvanceRequest(reqMock({ body: { decision: 'APROBAR' }, params: { salonId: String(SALON_ID), requestId: REQUEST_ID } }), res);
    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('FORBIDDEN_ROLE');

    global.__advClient = clienteFalso([
      ...reglasBase(),
      [/FROM salon_worker_advance_requests WHERE id = \$1 AND salon_id = \$2 FOR UPDATE/, { rows: [] }],
    ]);
    res = resMock();
    await ctrl.resolveAdvanceRequest(adminReq({ decision: 'APROBAR' }), res);
    expect(res.statusCode).toBe(404);
    expect(res.body.code).toBe('ADVANCE_REQUEST_NOT_FOUND');
  });
});
