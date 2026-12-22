// backend/src/tests/auraSalonF4.test.js
//
// F4 «Aura en el salón»: nuevas intenciones de lectura (inventario, clientes,
// plan) con sus reglas de rol/plan, y sugerencias base filtradas por rol.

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

function controlador(client, extra = {}) {
  return crearAuraSalonController({
    runAsSystem: async (fn) => fn(client),
    getLiquidaciones: async () => ({ success: true }),
    ...extra,
  });
}

const CTX = { rows: [{ id: SALON_ID, business_profile_id: 'bp-1', tenant_id: 'tenant-1', plan_saas: 'GROWTH' }] };
const RE_CTX = /FROM salones s LEFT JOIN business_profiles bp ON bp\.id = s\.business_profile_id WHERE s\.id = \$1/;

describe('Aura F4 — inventario, clientes, plan y sugerencias por rol', () => {
  test('inventario: cuenta productos con stock bajo y agotados, con detalle', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX],
      [/FROM inventario_salon WHERE salon_id = \$1 AND activo = true/, {
        rows: [
          { nombre: 'Shampoo', categoria: 'PRODUCTO', unidad: 'UNIDAD', stock_actual: '3', stock_minimo: '5', stock_bajo: true },
          { nombre: 'Gel', categoria: 'PRODUCTO', unidad: 'UNIDAD', stock_actual: '0', stock_minimo: '2', stock_bajo: true },
          { nombre: 'Acondicionador', categoria: 'PRODUCTO', unidad: 'UNIDAD', stock_actual: '10', stock_minimo: '4', stock_bajo: false },
        ],
      }],
    ]);
    const res = resMock();
    await controlador(client).askAura(reqMock({ body: { question: '¿Hay stock bajo?' } }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.intent).toBe('inventario');
    expect(res.body.texto).toBe('Hay 2 de 3 productos con stock bajo o agotado (1 agotado).');
    expect(res.body.detalle).toEqual(['Shampoo: 3 unidad (mínimo 5)', 'Gel: 0 unidad (mínimo 2)']);
    expect(res.body.datos).toMatchObject({ total: 3, bajos: 2, agotados: 1 });
    expect(res.body.acciones).toEqual([{ id: 'abrir_inventario', label: 'Ver Inventario' }]);
    expect(res.body.fuente).toBe('Inventario del salón');
    expect(res.body.periodo).toBeNull();
  });

  test('inventario al día: lo dice sin inventar alertas', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX],
      [/FROM inventario_salon WHERE salon_id = \$1 AND activo = true/, {
        rows: [{ nombre: 'Shampoo', unidad: 'UNIDAD', stock_actual: '9', stock_minimo: '3', stock_bajo: false }],
      }],
    ]);
    const res = resMock();
    await controlador(client).askAura(reqMock({ body: { question: '¿cómo está el inventario?' } }), res);
    expect(res.body.texto).toBe('El inventario está al día: 1 producto activo y ninguno con stock bajo.');
    expect(res.body.detalle).toEqual([]);
  });

  test('inventario: empleado no ve el inventario y plan Freemium lo informa', async () => {
    const c1 = clienteFalso([[RE_CTX, CTX]]);
    const r1 = resMock();
    await controlador(c1).askAura(
      reqMock({ salonMembership: { sub_rol: 'EMPLEADO' }, body: { question: '¿Qué productos tengo?' } }),
      r1
    );
    expect(r1.body.intent).toBe('inventario_restringida');
    expect(c1.llamadas.find((c) => c.sql.includes('FROM inventario_salon'))).toBeFalsy();

    const c2 = clienteFalso([[RE_CTX, { rows: [{ id: SALON_ID, business_profile_id: 'bp-1', tenant_id: 'tenant-1', plan_saas: 'FREEMIUM' }] }]]);
    const r2 = resMock();
    await controlador(c2).askAura(reqMock({ body: { question: '¿Hay stock bajo?' } }), r2);
    expect(r2.body.intent).toBe('inventario_plan');
    expect(r2.body.texto).toContain('no incluye inventario');
    expect(r2.body.acciones).toEqual([{ id: 'abrir_facturacion', label: 'Facturación del plan' }]);
  });

  test('clientes: recurrentes, activos e inactivos desde las citas de 6 meses', async () => {
    const dia = 86400000;
    const iso = (dias) => new Date(Date.now() - dias * dia).toISOString();
    const client = clienteFalso([
      [RE_CTX, CTX],
      [/FROM bookings b JOIN usuarios uc ON uc\.id = b\.client_id/, {
        rows: [
          { nombre: 'Ana', citas: 5, ultima: iso(10) },
          { nombre: 'Luis', citas: 1, ultima: iso(100) },
          { nombre: 'Marta', citas: 2, ultima: iso(70) },
        ],
      }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: '¿Quiénes son mis clientes más frecuentes?' } }),
      res
    );

    expect(res.body.intent).toBe('clientes');
    expect(res.body.datos).toMatchObject({ total: 3, recurrentes: 2, activos: 1, inactivos: 2 });
    expect(res.body.texto).toContain('atendiste 3 clientes');
    expect(res.body.texto).toContain('2 recurrentes');
    expect(res.body.texto).toContain('1 activo en los últimos 60 días');
    expect(res.body.texto).toContain('2 sin volver hace más de 60 días');
    expect(res.body.detalle[0]).toContain('Ana: 5 citas');
    expect(res.body.periodo).toBeNull();
    expect(res.body.acciones).toEqual([{ id: 'abrir_agenda', label: 'Abrir Agenda' }]);
  });

  test('clientes: un empleado no ve los clientes del salón', async () => {
    const client = clienteFalso([[RE_CTX, CTX]]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ salonMembership: { sub_rol: 'EMPLEADO' }, body: { question: '¿cuántos clientes tengo?' } }),
      res
    );
    expect(res.body.intent).toBe('clientes_restringida');
  });

  test('plan: nombre, límites y uso real del salón (dueño/admin)', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX],
      [/FROM memberships WHERE business_profile_id = \$1 AND status = 'ACTIVE'/, { rows: [{ n: 3 }] }],
      [/FROM salones WHERE business_profile_id = \$1/, { rows: [{ n: 1 }] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(reqMock({ body: { question: '¿Cuál es mi plan?' } }), res);

    expect(res.body.intent).toBe('plan');
    expect(res.body.texto).toContain('Tu plan es Crecimiento');
    expect(res.body.texto).toContain('Tienes 3 miembros activos de 10');
    expect(res.body.texto).toContain('1 sede de 1');
    expect(res.body.detalle).toContain('Plan: Crecimiento (GROWTH)');
    expect(res.body.detalle).toContain('Miembros activos: 3 de 10');
    expect(res.body.detalle).toContain('Precio: $169.000/mes (propuesto)');
    expect(res.body.datos).toMatchObject({ plan: 'GROWTH', nombre: 'Crecimiento', uso: { miembros: 3, sedes: 1 } });
    expect(res.body.acciones).toEqual([{ id: 'abrir_facturacion', label: 'Facturación del plan' }]);
    expect(res.body.periodo).toBeNull();
  });

  test('plan: recepción no consulta el plan', async () => {
    const client = clienteFalso([[RE_CTX, CTX]]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ salonMembership: { sub_rol: 'RECEPCIONISTA' }, body: { question: '¿cuál es mi plan?' } }),
      res
    );
    expect(res.body.intent).toBe('plan_restringida');
  });

  test('sugerencias por rol: el empleado sólo ve agenda; recepción no ve plan', async () => {
    const c1 = clienteFalso([[RE_CTX, CTX]]);
    const r1 = resMock();
    await controlador(c1).askAura(
      reqMock({ salonMembership: { sub_rol: 'EMPLEADO' }, body: { question: '¿qué peinado me queda mejor?' } }),
      r1
    );
    expect(r1.body.sugerencias).toEqual(['¿Qué citas hay hoy?', '¿Qué citas hay mañana?']);

    const c2 = clienteFalso([[RE_CTX, CTX]]);
    const r2 = resMock();
    await controlador(c2).askAura(
      reqMock({ salonMembership: { sub_rol: 'RECEPCIONISTA' }, body: { question: '¿qué peinado me queda mejor?' } }),
      r2
    );
    expect(r2.body.sugerencias).toContain('¿Hay stock bajo?');
    expect(r2.body.sugerencias).not.toContain('¿Cuál es mi plan?');
  });

  test('FAQ sin historial: sugerencias base filtradas por rol', async () => {
    const client = clienteFalso([
      [/FROM salon_aura_queries WHERE salon_id = \$1/, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).getFaq(
      reqMock({ salonMembership: { sub_rol: 'EMPLEADO' } }),
      res
    );
    expect(res.body.frecuentes.map((f) => f.pregunta)).toEqual(['¿Qué citas hay hoy?', '¿Qué citas hay mañana?']);
  });
});
