// backend/src/tests/auraSalonIntenciones.test.js
//
// Fase 3 — clasificación de intenciones: "cuánto pago de arriendo" no es plan,
// "productos vendidos" es caja y no inventario, "facturé/recaudé" es caja.

'use strict';

const { crearAuraSalonController } = require('../controllers/auraSalonController');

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

const RE_CTX = /FROM salones s LEFT JOIN business_profiles bp ON bp\.id = s\.business_profile_id WHERE s\.id = \$1/;
const RE_CAJA = /FROM caja_movimientos/;
const RE_INV = /FROM inventario_salon/;
const RE_CLIENTES = /FROM bookings b JOIN usuarios uc ON uc\.id = b\.client_id/;

const CTX = { rows: [{ id: SALON_ID, business_profile_id: 'bp-1', tenant_id: 'tenant-1', plan_saas: 'GROWTH' }] };

function controlador(client, extra = {}) {
  return crearAuraSalonController({
    runAsSystem: async (fn) => fn(client),
    consumirAura: async () => ({ allowed: true, limit: null, current: 0, remaining: null }),
    getLiquidaciones: async (_req, resLiq) => {
      resLiq.status(200).json({
        success: true,
        periodo: { tipo: 'QUINCENA', desde: '2026-12-16', hasta: '2026-12-31' },
        workers: [],
        totales: { bruto: 0, comision: 0, adelantos: 0, neto: 0 },
      });
    },
    ragService: { searchBeautyKnowledge: async () => [], formatKnowledgeContext: () => '' },
    ...extra,
  });
}

describe('Aura barra — clasificación de intenciones', () => {
  test('"¿cuánto pago de arriendo?" no se clasifica como plan', async () => {
    const client = clienteFalso([[RE_CTX, CTX]]);
    const res = resMock();
    await controlador(client).askAura(reqMock({ body: { question: '¿cuánto pago de arriendo?' } }), res);
    expect(res.body.intent.startsWith('plan')).toBe(false);
    expect(res.body.intent).toBe('desconocido');
  });

  test.each([
    ['¿cuál es mi plan?', 'plan'],
    ['¿cuánto pago del plan?', 'plan'],
    ['¿cuándo es mi próximo cobro?', 'plan'],
  ])('%s → plan', async (pregunta, esperado) => {
    const client = clienteFalso([[RE_CTX, CTX]]);
    const res = resMock();
    await controlador(client).askAura(reqMock({ body: { question: pregunta } }), res);
    expect(res.body.intent).toBe(esperado);
  });

  test('"¿cuántos productos vendí hoy?" → caja, no inventario', async () => {
    const client = clienteFalso([[RE_CTX, CTX], [RE_CAJA, { rows: [] }], [RE_INV, { rows: [] }]]);
    const res = resMock();
    await controlador(client).askAura(reqMock({ body: { question: '¿cuántos productos vendí hoy?' } }), res);
    expect(res.body.intent).toBe('caja_hoy');
    expect(client.llamadas.find((c) => RE_INV.test(c.sql))).toBeFalsy();
  });

  test('"¿qué productos tengo agotados?" → inventario', async () => {
    const client = clienteFalso([[RE_CTX, CTX], [RE_INV, { rows: [] }]]);
    const res = resMock();
    await controlador(client).askAura(reqMock({ body: { question: '¿qué productos tengo agotados?' } }), res);
    expect(res.body.intent).toBe('inventario');
  });

  test.each([
    '¿cuánto facturé hoy?',
    '¿cuánto recaudé hoy?',
  ])('%s → caja', async (pregunta) => {
    const client = clienteFalso([[RE_CTX, CTX], [RE_CAJA, { rows: [] }]]);
    const res = resMock();
    await controlador(client).askAura(reqMock({ body: { question: pregunta } }), res);
    expect(res.body.intent).toBe('caja_hoy');
  });

  test('"¿cuánto debo liquidar?" → liquidaciones', async () => {
    const client = clienteFalso([[RE_CTX, CTX]]);
    const res = resMock();
    await controlador(client).askAura(reqMock({ body: { question: '¿cuánto debo liquidar?' } }), res);
    expect(res.body.intent).toBe('liquidaciones');
  });

  test('"¿quién es mi cliente más frecuente?" → clientes', async () => {
    const client = clienteFalso([[RE_CTX, CTX], [RE_CLIENTES, { rows: [] }]]);
    const res = resMock();
    await controlador(client).askAura(reqMock({ body: { question: '¿quién es mi cliente más frecuente?' } }), res);
    expect(res.body.intent).toBe('clientes');
  });
});
