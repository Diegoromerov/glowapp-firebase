// backend/src/tests/auraSalonAmbiguedad.test.js
//
// Fase 2 — ambigüedad de profesionales: con dos "Sonia" en el equipo, Aura
// pregunta cuál en vez de agendar/registrar con la primera que encuentre.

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
const DOS_SONIAS = [{ user_id: 64, nombre: 'Sonia Herrera' }, { user_id: 65, nombre: 'Sonia Gómez' }];

function controlador(client) {
  return crearAuraSalonController({
    runAsSystem: async (fn) => fn(client),
    consumirAura: async () => ({ allowed: true, limit: null, current: 0, remaining: null }),
    getLiquidaciones: async () => ({ success: true }),
    ragService: { searchBeautyKnowledge: async () => [], formatKnowledgeContext: () => '' },
  });
}

describe('Aura barra — ambigüedad de profesionales', () => {
  test('agendar cita con "Sonia" habiendo dos Sonias → pregunta cuál', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX],
      [RE_WORKERS, { rows: DOS_SONIAS }],
      [RE_SERVICES, { rows: [{ id: 'svc-1', name: 'Manicure tradicional', price: '36000', duration_minutes: 35 }] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: 'agenda una cita de Manicure tradicional con Sonia mañana a las 10:00' } }),
      res
    );
    expect(res.body.intent).toBe('accion_incompleta');
    expect(res.body.texto).toContain('Hay varios profesionales que coinciden');
    expect(res.body.texto).toContain('Sonia Herrera');
    expect(res.body.texto).toContain('Sonia Gómez');
    expect(client.llamadas.find((c) => RE_INSERT_ACTION.test(c.sql))).toBeFalsy();
  });

  test('adelanto con "Sonia" habiendo dos Sonias → pregunta cuál', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX],
      [RE_WORKERS, { rows: DOS_SONIAS }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: 'registra un adelanto de 50.000 a Sonia' } }),
      res
    );
    expect(res.body.intent).toBe('accion_incompleta');
    expect(res.body.texto).toContain('Hay varios profesionales que coinciden');
  });

  test('servicio sin cita con "Sonia" habiendo dos Sonias → pregunta cuál', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX],
      [RE_WORKERS, { rows: DOS_SONIAS }],
      [RE_SERVICES, { rows: [{ id: 'svc-1', name: 'Corte', price: '50000' }] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: 'servicio sin cita con Sonia de Corte en efectivo' } }),
      res
    );
    expect(res.body.intent).toBe('accion_incompleta');
    expect(res.body.texto).toContain('Hay varios profesionales que coinciden');
  });

  test('con el nombre completo ("Sonia Gómez") no hay ambigüedad', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX],
      [RE_WORKERS, { rows: DOS_SONIAS }],
      [RE_SERVICES, { rows: [{ id: 'svc-1', name: 'Manicure tradicional', price: '36000', duration_minutes: 35 }] }],
      [RE_INSERT_ACTION, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: 'agenda una cita de Manicure tradicional con Sonia Gómez mañana a las 10:00' } }),
      res
    );
    expect(res.body.intent).toBe('accion_agendar_cita');
    expect(res.body.propuesta.parametros.provider_id).toBe(65);
  });
});
