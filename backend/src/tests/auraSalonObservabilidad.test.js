// backend/src/tests/auraSalonObservabilidad.test.js
//
// Fase 4 — log estructurado JSON por consulta (intención, ms, origen) sin PII.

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
  return {
    query: async (sql, params = []) => {
      const limpio = String(sql).replace(/\s+/g, ' ').trim();
      for (const [re, valor] of reglas) {
        if (re.test(limpio)) return typeof valor === 'function' ? valor(params, limpio) : valor;
      }
      return { rows: [] };
    },
  };
}

const RE_CTX = /FROM salones s LEFT JOIN business_profiles bp ON bp\.id = s\.business_profile_id WHERE s\.id = \$1/;
const RE_CAJA = /FROM caja_movimientos/;
const RE_INSERT_ACTION = /INSERT INTO salon_aura_actions/;
const CTX = { rows: [{ id: SALON_ID, business_profile_id: 'bp-1', tenant_id: 'tenant-1', plan_saas: 'GROWTH' }] };

function controlador(client, extra = {}) {
  return crearAuraSalonController({
    runAsSystem: async (fn) => fn(client),
    consumirAura: async () => ({ allowed: true, limit: null, current: 0, remaining: null }),
    ragService: { searchBeautyKnowledge: async () => [], formatKnowledgeContext: () => '' },
    ...extra,
  });
}

function lineasJson(spy, evento) {
  return spy.mock.calls
    .map((args) => {
      try { return JSON.parse(args[0]); } catch { return null; }
    })
    .filter((o) => o && o.evento === evento);
}

describe('Aura — observabilidad (F4)', () => {
  afterEach(() => jest.restoreAllMocks());

  test('consulta de reglas → línea JSON aura_ask con salonId, intent, canal, ms, origen=reglas y sin la pregunta', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const client = clienteFalso([[RE_CTX, CTX], [RE_CAJA, { rows: [] }]]);
    const res = resMock();
    const pregunta = '¿Cuánto ingresó hoy?';
    await controlador(client).askAura(reqMock({ body: { question: pregunta } }), res);

    const lineas = lineasJson(log, 'aura_ask');
    expect(lineas.length).toBe(1);
    expect(lineas[0]).toMatchObject({
      evento: 'aura_ask',
      salonId: SALON_ID,
      intent: 'caja_hoy',
      canal: 'texto',
      origen: 'reglas',
    });
    expect(typeof lineas[0].ms).toBe('number');
    expect(JSON.stringify(lineas[0])).not.toContain('ingresó');
    expect(log.mock.calls.some((a) => String(a[0]).includes(pregunta))).toBe(false);
  });

  test('conocimiento_belleza → origen=rag', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const client = clienteFalso([[RE_CTX, CTX]]);
    const rag = {
      searchBeautyKnowledge: async () => [{ title: 'T', similarity: 0.7 }],
      formatKnowledgeContext: () => 'Texto',
    };
    const res = resMock();
    await controlador(client, { ragService: rag }).askAura(
      reqMock({ body: { question: '¿qué es el retinol?' } }),
      res
    );
    const lineas = lineasJson(log, 'aura_ask');
    expect(lineas[0]).toMatchObject({ intent: 'conocimiento_belleza', origen: 'rag' });
  });

  test('propuesta de acción → origen=accion y canal=voz si viene por voz', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const client = clienteFalso([[RE_CTX, CTX], [RE_INSERT_ACTION, { rows: [] }]]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: 'gasto de 20.000 en efectivo por insumos', canal: 'voz' } }),
      res
    );
    const lineas = lineasJson(log, 'aura_ask');
    expect(lineas[0]).toMatchObject({ intent: 'accion_caja_movimiento', canal: 'voz', origen: 'accion' });
  });

  test('falla la cuota → console.error JSON con motivo cuota y 503', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    const client = clienteFalso([[RE_CTX, CTX]]);
    const res = resMock();
    await controlador(client, {
      consumirAura: async () => { throw new Error('medidor caído'); },
    }).askAura(reqMock({ body: { question: '¿Cuánto ingresó hoy?' } }), res);

    expect(res.statusCode).toBe(503);
    const lineas = lineasJson(err, 'aura_ask_error');
    expect(lineas.length).toBeGreaterThanOrEqual(1);
    expect(lineas[0]).toMatchObject({ motivo: 'cuota' });
  });
});
