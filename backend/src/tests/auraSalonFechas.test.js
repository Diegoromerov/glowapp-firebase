// backend/src/tests/auraSalonFechas.test.js
//
// Fase 3 — periodos y fechas explícitas en consultas de agenda/caja, y parser
// de hora tolerante (fechas con puntos, "5 00 pm", "a las 10").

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
const RE_BOOKINGS = /FROM bookings b LEFT JOIN services s ON s\.id = b\.service_id/;
const RE_CAJA = /FROM caja_movimientos/;

const CTX = { rows: [{ id: SALON_ID, business_profile_id: 'bp-1', tenant_id: 'tenant-1', plan_saas: 'GROWTH' }] };
const SVC_ROWS = [{ id: 'svc-trad', name: 'Manicure tradicional', price: '36000', duration_minutes: 35 }];
const WORKERS = [{ user_id: 64, nombre: 'Sonia Herrera' }];

function controlador(client) {
  return crearAuraSalonController({
    runAsSystem: async (fn) => fn(client),
    consumirAura: async () => ({ allowed: true, limit: null, current: 0, remaining: null }),
    getLiquidaciones: async () => ({ success: true }),
    ragService: { searchBeautyKnowledge: async () => [], formatKnowledgeContext: () => '' },
  });
}

// Fecha de Colombia desplazada n días (UTC-5, sin DST).
function colombiaMasDias(n) {
  const co = new Date(Date.now() - 5 * 3600 * 1000 + n * 86400000);
  return { y: co.getUTCFullYear(), m: co.getUTCMonth(), d: co.getUTCDate(), iso: co.toISOString().slice(0, 10) };
}
function colombiaHoy() {
  const co = new Date(Date.now() - 5 * 3600 * 1000);
  return { y: co.getUTCFullYear(), m: co.getUTCMonth(), d: co.getUTCDate(), dow: co.getUTCDay() };
}
function ymdUtc(y, m, d) {
  return new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
}

describe('Aura barra — periodos y fechas en consultas', () => {
  test('"pasado mañana" es hoy+2 (no mañana)', async () => {
    const client = clienteFalso([[RE_CTX, CTX], [RE_BOOKINGS, { rows: [] }]]);
    const res = resMock();
    await controlador(client).askAura(reqMock({ body: { question: '¿Qué citas hay pasado mañana?' } }), res);
    expect(res.body.intent).toBe('agenda_pasado_manana');
    expect(res.body.periodo.desde).toBe(colombiaMasDias(2).iso);
    expect(res.body.periodo.hasta).toBe(colombiaMasDias(2).iso);
    expect(res.body.texto.toLowerCase()).toContain('pasado mañana');
  });

  test('"semana pasada" es el lunes a domingo anterior', async () => {
    const { y, m, d, dow } = colombiaHoy();
    const offset = (dow + 6) % 7;
    const esperadoDesde = ymdUtc(y, m, d - offset - 7);
    const esperadoHasta = ymdUtc(y, m, d - offset - 1);
    const client = clienteFalso([[RE_CTX, CTX], [RE_CAJA, { rows: [] }]]);
    const res = resMock();
    await controlador(client).askAura(reqMock({ body: { question: '¿Cuánto ingresó la semana pasada?' } }), res);
    expect(res.body.intent).toBe('caja_semana_pasada');
    expect(res.body.periodo.desde).toBe(esperadoDesde);
    expect(res.body.periodo.hasta).toBe(esperadoHasta);
  });

  test('"mes pasado" es el mes calendario anterior completo', async () => {
    const { y, m } = colombiaHoy();
    const client = clienteFalso([[RE_CTX, CTX], [RE_CAJA, { rows: [] }]]);
    const res = resMock();
    await controlador(client).askAura(reqMock({ body: { question: '¿Cuánto gasté el mes pasado?' } }), res);
    expect(res.body.intent).toBe('caja_mes_pasado');
    expect(res.body.periodo.desde).toBe(ymdUtc(y, m - 1, 1));
    expect(res.body.periodo.hasta).toBe(ymdUtc(y, m, 0));
  });

  test('"citas el 28 de diciembre" consulta esa fecha, no hoy', async () => {
    const { y, m, d } = colombiaHoy();
    const anio = 11 < m || (11 === m && 28 < d) ? y + 1 : y;
    const client = clienteFalso([[RE_CTX, CTX], [RE_BOOKINGS, { rows: [] }]]);
    const res = resMock();
    await controlador(client).askAura(reqMock({ body: { question: '¿Qué citas hay el 28 de diciembre?' } }), res);
    expect(res.body.intent).toBe('agenda_fecha');
    expect(res.body.periodo.desde).toBe(`${anio}-12-28`);
    expect(res.body.periodo.hasta).toBe(`${anio}-12-28`);
  });

  test('"cuántas citas hay para el 26/12/2026" es consulta de esa fecha (no acción)', async () => {
    const client = clienteFalso([[RE_CTX, CTX], [RE_BOOKINGS, { rows: [] }]]);
    const res = resMock();
    await controlador(client).askAura(reqMock({ body: { question: '¿Cuántas citas hay para el 26/12/2026?' } }), res);
    expect(res.body.intent).toBe('agenda_fecha');
    expect(res.body.periodo.desde).toBe('2026-12-26');
    expect(res.body.propuesta).toBeUndefined();
  });

  test('cita con fecha de puntos ("26.12.2026") lee la hora real', async () => {
    const f = colombiaMasDias(3);
    const dd = String(f.d).padStart(2, '0');
    const mm = String(f.m + 1).padStart(2, '0');
    const pregunta = `agenda una cita de Manicure tradicional con Sonia el ${dd}.${mm}.${f.y} a las 10:00`;
    const client = clienteFalso([
      [RE_CTX, CTX],
      [RE_WORKERS, { rows: WORKERS }],
      [RE_SERVICES, { rows: SVC_ROWS }],
      [RE_INSERT_ACTION, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(reqMock({ body: { question: pregunta } }), res);
    expect(res.body.intent).toBe('accion_agendar_cita');
    expect(res.body.propuesta.parametros).toMatchObject({
      fecha: f.iso,
      hora: '10:00',
      scheduled_at: `${f.iso}T15:00:00.000Z`,
    });
  });

  test('"a las 10" sin am/pm también se lee', async () => {
    const f = colombiaMasDias(3);
    const dd = String(f.d).padStart(2, '0');
    const mm = String(f.m + 1).padStart(2, '0');
    const pregunta = `cita para ${dd}/${mm} a las 10 manicure tradicional sonia herrera`;
    const client = clienteFalso([
      [RE_CTX, CTX],
      [RE_WORKERS, { rows: WORKERS }],
      [RE_SERVICES, { rows: SVC_ROWS }],
      [RE_INSERT_ACTION, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(reqMock({ body: { question: pregunta } }), res);
    expect(res.body.intent).toBe('accion_agendar_cita');
    expect(res.body.propuesta.parametros.hora).toBe('10:00');
  });
});
