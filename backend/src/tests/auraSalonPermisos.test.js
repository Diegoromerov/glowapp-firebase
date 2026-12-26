// backend/src/tests/auraSalonPermisos.test.js
//
// Fase 2 — permisos AL PROPONER: un rol o un plan que no puede ejecutar la
// acción no debe recibir una tarjeta de confirmación que luego falla.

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
const RE_INSERT_ACTION = /INSERT INTO salon_aura_actions/;
const RE_WORKERS = /FROM memberships m LEFT JOIN usuarios u ON u\.id = m\.user_id WHERE m\.business_profile_id = \$1 AND m\.status = 'ACTIVE'/;
const RE_SERVICES = /FROM services WHERE is_active = true/;

const CTX_GROWTH = { rows: [{ id: SALON_ID, business_profile_id: 'bp-1', tenant_id: 'tenant-1', plan_saas: 'GROWTH' }] };
const CTX_FREEMIUM = { rows: [{ id: SALON_ID, business_profile_id: 'bp-1', tenant_id: 'tenant-1', plan_saas: 'FREEMIUM' }] };

function controlador(client) {
  return crearAuraSalonController({
    runAsSystem: async (fn) => fn(client),
    consumirAura: async () => ({ allowed: true, limit: null, current: 0, remaining: null }),
    getLiquidaciones: async () => ({ success: true }),
    ragService: { searchBeautyKnowledge: async () => [], formatKnowledgeContext: () => '' },
  });
}

describe('Aura barra — validación de rol y plan al proponer', () => {
  test('empleado pide un gasto de caja → restringido sin crear propuesta', async () => {
    const client = clienteFalso([[RE_CTX, CTX_GROWTH]]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ salonMembership: { sub_rol: 'EMPLEADO' }, body: { question: 'registra un gasto de 20.000 en efectivo por insumos' } }),
      res
    );
    expect(res.body.intent).toBe('accion_incompleta');
    expect(res.body.texto).toContain('Tu rol no puede registrar movimientos de caja.');
    expect(res.body.propuesta).toBeUndefined();
    expect(client.llamadas.find((c) => RE_INSERT_ACTION.test(c.sql))).toBeFalsy();
  });

  test('plan FREEMIUM: recepción puede proponer un ingreso pero no un gasto', async () => {
    const ingreso = clienteFalso([
      [RE_CTX, CTX_FREEMIUM],
      [RE_INSERT_ACTION, { rows: [] }],
    ]);
    const r1 = resMock();
    await controlador(ingreso).askAura(
      reqMock({ salonMembership: { sub_rol: 'RECEPCIONISTA' }, body: { question: 'registra un ingreso de venta de producto de 50.000 en efectivo' } }),
      r1
    );
    expect(r1.body.intent).toBe('accion_caja_movimiento');

    const gasto = clienteFalso([[RE_CTX, CTX_FREEMIUM]]);
    const r2 = resMock();
    await controlador(gasto).askAura(
      reqMock({ salonMembership: { sub_rol: 'RECEPCIONISTA' }, body: { question: 'registra un gasto de 20.000 en efectivo por insumos' } }),
      r2
    );
    expect(r2.body.intent).toBe('accion_incompleta');
    expect(r2.body.texto).toContain('Tu plan no permite registrar gastos en caja.');
    expect(gasto.llamadas.find((c) => RE_INSERT_ACTION.test(c.sql))).toBeFalsy();
  });

  test('empleado no puede proponer cita ni servicio sin cita', async () => {
    const client = clienteFalso([[RE_CTX, CTX_GROWTH]]);
    const r1 = resMock();
    await controlador(client).askAura(
      reqMock({ salonMembership: { sub_rol: 'EMPLEADO' }, body: { question: 'agenda una cita de Manicure tradicional con Sonia mañana a las 10:00' } }),
      r1
    );
    expect(r1.body.intent).toBe('accion_incompleta');
    expect(r1.body.texto).toContain('Tu rol no puede agendar citas.');

    const r2 = resMock();
    await controlador(client).askAura(
      reqMock({ salonMembership: { sub_rol: 'EMPLEADO' }, body: { question: 'servicio sin cita con Sonia de corte en efectivo' } }),
      r2
    );
    expect(r2.body.intent).toBe('accion_incompleta');
    expect(r2.body.texto).toContain('Tu rol no puede registrar servicios sin cita.');
  });

  test('adelanto con RECEPCIONISTA → restringido (solo dueño/admin)', async () => {
    const client = clienteFalso([[RE_CTX, CTX_GROWTH]]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ salonMembership: { sub_rol: 'RECEPCIONISTA' }, body: { question: 'registra un adelanto de 50.000 a Sonia Herrera' } }),
      res
    );
    expect(res.body.intent).toBe('accion_incompleta');
    expect(res.body.texto).toContain('Solo el dueño o un administrador registra adelantos.');
    expect(client.llamadas.find((c) => RE_WORKERS.test(c.sql))).toBeFalsy();
    expect(client.llamadas.find((c) => RE_SERVICES.test(c.sql))).toBeFalsy();
  });

  test('dueño con plan GROWTH sigue pudiendo proponer las cuatro acciones', async () => {
    const actors = [
      { question: 'registra un gasto de 20.000 en efectivo por insumos', intent: 'accion_caja_movimiento' },
      { question: 'registra un adelanto de 50.000 a Sonia Herrera', intent: 'accion_adelanto' },
      { question: 'servicio sin cita con Sonia Herrera de Corte en efectivo', intent: 'accion_walk_in' },
    ];
    for (const a of actors) {
      const client = clienteFalso([
        [RE_CTX, CTX_GROWTH],
        [RE_WORKERS, { rows: [{ user_id: 64, nombre: 'Sonia Herrera' }] }],
        [RE_SERVICES, { rows: [{ id: 'svc-1', name: 'Corte', price: '50000' }] }],
        [RE_INSERT_ACTION, { rows: [] }],
      ]);
      const res = resMock();
      await controlador(client).askAura(reqMock({ body: { question: a.question } }), res);
      expect(res.body.intent).toBe(a.intent);
    }
  });
});
