// backend/src/tests/auraSalonContexto.test.js
//
// Fase 2 — contexto de aclaración acotado: el contexto pendiente solo completa
// la aclaración cuando el mensaje nuevo es una respuesta corta; una consulta
// de negocio o un saludo no se secuestran.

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
const RE_SERVICES = /FROM services WHERE is_active = true/;
const RE_INSERT_ACTION = /INSERT INTO salon_aura_actions/;

const CTX = { rows: [{ id: SALON_ID, business_profile_id: 'bp-1', tenant_id: 'tenant-1', plan_saas: 'GROWTH' }] };
const WORKER_ROWS = [{ user_id: 64, nombre: 'Sonia Herrera' }];

function controlador(client) {
  return crearAuraSalonController({
    runAsSystem: async (fn) => fn(client),
    consumirAura: async () => ({ allowed: true, limit: null, current: 0, remaining: null }),
    getLiquidaciones: async () => ({ success: true }),
    ragService: { searchBeautyKnowledge: async () => [], formatKnowledgeContext: () => '' },
  });
}

function fechaDdMmAaaa(dias) {
  const co = new Date(Date.now() - 5 * 3600 * 1000 + dias * 86400000);
  const d = String(co.getUTCDate()).padStart(2, '0');
  const m = String(co.getUTCMonth() + 1).padStart(2, '0');
  return { texto: `${d}/${m}/${co.getUTCFullYear()}`, iso: `${co.getUTCFullYear()}-${m}-${d}` };
}

describe('Aura barra — contexto de aclaración acotado', () => {
  const f = fechaDdMmAaaa(3);
  const CONTEXTO = `cita para ${f.texto} 5 00 pm manicure sonia herrera`;

  test('tras una aclaración pendiente, "cuánto ingresó hoy" responde caja (no acción)', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX],
      [/FROM caja_movimientos/, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: 'cuánto ingresó hoy', contexto: CONTEXTO } }),
      res
    );
    expect(res.body.intent).toBe('caja_hoy');
    expect(res.body.propuesta).toBeUndefined();
  });

  test('tras una aclaración pendiente, "hola" responde saludo', async () => {
    const client = clienteFalso([[RE_CTX, CTX]]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: 'hola', contexto: CONTEXTO } }),
      res
    );
    expect(res.body.intent).toBe('saludo');
    expect(res.body.propuesta).toBeUndefined();
  });

  test('una respuesta corta ("manicure semipermanente") sí completa la propuesta', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX],
      [RE_WORKERS, { rows: WORKER_ROWS }],
      [RE_SERVICES, { rows: [{ id: 'svc-semi', name: 'Manicure semipermanente', price: '70000', duration_minutes: 90 }] }],
      [RE_INSERT_ACTION, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: 'manicure semipermanente', contexto: CONTEXTO } }),
      res
    );
    expect(res.body.intent).toBe('accion_agendar_cita');
    expect(res.body.propuesta.parametros).toMatchObject({
      provider_id: 64,
      service_nombre: 'Manicure semipermanente',
      fecha: f.iso,
      hora: '17:00',
    });
  });

  test('una pregunta larga con contexto pendiente no se concatena', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX],
      [/FROM caja_movimientos/, { rows: [] }],
    ]);
    const res = resMock();
    const pregunta = 'muéstrame cuánto entró en la caja de hoy con todos los movimientos detallados';
    await controlador(client).askAura(
      reqMock({ body: { question: pregunta, contexto: CONTEXTO } }),
      res
    );
    expect(res.body.intent.startsWith('caja')).toBe(true);
    expect(res.body.propuesta).toBeUndefined();
  });
});
