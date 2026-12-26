// backend/src/tests/auraSalonActionsTtl.test.js
//
// Fase 2 — propuestas seguras en el tiempo: vencimiento a los 30 minutos,
// fecha real del movimiento de caja, cita que no puede quedar en el pasado y
// limpieza de propuestas vencidas / ejecuciones colgadas.

'use strict';

const { crearAuraSalonController } = require('../controllers/auraSalonController');
const { limpiarAuraVencidas } = require('../services/auraCleanupService');

const SALON_ID = 17;
const OWNER_ID = 10;

function resMock() {
  const r = { statusCode: 200, body: null };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
}

function reqMock(extra = {}) {
  return {
    user: { id: OWNER_ID, tenant_id: 'tenant-1' },
    salonId: SALON_ID,
    salonMembership: { sub_rol: 'DUEÑO' },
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

const RE_SELECT_ACTION = /FROM salon_aura_actions a JOIN salones s ON s\.id = a\.salon_id/;
const RE_CLAIM = /UPDATE salon_aura_actions SET estado = 'EN_CURSO'/;
const RE_RECHAZO = /UPDATE salon_aura_actions SET estado = 'RECHAZADA'/;
const RE_INSERT_CAJA = /INSERT INTO caja_movimientos/;
const RE_CIERRE = /UPDATE salon_aura_actions SET estado = \$1/;

function filaAccion(extra = {}) {
  return {
    id: 5,
    accion: 'caja_movimiento',
    parametros: {
      tipo: 'INGRESO', concepto: 'PRODUCTO', monto: 50000, metodo_pago: 'EFECTIVO', descripcion: 'venta de producto',
    },
    estado: 'PROPUESTA',
    user_id: OWNER_ID,
    tenant_id: 'tenant-1',
    plan_saas: 'GROWTH',
    ...extra,
  };
}

function controlador(client, extra = {}) {
  return crearAuraSalonController({
    runAsSystem: async (fn) => fn(client),
    consumirAura: async () => ({ allowed: true, limit: null, current: 0, remaining: null }),
    getLiquidaciones: async () => ({ success: true }),
    ragService: { searchBeautyKnowledge: async () => [], formatKnowledgeContext: () => '' },
    ...extra,
  });
}

describe('Aura barra — vencimiento y datos correctos de las propuestas', () => {
  test('propuesta vencida → 409 EXPIRADA, se marca RECHAZADA y no se ejecuta', async () => {
    const client = clienteFalso([
      [RE_SELECT_ACTION, { rows: [filaAccion({ expira_en: new Date(Date.now() - 60000).toISOString() })] }],
      [RE_RECHAZO, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).confirmAura(reqMock({ body: { token: 'tok-1', confirmar: true } }), res);

    expect(res.statusCode).toBe(409);
    expect(res.body).toMatchObject({
      success: false,
      error: 'Esta propuesta expiró. Pide la acción de nuevo.',
      estado: 'EXPIRADA',
    });
    expect(client.llamadas.find((c) => RE_CLAIM.test(c.sql))).toBeFalsy();
    expect(client.llamadas.find((c) => RE_INSERT_CAJA.test(c.sql))).toBeFalsy();
    const rechazo = client.llamadas.find((c) => RE_RECHAZO.test(c.sql));
    expect(rechazo).toBeTruthy();
    expect(rechazo.sql).toContain('"motivo":"expirada"');
  });

  test('propuesta vigente (expira_en futuro) se confirma normal', async () => {
    const client = clienteFalso([
      [RE_SELECT_ACTION, { rows: [filaAccion({ expira_en: new Date(Date.now() + 60000).toISOString() })] }],
      [RE_CLAIM, { rows: [{ id: 5 }] }],
      [RE_INSERT_CAJA, { rows: [{ id: 99, tipo: 'INGRESO', concepto: 'PRODUCTO', monto: '50000', metodo_pago: 'EFECTIVO', constancia_ref: 'CJ-17-0001' }] }],
      [RE_CIERRE, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).confirmAura(reqMock({ body: { token: 'tok-1', confirmar: true } }), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.estado).toBe('EJECUTADA');
  });

  test('caja: el movimiento usa fecha_movimiento de la propuesta, no NOW()', async () => {
    const fechaPropuesta = '2026-12-20T15:00:00.000Z';
    const fila = filaAccion({
      expira_en: new Date(Date.now() + 60000).toISOString(),
      parametros: {
        tipo: 'INGRESO', concepto: 'PRODUCTO', monto: 50000, metodo_pago: 'EFECTIVO',
        descripcion: 'venta', fecha_movimiento: fechaPropuesta,
      },
    });
    const client = clienteFalso([
      [RE_SELECT_ACTION, { rows: [fila] }],
      [RE_CLAIM, { rows: [{ id: 5 }] }],
      [RE_INSERT_CAJA, { rows: [{ id: 99, tipo: 'INGRESO', concepto: 'PRODUCTO', monto: '50000', metodo_pago: 'EFECTIVO', constancia_ref: 'CJ-17-0001' }] }],
      [RE_CIERRE, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).confirmAura(reqMock({ body: { token: 'tok-1', confirmar: true } }), res);

    const ins = client.llamadas.find((c) => RE_INSERT_CAJA.test(c.sql));
    expect(ins.sql).toContain('COALESCE($10::timestamptz, NOW())');
    expect(ins.params[9]).toBe(fechaPropuesta);
  });

  test('el claim marca en_curso_desde para detectar ejecuciones colgadas', async () => {
    const client = clienteFalso([
      [RE_SELECT_ACTION, { rows: [filaAccion({ expira_en: new Date(Date.now() + 60000).toISOString() })] }],
      [RE_CLAIM, { rows: [{ id: 5 }] }],
      [RE_INSERT_CAJA, { rows: [{ id: 99, tipo: 'INGRESO', concepto: 'PRODUCTO', monto: '50000', metodo_pago: 'EFECTIVO', constancia_ref: 'CJ-17-0001' }] }],
      [RE_CIERRE, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).confirmAura(reqMock({ body: { token: 'tok-1', confirmar: true } }), res);
    const claim = client.llamadas.find((c) => RE_CLAIM.test(c.sql));
    expect(claim.sql).toContain('en_curso_desde = NOW()');
  });

  test('agendar_cita confirmada cuando la hora ya pasó → ERROR sin crear la cita', async () => {
    const crear = jest.fn();
    const fila = filaAccion({
      accion: 'agendar_cita',
      expira_en: new Date(Date.now() + 60000).toISOString(),
      parametros: {
        provider_id: 64, professional_nombre: 'Sonia Herrera', service_ids: ['svc-1'],
        service_nombre: 'Manicure tradicional', precio: 36000,
        scheduled_at: '2020-01-01T15:00:00.000Z', fecha: '2020-01-01', hora: '10:00',
      },
    });
    const client = clienteFalso([
      [RE_SELECT_ACTION, { rows: [fila] }],
      [RE_CLAIM, { rows: [{ id: 5 }] }],
      [RE_CIERRE, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client, { createSalonBooking: crear })
      .confirmAura(reqMock({ body: { token: 'tok-1', confirmar: true } }), res);

    expect(crear).not.toHaveBeenCalled();
    expect(res.body.estado).toBe('ERROR');
    expect(res.body.texto).toContain('quedó en el pasado');
  });

  test('limpiarAuraVencidas marca PROPUESTA vencidas y EN_CURSO colgadas', async () => {
    const calls = [];
    const fake = {
      query: async (sql, params) => {
        calls.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params });
        if (/SET estado = 'RECHAZADA'/.test(sql)) return { rowCount: 2, rows: [{ id: 1 }, { id: 2 }] };
        if (/SET estado = 'ERROR'/.test(sql)) return { rowCount: 1, rows: [{ id: 9 }] };
        return { rowCount: 0, rows: [] };
      },
    };
    const ahora = new Date('2026-12-26T15:00:00.000Z');
    const res = await limpiarAuraVencidas(fake, { ahora, limite: 100 });

    expect(res).toEqual({ expiradas: 2, colgadas: 1 });
    const rechazo = calls[0];
    expect(rechazo.sql).toContain('estado = \'PROPUESTA\'');
    expect(rechazo.sql).toContain('expira_en < $1');
    expect(rechazo.sql).toContain('"motivo":"expirada"');
    expect(rechazo.params[0]).toBe(ahora);
    expect(rechazo.params[1]).toBe(100);
    const colgada = calls[1];
    expect(colgada.sql).toContain('estado = \'EN_CURSO\'');
    expect(colgada.sql).toContain('"motivo":"timeout"');
    // corte = ahora - 2 minutos
    expect(new Date(colgada.params[0]).getTime()).toBe(ahora.getTime() - 2 * 60 * 1000);
  });
});
