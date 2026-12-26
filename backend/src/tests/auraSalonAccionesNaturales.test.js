// backend/src/tests/auraSalonAccionesNaturales.test.js
//
// Fase 3 — acciones en frases sin verbo: "gasto de 20.000 en efectivo por
// insumos" o "ingreso de 50.000 por producto en nequi" proponen igual que
// "registra…", sin confundir consultas ("¿cuánto gasté hoy?").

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
const RE_WORKERS = /FROM memberships m LEFT JOIN usuarios u ON u\.id = m\.user_id WHERE m\.business_profile_id = \$1 AND m\.status = 'ACTIVE'/;
const RE_INSERT_ACTION = /INSERT INTO salon_aura_actions/;
const RE_CAJA = /FROM caja_movimientos/;

const CTX = { rows: [{ id: SALON_ID, business_profile_id: 'bp-1', tenant_id: 'tenant-1', plan_saas: 'GROWTH' }] };

function controlador(client) {
  return crearAuraSalonController({
    runAsSystem: async (fn) => fn(client),
    consumirAura: async () => ({ allowed: true, limit: null, current: 0, remaining: null }),
    getLiquidaciones: async () => ({ success: true }),
    ragService: { searchBeautyKnowledge: async () => [], formatKnowledgeContext: () => '' },
  });
}

describe('Aura barra — acciones en frases sin verbo', () => {
  test('"gasto de 20.000 en efectivo por insumos" → propuesta de GASTO 20.000', async () => {
    const client = clienteFalso([[RE_CTX, CTX], [RE_INSERT_ACTION, { rows: [] }]]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: 'gasto de 20.000 en efectivo por insumos' } }),
      res
    );
    expect(res.body.intent).toBe('accion_caja_movimiento');
    expect(res.body.propuesta.parametros).toMatchObject({
      tipo: 'GASTO', monto: 20000, metodo_pago: 'EFECTIVO', concepto: 'INSUMO',
    });
  });

  test('"ingreso de 50.000 por producto en nequi" → propuesta de INGRESO 50.000 NEQUI', async () => {
    const client = clienteFalso([[RE_CTX, CTX], [RE_INSERT_ACTION, { rows: [] }]]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: 'ingreso de 50.000 por producto en nequi' } }),
      res
    );
    expect(res.body.intent).toBe('accion_caja_movimiento');
    expect(res.body.propuesta.parametros).toMatchObject({
      tipo: 'INGRESO', monto: 50000, metodo_pago: 'NEQUI', concepto: 'PRODUCTO',
    });
  });

  test('"¿cuánto gasté hoy?" sigue siendo consulta, no acción', async () => {
    const client = clienteFalso([[RE_CTX, CTX], [RE_CAJA, { rows: [] }]]);
    const res = resMock();
    await controlador(client).askAura(reqMock({ body: { question: '¿cuánto gasté hoy?' } }), res);
    expect(res.body.intent).toBe('caja_hoy');
    expect(res.body.propuesta).toBeUndefined();
  });

  test('"adelanto de 50.000 a Sonia Herrera" sin verbo → propuesta de adelanto', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX],
      [RE_WORKERS, { rows: [{ user_id: 64, nombre: 'Sonia Herrera' }] }],
      [RE_INSERT_ACTION, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: 'adelanto de 50.000 a Sonia Herrera' } }),
      res
    );
    expect(res.body.intent).toBe('accion_adelanto');
    expect(res.body.propuesta.parametros).toMatchObject({ worker_id: 64, monto: 50000 });
  });

  test('"gasto de 20.000" sin decir ingreso/gasto no aplica; con frase de consulta tampoco', async () => {
    const client = clienteFalso([[RE_CTX, CTX], [RE_CAJA, { rows: [] }]]);
    const res = resMock();
    await controlador(client).askAura(reqMock({ body: { question: '¿cuánto fue el gasto de ayer?' } }), res);
    expect(res.body.intent).toBe('caja_ayer');
    expect(res.body.propuesta).toBeUndefined();
  });
});
