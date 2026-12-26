// backend/src/tests/auraSalonQuota.test.js
//
// «Aura para el negocio» en la barra del salón: exige AURA_BUSINESS y consume
// una consulta de AURA_QUERIES por pregunta (mismo medidor que el Co-Pilot).
// La consulta al medidor se inyecta para probar cada respuesta sin BD.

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
        if (re.test(limpio)) {
          return typeof valor === 'function' ? valor(params, limpio) : valor;
        }
      }
      return { rows: [] };
    },
  };
}

const RE_CTX = /FROM salones s LEFT JOIN business_profiles bp ON bp\.id = s\.business_profile_id WHERE s\.id = \$1/;
const CTX = { rows: [{ id: SALON_ID, business_profile_id: 'bp-1', tenant_id: 'tenant-1', plan_saas: 'GROWTH' }] };

function controlador(client, consumirAura) {
  return crearAuraSalonController({
    runAsSystem: async (fn) => fn(client),
    getLiquidaciones: async () => ({ success: true }),
    consumirAura,
    ragService: {
      searchBeautyKnowledge: async () => [],
      formatKnowledgeContext: () => '',
    },
  });
}

describe('Aura barra — plan AURA_BUSINESS y cuota AURA_QUERIES', () => {
  test('plan sin AURA_BUSINESS → 403 AURA_ENTITLEMENT_REQUIRED y no consulta datos del salón', async () => {
    const client = clienteFalso([[RE_CTX, CTX]]);
    const res = resMock();
    let recibido = null;

    await controlador(client, async (args) => {
      recibido = args;
      return { allowed: false, reason: 'Feature not included in plan', plan: 'FREE_TRIAL', limit: 0 };
    }).askAura(reqMock({ body: { question: '¿Cuánto ingresó hoy?' } }), res);

    expect(recibido).toEqual({ tenantId: 'bp-1', userId: OWNER_ID });
    expect(res.statusCode).toBe(403);
    expect(res.body).toMatchObject({
      success: false,
      error: 'AURA_ENTITLEMENT_REQUIRED',
      required: 'AURA_BUSINESS',
      currentPlan: 'FREE_TRIAL',
      upgradeUrl: '/saas/billing',
    });
    expect(client.llamadas.some((c) => /FROM caja_movimientos/.test(c.sql))).toBe(false);
  });

  test('cuota agotada → 429 AURA_QUOTA_EXCEEDED con límite y usado', async () => {
    const client = clienteFalso([[RE_CTX, CTX]]);
    const res = resMock();

    await controlador(client, async () => ({
      allowed: false, reason: 'Quota exceeded', plan: 'FREE_TRIAL_LEGACY', limit: 10, current: 10, remaining: 0,
    })).askAura(reqMock({ body: { question: '¿Cuánto ingresó hoy?' } }), res);

    expect(res.statusCode).toBe(429);
    expect(res.body).toMatchObject({
      success: false,
      error: 'AURA_QUOTA_EXCEEDED',
      limit: 10,
      current: 10,
      upgradeUrl: '/saas/billing',
    });
    expect(res.body.message).toContain('10');
    expect(client.llamadas.some((c) => /FROM caja_movimientos/.test(c.sql))).toBe(false);
  });

  test('permitida → responde normal e incluye uso_aura {usado, limite, restante}', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX],
      [/FROM caja_movimientos WHERE salon_id = \$1 AND fecha_movimiento >= \$2 AND fecha_movimiento <= \$3 GROUP BY tipo/,
        { rows: [{ tipo: 'INGRESO', total: '120000.00', n: 2 }] }],
    ]);
    const res = resMock();

    await controlador(client, async () => ({
      allowed: true, plan: 'FREE_TRIAL_LEGACY', limit: 10, current: 3, remaining: 7,
    })).askAura(reqMock({ body: { question: '¿Cuánto ingresó hoy?' } }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.intent).toBe('caja_hoy');
    expect(res.body.uso_aura).toEqual({ usado: 3, limite: 10, restante: 7 });
  });

  test('plan sin límite (unlimited) → uso_aura.limite null', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX],
      [/FROM caja_movimientos/, { rows: [] }],
    ]);
    const res = resMock();

    await controlador(client, async () => ({
      allowed: true, plan: 'ENTERPRISE', limit: 'unlimited', current: 1, remaining: null,
    })).askAura(reqMock({ body: { question: '¿Cuánto ingresó hoy?' } }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.uso_aura).toEqual({ usado: 1, limite: null, restante: null });
  });

  test('si el medidor falla → 503 AURA_QUOTA_UNAVAILABLE (falla cerrado)', async () => {
    const client = clienteFalso([[RE_CTX, CTX]]);
    const res = resMock();

    await controlador(client, async () => { throw new Error('BD caída'); })
      .askAura(reqMock({ body: { question: '¿Cuánto ingresó hoy?' } }), res);

    expect(res.statusCode).toBe(503);
    expect(res.body).toMatchObject({ success: false, error: 'AURA_QUOTA_UNAVAILABLE' });
    expect(client.llamadas.some((c) => /FROM caja_movimientos/.test(c.sql))).toBe(false);
  });

  test('salón sin business_profile → 403 AURA_SAAS_CONTEXT', async () => {
    const client = clienteFalso([
      [RE_CTX, { rows: [{ id: SALON_ID, business_profile_id: null, tenant_id: null, plan_saas: 'FREE_TRIAL' }] }],
    ]);
    const res = resMock();

    await controlador(client, async () => ({ allowed: false, reason: 'SaaS context required' }))
      .askAura(reqMock({ body: { question: '¿Cuánto ingresó hoy?' } }), res);

    expect(res.statusCode).toBe(403);
    expect(res.body).toMatchObject({ success: false, error: 'AURA_SAAS_CONTEXT' });
  });

  test('confirmAura no consume cuota (confirmar no es consultar)', async () => {
    const client = clienteFalso([]);
    const res = resMock();
    let llamadasMedidor = 0;

    await controlador(client, async () => {
      llamadasMedidor += 1;
      return { allowed: true, limit: null, current: 0, remaining: null };
    }).confirmAura(reqMock({ body: { token: 'token-inexistente', confirmar: true } }), res);

    expect(res.statusCode).toBe(404);
    expect(llamadasMedidor).toBe(0);
  });
});
