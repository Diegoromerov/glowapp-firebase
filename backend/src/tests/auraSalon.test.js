// backend/src/tests/auraSalon.test.js
//
// F1 «Aura en el salón»: POST /api/salon/:salonId/aura/ask y GET .../aura/faq.
// Se prueba el controlador con un cliente falso: lo que importa son las reglas
// (detección de intención por reglas, cifras desde la BD, respeto del rol y
// registro de la pregunta para «Preguntas frecuentes de tu salón»).

'use strict';

const { crearAuraSalonController, SUGERENCIAS } = require('../controllers/auraSalonController');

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
    // En tests la cuota se simula permitida; la cuota real tiene su propia suite.
    consumirAura: async () => ({ allowed: true, limit: null, current: 0, remaining: null }),
    ragService: {
      searchBeautyKnowledge: async () => [],
      formatKnowledgeContext: () => '',
    },
    ...extra,
  });
}

const CTX = { rows: [{ id: SALON_ID, business_profile_id: 'bp-1', tenant_id: 'tenant-1' }] };

describe('POST /api/salon/:salonId/aura/ask — F1', () => {
  test('caja de hoy: cifras reales, texto ejecutivo y registro de la consulta', async () => {
    const client = clienteFalso([
      [/FROM salones s LEFT JOIN business_profiles bp ON bp\.id = s\.business_profile_id WHERE s\.id = \$1/, CTX],
      [/FROM caja_movimientos WHERE salon_id = \$1 AND fecha_movimiento >= \$2 AND fecha_movimiento <= \$3 GROUP BY tipo/,
        { rows: [
          { tipo: 'INGRESO', total: '420000.00', n: 3 },
          { tipo: 'GASTO', total: '50000.00', n: 1 },
        ] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: '¿Cuánto ingresó hoy?' } }),
      res
    );

    expect(res.statusCode).toBe(200);
    expect(res.body.intent).toBe('caja_hoy');
    expect(res.body.texto).toContain('$420.000');
    expect(res.body.texto).toContain('$50.000');
    expect(res.body.texto).toContain('$370.000');
    expect(res.body.fuente).toBe('Caja del salón');
    expect(res.body.datos).toMatchObject({ ingresos: 420000, egresos: 50000, neto: 370000, movimientos: 4 });
    expect(res.body.acciones).toEqual([{ id: 'abrir_caja', label: 'Ver en Caja' }]);

    const insert = client.llamadas.find((c) => c.sql.startsWith('INSERT INTO salon_aura_queries'));
    expect(insert).toBeTruthy();
    // params: [tenant, salon, user, pregunta, intencion, canal]
    expect(insert.params[1]).toBe(SALON_ID);
    expect(insert.params[3]).toBe('¿Cuánto ingresó hoy?');
    expect(insert.params[4]).toBe('caja_hoy');
    expect(insert.params[5]).toBe('texto');
  });

  test('caja sin movimientos lo dice sin inventar cifras', async () => {
    const client = clienteFalso([
      [/FROM salones s LEFT JOIN business_profiles bp ON bp\.id = s\.business_profile_id WHERE s\.id = \$1/, CTX],
      [/FROM caja_movimientos/, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: '¿cuánto dinero entró hoy en caja?' } }),
      res
    );

    expect(res.statusCode).toBe(200);
    expect(res.body.intent).toBe('caja_hoy');
    expect(res.body.texto).toBe('No hay movimientos en la caja de hoy.');
    expect(res.body.detalle).toEqual([]);
  });

  test('agenda de mañana: total y detalle con hora Colombia, servicio, profesional y cliente', async () => {
    const client = clienteFalso([
      [/FROM salones s LEFT JOIN business_profiles bp ON bp\.id = s\.business_profile_id WHERE s\.id = \$1/, CTX],
      [/FROM bookings b LEFT JOIN services s ON s\.id = b\.service_id/,
        { rows: [
          { scheduled_at: '2026-12-23T20:00:00.000Z', estado: 'CONFIRMADA', servicio: 'Corte', cliente: 'Ana', profesional: 'Sonia Herrera', provider_id: 64 },
          { scheduled_at: '2026-12-23T21:30:00.000Z', estado: 'CONFIRMADA', servicio: 'Manicure', cliente: 'Luis', profesional: 'Adrian Romero', provider_id: 65 },
        ] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: '¿Qué citas hay mañana?' } }),
      res
    );

    expect(res.statusCode).toBe(200);
    expect(res.body.intent).toBe('agenda_manana');
    expect(res.body.texto).toBe('Mañana hay 2 citas programadas.');
    expect(res.body.datos.total).toBe(2);
    expect(res.body.detalle[0]).toContain('15:00');
    expect(res.body.detalle[0]).toContain('Corte');
    expect(res.body.detalle[0]).toContain('Sonia Herrera');
    expect(res.body.detalle[0]).toContain('Ana');
    expect(res.body.acciones).toEqual([{ id: 'abrir_agenda', label: 'Abrir Agenda' }]);
  });

  test('liquidaciones: delega en el cálculo existente y resume neto, pendiente y pagado', async () => {
    const client = clienteFalso([
      [/FROM salones s LEFT JOIN business_profiles bp ON bp\.id = s\.business_profile_id WHERE s\.id = \$1/, CTX],
    ]);
    const fakeLiq = async (_req, resLiq) => {
      resLiq.status(200).json({
        success: true,
        periodo: { tipo: 'QUINCENA', desde: '2026-12-16', hasta: '2026-12-31' },
        workers: [
          { user_id: 64, nombre: 'Sonia Herrera', sub_rol: 'EMPLEADO', comision_porcentaje: 60, servicios: 2, bruto: 560000, comision: 336000, adelantos_pendientes: 200000, adelantos_aplicables: 200000, neto: 136000, ya_liquidado: false },
          { user_id: 65, nombre: 'Adrian Romero', sub_rol: 'PRESTADOR_INDEPENDIENTE', comision_porcentaje: 40, servicios: 1, bruto: 150000, comision: 60000, adelantos_pendientes: 0, adelantos_aplicables: 0, neto: 60000, ya_liquidado: true },
        ],
        totales: { bruto: 710000, comision: 396000, adelantos: 200000, neto: 196000 },
      });
    };
    const res = resMock();
    await controlador(client, { getLiquidaciones: fakeLiq }).askAura(
      reqMock({ body: { question: '¿cuánto debo liquidar este periodo?' } }),
      res
    );

    expect(res.statusCode).toBe(200);
    expect(res.body.intent).toBe('liquidaciones');
    expect(res.body.texto).toContain('QUINCENA');
    expect(res.body.texto).toContain('$196.000'); // neto total
    expect(res.body.texto).toContain('$136.000'); // pendiente
    expect(res.body.texto).toContain('$60.000'); // ya pagado
    expect(res.body.detalle.some((l) => l.includes('Sonia Herrera') && l.includes('pendiente'))).toBe(true);
    expect(res.body.detalle.some((l) => l.includes('Adrian Romero') && l.includes('liquidado'))).toBe(true);
    expect(res.body.acciones).toEqual([{ id: 'abrir_liquidaciones', label: 'Ver Liquidaciones' }]);
  });

  test('un empleado no ve la caja completa ni las liquidaciones', async () => {
    let liqLlamado = false;
    const client = clienteFalso([
      [/FROM salones s LEFT JOIN business_profiles bp ON bp\.id = s\.business_profile_id WHERE s\.id = \$1/, CTX],
      [/FROM caja_movimientos/, { rows: [{ tipo: 'INGRESO', total: '420000.00', n: 3 }] }],
    ]);
    const ctrl = controlador(client, {
      getLiquidaciones: async () => { liqLlamado = true; return { status: 200, body: { success: true } }; },
    });

    const r1 = resMock();
    await ctrl.askAura(
      reqMock({ salonMembership: { sub_rol: 'EMPLEADO' }, body: { question: '¿cuánto ingresó hoy?' } }),
      r1
    );
    expect(r1.statusCode).toBe(200);
    expect(r1.body.intent).toBe('caja_restringida');
    expect(r1.body.datos).toBeNull();
    expect(r1.body.texto).toContain('no puede ver la caja completa');

    const r2 = resMock();
    await ctrl.askAura(
      reqMock({ salonMembership: { sub_rol: 'EMPLEADO' }, body: { question: '¿cuánto debo liquidar?' } }),
      r2
    );
    expect(r2.body.intent).toBe('liquidaciones_restringida');
    expect(liqLlamado).toBe(false);
  });

  test('un empleado sólo ve sus propias citas en la agenda', async () => {
    const client = clienteFalso([
      [/FROM salones s LEFT JOIN business_profiles bp ON bp\.id = s\.business_profile_id WHERE s\.id = \$1/, CTX],
      [/FROM bookings b LEFT JOIN services s ON s\.id = b\.service_id/, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ salonMembership: { sub_rol: 'EMPLEADO' }, body: { question: '¿qué citas hay hoy?' } }),
      res
    );

    const q = client.llamadas.find((c) => c.sql.includes('FROM bookings b'));
    expect(q).toBeTruthy();
    expect(q.sql).toContain('AND b.provider_id = $4');
    expect(q.params[3]).toBe(OWNER_ID);
  });

  test('pregunta desconocida: pide reformular con sugerencias y no rompe', async () => {
    const client = clienteFalso([
      [/FROM salones s LEFT JOIN business_profiles bp ON bp\.id = s\.business_profile_id WHERE s\.id = \$1/, CTX],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: '¿qué peinado me queda mejor?' } }),
      res
    );

    expect(res.statusCode).toBe(200);
    expect(res.body.intent).toBe('desconocido');
    expect(res.body.sugerencias).toEqual(SUGERENCIAS);
  });

  test('valida pregunta vacía y salon_id', async () => {
    const client = clienteFalso([]);
    const r1 = resMock();
    await controlador(client).askAura(reqMock({ body: {} }), r1);
    expect(r1.statusCode).toBe(400);

    const r2 = resMock();
    await controlador(client).askAura(reqMock({ salonId: null, params: {} }), r2);
    expect(r2.statusCode).toBe(400);
  });

  test('si el registro de la consulta falla, la respuesta a Aura sigue funcionando', async () => {
    const client = clienteFalso([
      [/FROM salones s LEFT JOIN business_profiles bp ON bp\.id = s\.business_profile_id WHERE s\.id = \$1/, CTX],
      [/FROM caja_movimientos/, { rows: [{ tipo: 'INGRESO', total: '100000.00', n: 1 }] }],
      [/INSERT INTO salon_aura_queries/, () => { throw new Error('tabla ausente'); }],
    ]);
    const res = resMock();
    await controlador(client).askAura(reqMock({ body: { question: '¿cuánto ingresó hoy?' } }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.intent).toBe('caja_hoy');
  });
});

describe('GET /api/salon/:salonId/aura/faq — F1', () => {
  test('devuelve las preguntas más frecuentes del salón', async () => {
    const client = clienteFalso([
      [/FROM salon_aura_queries WHERE salon_id = \$1/, { rows: [
        { intencion: 'caja_hoy', pregunta: '¿Cuánto ingresó hoy?', veces: 5 },
        { intencion: 'agenda_manana', pregunta: '¿Qué citas hay mañana?', veces: 2 },
      ] }],
    ]);
    const res = resMock();
    await controlador(client).getFaq(reqMock(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.frecuentes).toHaveLength(2);
    expect(res.body.frecuentes[0]).toMatchObject({ pregunta: '¿Cuánto ingresó hoy?', veces: 5 });
  });

  test('sin historial devuelve las sugerencias base', async () => {
    const client = clienteFalso([
      [/FROM salon_aura_queries WHERE salon_id = \$1/, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).getFaq(reqMock(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.frecuentes.map((f) => f.pregunta)).toEqual(SUGERENCIAS);
  });

  test('curaduría: oculta una frecuente, fija otra y usa el texto renombrado', async () => {
    const client = clienteFalso([
      [/FROM salon_aura_queries WHERE salon_id = \$1/, { rows: [
        { intencion: 'caja_hoy', pregunta: '¿Cuánto ingresó hoy?', veces: 5 },
        { intencion: 'agenda_manana', pregunta: '¿Qué citas hay mañana?', veces: 2 },
      ] }],
      [/FROM salon_aura_faq WHERE salon_id = \$1/, { rows: [
        { intencion: 'caja_hoy', pregunta: '¿Cuánto vendimos hoy?', fijada: true, oculta: false },
        { intencion: 'agenda_manana', pregunta: '¿Qué citas hay mañana?', fijada: false, oculta: true },
      ] }],
    ]);
    const res = resMock();
    await controlador(client).getFaq(reqMock(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.frecuentes).toHaveLength(2);
    expect(res.body.frecuentes[0]).toMatchObject({
      intencion: 'caja_hoy',
      pregunta: '¿Cuánto vendimos hoy?',
      fijada: true,
      oculta: false,
      veces: 5,
    });
    // El dueño ve también la oculta (al final) para poder mostrarla de nuevo.
    expect(res.body.frecuentes[1]).toMatchObject({
      intencion: 'agenda_manana',
      oculta: true,
    });
    expect(res.body.puede_curar).toBe(true);
  });

  test('un empleado no ve las frecuentes ocultas ni puede curar', async () => {
    const client = clienteFalso([
      [/FROM salon_aura_queries WHERE salon_id = \$1/, { rows: [
        { intencion: 'caja_hoy', pregunta: '¿Cuánto ingresó hoy?', veces: 5 },
        { intencion: 'agenda_manana', pregunta: '¿Qué citas hay mañana?', veces: 2 },
      ] }],
      [/FROM salon_aura_faq WHERE salon_id = \$1/, { rows: [
        { intencion: 'agenda_manana', pregunta: '¿Qué citas hay mañana?', fijada: false, oculta: true },
      ] }],
    ]);
    const res = resMock();
    await controlador(client).getFaq(
      reqMock({ salonMembership: { sub_rol: 'EMPLEADO' } }),
      res
    );
    expect(res.body.puede_curar).toBe(false);
    expect(res.body.frecuentes).toHaveLength(1);
    expect(res.body.frecuentes[0].intencion).toBe('caja_hoy');
    expect(res.body.frecuentes[0].oculta).toBe(false);
  });

  test('un empleado no puede curar las frecuentes', async () => {
    const client = clienteFalso([
      [/FROM salon_aura_queries WHERE salon_id = \$1/, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).getFaq(
      reqMock({ salonMembership: { sub_rol: 'EMPLEADO' } }),
      res
    );
    expect(res.body.puede_curar).toBe(false);
  });
});

describe('PUT /api/salon/:salonId/aura/faq — F2 (curaduría)', () => {
  test('guarda fijada/oculta y el texto de la pregunta', async () => {
    const client = clienteFalso([
      [/FROM salones s LEFT JOIN business_profiles bp ON bp\.id = s\.business_profile_id WHERE s\.id = \$1/, CTX],
      [/INSERT INTO salon_aura_faq/, (params) => ({ rows: [{
        intencion: params[2], pregunta: params[3], fijada: params[4], oculta: params[5],
      }] })],
    ]);
    const res = resMock();
    await controlador(client).putFaq(
      reqMock({ body: { intencion: 'caja_hoy', pregunta: '¿Cuánto vendimos hoy?', fijada: true } }),
      res
    );

    expect(res.statusCode).toBe(200);
    expect(res.body.frecuente).toMatchObject({
      intencion: 'caja_hoy',
      pregunta: '¿Cuánto vendimos hoy?',
      fijada: true,
      oculta: false,
    });
    const q = client.llamadas.find((c) => c.sql.startsWith('INSERT INTO salon_aura_faq'));
    expect(q.params[0]).toBe('tenant-1');
    expect(q.params[1]).toBe(SALON_ID);
  });

  test('valida intención y pregunta', async () => {
    const client = clienteFalso([]);
    const r1 = resMock();
    await controlador(client).putFaq(reqMock({ body: { intencion: 'x', pregunta: 'Hola' } }), r1);
    expect(r1.statusCode).toBe(400);

    const r2 = resMock();
    await controlador(client).putFaq(reqMock({ body: { intencion: 'caja_hoy', pregunta: '   ' } }), r2);
    expect(r2.statusCode).toBe(400);
  });
});

// ── F3: acciones de escritura con tarjeta de confirmación ───────────────────

const CTX_F3 = { rows: [{ id: SALON_ID, business_profile_id: 'bp-1', tenant_id: 'tenant-1', plan_saas: 'GROWTH' }] };
const RE_CTX = /FROM salones s LEFT JOIN business_profiles bp ON bp\.id = s\.business_profile_id WHERE s\.id = \$1/;
const RE_INSERT_ACTION = /INSERT INTO salon_aura_actions/;
const RE_WORKERS = /FROM memberships m LEFT JOIN usuarios u ON u\.id = m\.user_id WHERE m\.business_profile_id = \$1 AND m\.status = 'ACTIVE'/;
const RE_SERVICES = /FROM services WHERE is_active = true AND \(salon_id = \$1 OR \(salon_id IS NULL AND business_profile_id = \$2\)\)/;

describe('Aura F3 — propuestas de acciones (ask)', () => {
  test('caja: "registra un ingreso de 50 mil por producto en efectivo" arma la propuesta auditada', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX_F3],
      [RE_INSERT_ACTION, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: 'registra un ingreso de 50 mil por producto en efectivo' } }),
      res
    );

    expect(res.statusCode).toBe(200);
    expect(res.body.intent).toBe('accion_caja_movimiento');
    expect(res.body.propuesta).toMatchObject({
      accion: 'caja_movimiento',
      estado: 'PROPUESTA',
      titulo: 'Registrar ingreso en Caja',
    });
    expect(res.body.propuesta.token).toBeTruthy();
    expect(res.body.propuesta.parametros).toMatchObject({
      tipo: 'INGRESO',
      concepto: 'PRODUCTO',
      monto: 50000,
      metodo_pago: 'EFECTIVO',
    });
    expect(res.body.propuesta.resumen).toContain('Monto: $50.000');
    expect(res.body.texto).toContain('$50.000');

    const ins = client.llamadas.find((c) => c.sql.startsWith('INSERT INTO salon_aura_actions'));
    expect(ins).toBeTruthy();
    // params: [token, tenant, salon, user, accion, parametros, resumen]
    expect(ins.params[1]).toBe('tenant-1');
    expect(ins.params[2]).toBe(SALON_ID);
    expect(ins.params[3]).toBe(OWNER_ID);
    expect(ins.params[4]).toBe('caja_movimiento');
    expect(JSON.parse(ins.params[5]).monto).toBe(50000);
    // Las acciones no se registran como "pregunta frecuente".
    expect(client.llamadas.find((c) => c.sql.startsWith('INSERT INTO salon_aura_queries'))).toBeFalsy();
  });

  test('caja: si falta el tipo responde pidiendo el dato, sin crear propuesta', async () => {
    const client = clienteFalso([[RE_CTX, CTX_F3]]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: 'registra un movimiento de 50 mil en caja' } }),
      res
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.intent).toBe('accion_incompleta');
    expect(res.body.texto).toContain('ingreso o un gasto');
    expect(res.body.propuesta).toBeUndefined();
    expect(client.llamadas.find((c) => c.sql.startsWith('INSERT INTO salon_aura_actions'))).toBeFalsy();
  });

  test('adelanto: identifica al trabajador por nombre y arma la propuesta', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX_F3],
      [RE_WORKERS, { rows: [{ user_id: 64, nombre: 'Sonia Herrera' }, { user_id: 65, nombre: 'Adrian Romero' }] }],
      [RE_INSERT_ACTION, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: 'dale un adelanto de 100 mil a Sonia en efectivo' } }),
      res
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.intent).toBe('accion_adelanto');
    expect(res.body.propuesta.parametros).toMatchObject({
      worker_id: 64,
      worker_nombre: 'Sonia Herrera',
      monto: 100000,
      metodo_pago: 'EFECTIVO',
    });
    expect(res.body.propuesta.resumen).toContain('Trabajador: Sonia Herrera');
  });

  test('adelanto: sin trabajador reconocible pide el nombre', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX_F3],
      [RE_WORKERS, { rows: [{ user_id: 64, nombre: 'Sonia Herrera' }] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: 'dale un adelanto de 100 mil a Pedro' } }),
      res
    );
    expect(res.body.intent).toBe('accion_incompleta');
    expect(res.body.texto).toContain('¿A qué trabajador');
  });

  test('servicio sin cita: servicio + profesional + método → propuesta con precio del catálogo', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX_F3],
      [RE_WORKERS, { rows: [{ user_id: 64, nombre: 'Sonia Herrera' }] }],
      [RE_SERVICES, { rows: [{ id: 'svc-uuid-1', name: 'Corte', price: '50000' }, { id: 'svc-uuid-2', name: 'Manicure', price: 30000 }] }],
      [RE_INSERT_ACTION, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: 'registra un servicio sin cita de corte con Sonia en efectivo' } }),
      res
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.intent).toBe('accion_walk_in');
    expect(res.body.propuesta.accion).toBe('walk_in');
    expect(res.body.propuesta.parametros).toMatchObject({
      provider_id: 64,
      service_ids: ['svc-uuid-1'],
      service_nombre: 'Corte',
      precio: 50000,
      metodo_pago: 'EFECTIVO',
    });
  });

  test('servicio sin cita: si falta el servicio pide el nombre del catálogo', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX_F3],
      [RE_WORKERS, { rows: [{ user_id: 64, nombre: 'Sonia Herrera' }] }],
      [RE_SERVICES, { rows: [{ id: 'svc-uuid-1', name: 'Corte', price: '50000' }] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: 'servicio sin cita con Sonia' } }),
      res
    );
    expect(res.body.intent).toBe('accion_incompleta');
    expect(res.body.texto).toContain('¿Qué servicio es?');
  });

  test('las consultas de lectura siguen siendo lectura (no se confunden con acciones)', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX_F3],
      [/FROM caja_movimientos/, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: '¿Cuánto ingresó hoy en caja?' } }),
      res
    );
    expect(res.body.intent).toBe('caja_hoy');
    expect(res.body.propuesta).toBeUndefined();
  });

  // ── Agendar cita desde la barra (acción agendar_cita) ───────────────────
  function fechaColombiaRelativa(dias) {
    const co = new Date(Date.now() - 5 * 3600 * 1000);
    return new Date(Date.UTC(co.getUTCFullYear(), co.getUTCMonth(), co.getUTCDate() + dias)).toISOString().slice(0, 10);
  }
  const SVC_ROWS = [
    { id: '3743689b-cd85-461e-9caa-9f9a1d56b0dd', name: 'Manicure tradicional', price: '36000.00', duration_minutes: 35 },
    { id: 'ea60b2ce-0eef-45fc-96aa-365fe1bfc8ca', name: 'Soft Gel (sistema press-on en gel)', price: '80000.00', duration_minutes: 120 },
  ];
  const WORKER_ROWS = [{ user_id: 64, nombre: 'Sonia Herrera' }, { user_id: 152, nombre: 'Adrian Romero' }];

  test('agendar cita: frase natural → propuesta con fecha y hora Colombia convertidas a UTC', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX_F3],
      [RE_WORKERS, { rows: WORKER_ROWS }],
      [RE_SERVICES, { rows: SVC_ROWS }],
      [RE_INSERT_ACTION, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: 'Agenda una cita de Manicure tradicional con Sonia mañana a las 10:00 a nombre de Laura' } }),
      res
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.intent).toBe('accion_agendar_cita');
    expect(res.body.propuesta).toMatchObject({ accion: 'agendar_cita', titulo: 'Agendar cita', estado: 'PROPUESTA' });
    const fecha = fechaColombiaRelativa(1);
    expect(res.body.propuesta.parametros).toMatchObject({
      provider_id: 64,
      professional_nombre: 'Sonia Herrera',
      service_ids: ['3743689b-cd85-461e-9caa-9f9a1d56b0dd'],
      service_nombre: 'Manicure tradicional',
      precio: 36000,
      fecha,
      hora: '10:00',
      scheduled_at: `${fecha}T15:00:00.000Z`,
      client_name: 'Laura',
    });
    expect(res.body.propuesta.resumen.join(' ')).toContain(`${fecha} 10:00`);
    expect(res.body.propuesta.resumen).toContain('Cliente: Laura');
    const ins = client.llamadas.find((c) => c.sql.startsWith('INSERT INTO salon_aura_actions'));
    expect(ins).toBeTruthy();
    expect(ins.params[4]).toBe('agendar_cita');
  });

  test('agendar cita: "pasado mañana a las 3 de la tarde" → 15:00 hora Colombia', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX_F3],
      [RE_WORKERS, { rows: WORKER_ROWS }],
      [RE_SERVICES, { rows: SVC_ROWS }],
      [RE_INSERT_ACTION, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: 'agenda una cita de Soft Gel con Sonia pasado mañana a las 3 de la tarde' } }),
      res
    );
    expect(res.body.intent).toBe('accion_agendar_cita');
    const fecha = fechaColombiaRelativa(2);
    expect(res.body.propuesta.parametros).toMatchObject({
      fecha,
      hora: '15:00',
      scheduled_at: `${fecha}T20:00:00.000Z`,
    });
  });

  test('agendar cita: si falta la fecha pide la fecha sin crear propuesta', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX_F3],
      [RE_WORKERS, { rows: WORKER_ROWS }],
      [RE_SERVICES, { rows: SVC_ROWS }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: 'agenda una cita de Manicure tradicional con Sonia a las 10:00' } }),
      res
    );
    expect(res.body.intent).toBe('accion_incompleta');
    expect(res.body.texto).toContain('¿Para qué fecha es la cita?');
    expect(client.llamadas.find((c) => c.sql.startsWith('INSERT INTO salon_aura_actions'))).toBeFalsy();
  });

  test('agendar cita: una consulta de agenda no dispara la acción', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX_F3],
      [/FROM bookings b/, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: '¿Qué citas hay programadas para mañana?' } }),
      res
    );
    expect(res.body.intent).toBe('agenda_manana');
    expect(res.body.propuesta).toBeUndefined();
  });

  function fechaDdMmAaaaFutura(dias) {
    const co = new Date(Date.now() - 5 * 3600 * 1000 + dias * 86400000);
    const d = String(co.getUTCDate()).padStart(2, '0');
    const m = String(co.getUTCMonth() + 1).padStart(2, '0');
    const y = co.getUTCFullYear();
    return { texto: `${d}/${m}/${y}`, iso: `${y}-${m}-${d}`, utc: `${y}-${m}-${d}` };
  }

  test('agendar cita: "programe cita para dd/mm/yyyy sonia herrera manicure 10:30 am" (forma conjugada + dd/mm/yyyy)', async () => {
    const f = fechaDdMmAaaaFutura(3);
    const client = clienteFalso([
      [RE_CTX, CTX_F3],
      [RE_WORKERS, { rows: WORKER_ROWS }],
      [RE_SERVICES, { rows: SVC_ROWS }],
      [RE_INSERT_ACTION, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: `programe cita para ${f.texto} sonia herrera manicure 10:30 am` } }),
      res
    );
    expect(res.body.intent).toBe('accion_agendar_cita');
    expect(res.body.propuesta.parametros).toMatchObject({
      provider_id: 64,
      service_nombre: 'Manicure tradicional',
      fecha: f.iso,
      hora: '10:30',
      scheduled_at: `${f.utc}T15:30:00.000Z`,
    });
  });

  test('agendar cita: respuesta de aclaración con contexto completa la propuesta', async () => {
    const f = fechaDdMmAaaaFutura(3);
    const client = clienteFalso([
      [RE_CTX, CTX_F3],
      [RE_WORKERS, { rows: WORKER_ROWS }],
      [RE_SERVICES, { rows: [
        { id: 'svc-semi', name: 'Manicure semipermanente', price: '70000', duration_minutes: 90 },
        { id: 'svc-trad', name: 'Manicure tradicional', price: '36000', duration_minutes: 35 },
      ] }],
      [RE_INSERT_ACTION, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: {
        question: 'manicure semipermanente',
        contexto: `programe cita con sonia herrera de manicure el ${f.texto} 10:30 am`,
      } }),
      res
    );
    expect(res.body.intent).toBe('accion_agendar_cita');
    expect(res.body.propuesta.parametros).toMatchObject({
      provider_id: 64,
      professional_nombre: 'Sonia Herrera',
      service_ids: ['svc-semi'],
      service_nombre: 'Manicure semipermanente',
      precio: 70000,
      fecha: f.iso,
      hora: '10:30',
      scheduled_at: `${f.utc}T15:30:00.000Z`,
    });
  });

  test('agendar cita: "manicure" ambiguo (semipermanente y tradicional) pide elegir el servicio', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX_F3],
      [RE_WORKERS, { rows: WORKER_ROWS }],
      [RE_SERVICES, { rows: [
        { id: 'svc-semi', name: 'Manicure semipermanente', price: '70000', duration_minutes: 90 },
        { id: 'svc-trad', name: 'Manicure tradicional', price: '36000', duration_minutes: 35 },
      ] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: 'programe cita para 26/12/2026 sonia herrera manicure 10:30 am' } }),
      res
    );
    expect(res.body.intent).toBe('accion_incompleta');
    expect(res.body.texto).toContain('Hay varios servicios que coinciden');
    expect(res.body.texto).toContain('Manicure semipermanente');
    expect(res.body.texto).toContain('Manicure tradicional');
    expect(client.llamadas.find((c) => c.sql.startsWith('INSERT INTO salon_aura_actions'))).toBeFalsy();
  });

  function fechaDiaMesColombia(dia, mesIdx) {
    const co = new Date(Date.now() - 5 * 3600 * 1000);
    let y = co.getUTCFullYear();
    const m = co.getUTCMonth();
    const d = co.getUTCDate();
    if (mesIdx < m || (mesIdx === m && dia < d)) y += 1;
    return `${y}-${String(mesIdx + 1).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
  }

  test('agendar cita sin verbo: "cita para 28 de diciembre 5 00 pm manicure sonia herrera" reconoce la acción y pide elegir servicio', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX_F3],
      [RE_WORKERS, { rows: WORKER_ROWS }],
      [RE_SERVICES, { rows: [
        { id: 'svc-semi', name: 'Manicure semipermanente', price: '70000', duration_minutes: 90 },
        { id: 'svc-trad', name: 'Manicure tradicional', price: '36000', duration_minutes: 35 },
      ] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: 'cita para 28 de diciembre 5 00 pm manicure sonia herrera' } }),
      res
    );
    expect(res.body.intent).toBe('accion_incompleta');
    expect(res.body.texto).toContain('Hay varios servicios que coinciden');
    expect(res.body.texto).toContain('Manicure semipermanente');
    expect(res.body.texto).toContain('Manicure tradicional');
  });

  test('agendar cita sin verbo y hora "5 00 pm": propuesta con 17:00 hora Colombia', async () => {
    const client = clienteFalso([
      [RE_CTX, CTX_F3],
      [RE_WORKERS, { rows: WORKER_ROWS }],
      [RE_SERVICES, { rows: SVC_ROWS }],
      [RE_INSERT_ACTION, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).askAura(
      reqMock({ body: { question: 'cita para 28 de diciembre 5 00 pm manicure tradicional sonia herrera' } }),
      res
    );
    const fecha = fechaDiaMesColombia(28, 11);
    expect(res.body.intent).toBe('accion_agendar_cita');
    expect(res.body.propuesta.parametros).toMatchObject({
      provider_id: 64,
      professional_nombre: 'Sonia Herrera',
      service_nombre: 'Manicure tradicional',
      fecha,
      hora: '17:00',
      scheduled_at: `${fecha}T22:00:00.000Z`,
    });
  });

  test('agendar cita: "citas de mañana" y "citas para mañana" siguen siendo consulta de agenda', async () => {
    for (const pregunta of ['citas de mañana', 'citas para mañana']) {
      const client = clienteFalso([
        [RE_CTX, CTX_F3],
        [/FROM bookings b/, { rows: [] }],
      ]);
      const res = resMock();
      await controlador(client).askAura(reqMock({ body: { question: pregunta } }), res);
      expect(res.body.intent).toBe('agenda_manana');
      expect(res.body.propuesta).toBeUndefined();
    }
  });
});

describe('Aura F3 — confirmación (confirmAura)', () => {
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

  test('caja: confirma → inserta el movimiento con constancia e idempotencia aura-<token>', async () => {
    const client = clienteFalso([
      [RE_SELECT_ACTION, { rows: [filaAccion()] }],
      [RE_CLAIM, { rows: [{ id: 5 }] }],
      [RE_INSERT_CAJA, { rows: [{ id: 99, tipo: 'INGRESO', concepto: 'PRODUCTO', monto: '50000', metodo_pago: 'EFECTIVO', constancia_ref: 'CJ-17-0001' }] }],
      [RE_CIERRE, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).confirmAura(reqMock({ body: { token: 'tok-1', confirmar: true } }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.estado).toBe('EJECUTADA');
    expect(res.body.texto).toContain('Listo');
    expect(res.body.texto).toContain('$50.000');
    expect(res.body.texto).toContain('CJ-17-0001');
    expect(res.body.detalle).toContain('Constancia: CJ-17-0001');

    const ins = client.llamadas.find((c) => c.sql.startsWith('INSERT INTO caja_movimientos'));
    expect(ins).toBeTruthy();
    // [tenant, salon, tipo, concepto, descripcion, monto, metodo, constancia, user,
    //  fecha_movimiento, idem, hash] — la fecha viene de la propuesta (null si no venía)
    expect(ins.params[0]).toBe('tenant-1');
    expect(ins.params[1]).toBe(SALON_ID);
    expect(ins.params[2]).toBe('INGRESO');
    expect(ins.params[5]).toBe(50000);
    expect(ins.params[9]).toBeNull();
    expect(ins.params[10]).toBe('aura-tok-1');
    expect(ins.params[11]).toHaveLength(64);

    const cierre = client.llamadas.find((c) => c.sql.startsWith('UPDATE salon_aura_actions SET estado = $1'));
    expect(cierre.params[0]).toBe('EJECUTADA');
    expect(cierre.params[2]).toBe(5);
  });

  test('caja: cancelar deja RECHAZADA, no inserta nada y lo dice', async () => {
    const client = clienteFalso([
      [RE_SELECT_ACTION, { rows: [filaAccion()] }],
      [RE_RECHAZO, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).confirmAura(reqMock({ body: { token: 'tok-1', confirmar: false } }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.estado).toBe('RECHAZADA');
    expect(res.body.texto).toBe('Cancelado. No hice ningún cambio.');
    expect(client.llamadas.find((c) => c.sql.startsWith('INSERT INTO caja_movimientos'))).toBeFalsy();
    expect(client.llamadas.find((c) => RE_CLAIM.test(c.sql))).toBeFalsy();
  });

  test('rol sin permiso: empleado no puede confirmar un movimiento de caja', async () => {
    const client = clienteFalso([
      [RE_SELECT_ACTION, { rows: [filaAccion()] }],
      [RE_CLAIM, { rows: [{ id: 5 }] }],
      [RE_CIERRE, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).confirmAura(
      reqMock({ salonMembership: { sub_rol: 'EMPLEADO' }, body: { token: 'tok-1', confirmar: true } }),
      res
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.estado).toBe('ERROR');
    expect(res.body.texto).toContain('Tu rol no puede registrar movimientos de caja');
    expect(client.llamadas.find((c) => c.sql.startsWith('INSERT INTO caja_movimientos'))).toBeFalsy();
  });

  test('plan freemium: permite el ingreso pero no el gasto de caja', async () => {
    const ingreso = clienteFalso([
      [RE_SELECT_ACTION, { rows: [filaAccion({ plan_saas: 'FREEMIUM' })] }],
      [RE_CLAIM, { rows: [{ id: 5 }] }],
      [RE_INSERT_CAJA, { rows: [{ id: 99, concepto: 'PRODUCTO', metodo_pago: 'EFECTIVO', constancia_ref: 'CJ-17-0002' }] }],
      [RE_CIERRE, { rows: [] }],
    ]);
    const r1 = resMock();
    await controlador(ingreso).confirmAura(reqMock({ body: { token: 'tok-1', confirmar: true } }), r1);
    expect(r1.body.estado).toBe('EJECUTADA');

    const gasto = clienteFalso([
      [RE_SELECT_ACTION, { rows: [filaAccion({
        plan_saas: 'FREEMIUM',
        parametros: { tipo: 'GASTO', concepto: 'INSUMO', monto: 20000, metodo_pago: 'EFECTIVO', descripcion: 'insumos' },
      })] }],
      [RE_CLAIM, { rows: [{ id: 5 }] }],
      [RE_CIERRE, { rows: [] }],
    ]);
    const r2 = resMock();
    await controlador(gasto).confirmAura(reqMock({ body: { token: 'tok-2', confirmar: true } }), r2);
    expect(r2.body.estado).toBe('ERROR');
    expect(r2.body.texto).toContain('no permite registrar gastos');
    expect(gasto.llamadas.find((c) => c.sql.startsWith('INSERT INTO caja_movimientos'))).toBeFalsy();
  });

  test('propuesta de otro usuario → 403 y no ejecuta', async () => {
    const client = clienteFalso([[RE_SELECT_ACTION, { rows: [filaAccion({ user_id: 999 })] }]]);
    const res = resMock();
    await controlador(client).confirmAura(reqMock({ body: { token: 'tok-1', confirmar: true } }), res);
    expect(res.statusCode).toBe(403);
    expect(res.body.error).toContain('otro usuario');
    expect(client.llamadas.find((c) => RE_CLAIM.test(c.sql))).toBeFalsy();
  });

  test('propuesta ya resuelta → 409 (no se ejecuta dos veces)', async () => {
    const client = clienteFalso([[RE_SELECT_ACTION, { rows: [filaAccion({ estado: 'EJECUTADA' })] }]]);
    const res = resMock();
    await controlador(client).confirmAura(reqMock({ body: { token: 'tok-1', confirmar: true } }), res);
    expect(res.statusCode).toBe(409);
    expect(res.body.estado).toBe('EJECUTADA');
  });

  test('servicio sin cita: confirma delegando en el handler existente con cobrar_ahora', async () => {
    const fila = filaAccion({
      accion: 'walk_in',
      parametros: {
        provider_id: 64, professional_nombre: 'Sonia Herrera', service_ids: ['svc-uuid-1'],
        service_nombre: 'Corte', precio: 50000, metodo_pago: 'EFECTIVO',
      },
    });
    const client = clienteFalso([
      [RE_SELECT_ACTION, { rows: [fila] }],
      [RE_CLAIM, { rows: [{ id: 5 }] }],
      [RE_CIERRE, { rows: [] }],
    ]);
    let recibido = null;
    const fakeWalkIn = async (reqW, resW) => {
      recibido = reqW;
      resW.status(201).json({ success: true, booking_id: 'b-1', bookings: [{ id: 'b-1' }], movimientos: [] });
    };
    const res = resMock();
    await controlador(client, { createWalkInBooking: fakeWalkIn }).confirmAura(
      reqMock({ body: { token: 'tok-w', confirmar: true } }),
      res
    );
    expect(res.body.estado).toBe('EJECUTADA');
    expect(res.body.texto).toContain('servicio sin cita');
    expect(res.body.texto).toContain('Sonia Herrera');
    expect(recibido.body).toMatchObject({
      provider_id: 64, service_ids: ['svc-uuid-1'], metodo_pago: 'EFECTIVO', cobrar_ahora: true,
    });
    expect(recibido.params.salonId).toBe(String(SALON_ID));
  });

  test('adelanto: dueño/admin confirma y delega en createAdvance con idempotencia aura-<token>', async () => {
    const fila = filaAccion({
      accion: 'adelanto',
      parametros: {
        worker_id: 64, worker_nombre: 'Sonia Herrera', monto: 100000, metodo_pago: 'EFECTIVO', descripcion: null,
      },
    });
    const client = clienteFalso([
      [RE_SELECT_ACTION, { rows: [fila] }],
      [RE_CLAIM, { rows: [{ id: 5 }] }],
      [RE_CIERRE, { rows: [] }],
    ]);
    let recibido = null;
    const fakeAdvance = async (reqA, resA) => {
      recibido = reqA;
      resA.status(201).json({ success: true, advance: { voucher_ref: 'ADV-0001', monto: 100000 } });
    };
    const res = resMock();
    await controlador(client, { createAdvance: fakeAdvance }).confirmAura(
      reqMock({ salonMembership: { sub_rol: 'ADMINISTRADOR' }, body: { token: 'tok-a', confirmar: true } }),
      res
    );
    expect(res.body.estado).toBe('EJECUTADA');
    expect(res.body.texto).toContain('adelanto');
    expect(res.body.detalle).toContain('Vale: ADV-0001');
    expect(recibido.params.workerId).toBe('64');
    expect(recibido.body).toMatchObject({ monto: 100000, metodo_pago: 'EFECTIVO', idempotency_key: 'aura-tok-a' });
  });

  test('un empleado no puede confirmar un adelanto', async () => {
    const fila = filaAccion({
      accion: 'adelanto',
      parametros: { worker_id: 64, worker_nombre: 'Sonia Herrera', monto: 100000, metodo_pago: 'EFECTIVO' },
    });
    const client = clienteFalso([
      [RE_SELECT_ACTION, { rows: [fila] }],
      [RE_CLAIM, { rows: [{ id: 5 }] }],
      [RE_CIERRE, { rows: [] }],
    ]);
    let llamado = false;
    const res = resMock();
    await controlador(client, { createAdvance: async () => { llamado = true; } }).confirmAura(
      reqMock({ salonMembership: { sub_rol: 'EMPLEADO' }, body: { token: 'tok-a', confirmar: true } }),
      res
    );
    expect(res.body.estado).toBe('ERROR');
    expect(res.body.texto).toContain('Solo el dueño o un administrador');
    expect(llamado).toBe(false);
  });

  test('agendar cita: dueño/recepción confirma y delega en createSalonBooking con cliente de mostrador', async () => {
    // Fecha futura relativa para que la validación "no en el pasado" no caduque.
    const co = new Date(Date.now() - 5 * 3600 * 1000 + 3 * 86400000);
    const fechaFutura = co.toISOString().slice(0, 10);
    const programadaUtc = `${fechaFutura}T19:00:00.000Z`;
    const fila = filaAccion({
      accion: 'agendar_cita',
      parametros: {
        provider_id: 64,
        professional_nombre: 'Sonia Herrera',
        service_ids: ['svc-uuid-1'],
        service_nombre: 'Manicure tradicional',
        precio: 36000,
        fecha: fechaFutura,
        hora: '14:00',
        scheduled_at: programadaUtc,
        client_name: 'Laura Gómez',
        client_phone: '3001234567',
        notes: null,
      },
    });
    const client = clienteFalso([
      [RE_SELECT_ACTION, { rows: [fila] }],
      [RE_CLAIM, { rows: [{ id: 5 }] }],
      [/INSERT INTO usuarios \(nombre, email, provider_id, auth_provider/, { rows: [] }],
      [/SELECT id FROM usuarios WHERE email/, { rows: [{ id: 777 }] }],
      [RE_CIERRE, { rows: [] }],
    ]);
    let recibido = null;
    const fakeCita = async (reqC, resC) => {
      recibido = reqC;
      resC.status(201).json({ success: true, booking_id: 'b-cita-1', bookings: [{ id: 'b-cita-1' }] });
    };
    const res = resMock();
    await controlador(client, { createSalonBooking: fakeCita }).confirmAura(
      reqMock({ salonMembership: { sub_rol: 'RECEPCIONISTA' }, body: { token: 'tok-c', confirmar: true } }),
      res
    );
    expect(res.body.estado).toBe('EJECUTADA');
    expect(res.body.texto).toContain('Agendé la cita');
    expect(res.body.texto).toContain('Manicure tradicional');
    expect(res.body.texto).toContain('Laura Gómez');
    expect(recibido.user.id).toBe(777);
    expect(recibido.appAudience).toBe('provider');
    expect(recibido.body).toMatchObject({
      salon_id: SALON_ID,
      provider_id: 64,
      service_ids: ['svc-uuid-1'],
      scheduled_at: programadaUtc,
      client_name: 'Laura Gómez',
    });
  });

  test('agendar cita: un teléfono enmascarado (***4567) se envía como null al booking', async () => {
    const co = new Date(Date.now() - 5 * 3600 * 1000 + 3 * 86400000);
    const fechaFutura = co.toISOString().slice(0, 10);
    const programadaUtc = `${fechaFutura}T19:00:00.000Z`;
    const fila = filaAccion({
      accion: 'agendar_cita',
      parametros: {
        provider_id: 64,
        professional_nombre: 'Sonia Herrera',
        service_ids: ['svc-uuid-1'],
        service_nombre: 'Manicure tradicional',
        precio: 36000,
        fecha: fechaFutura,
        hora: '14:00',
        scheduled_at: programadaUtc,
        client_name: 'Laura Gómez',
        client_phone: '***4567',
        notes: null,
      },
    });
    const client = clienteFalso([
      [RE_SELECT_ACTION, { rows: [fila] }],
      [RE_CLAIM, { rows: [{ id: 5 }] }],
      [/INSERT INTO usuarios \(nombre, email, provider_id, auth_provider/, { rows: [] }],
      [/SELECT id FROM usuarios WHERE email/, { rows: [{ id: 777 }] }],
      [RE_CIERRE, { rows: [] }],
    ]);
    let recibido = null;
    const fakeCita = async (reqC, resC) => {
      recibido = reqC;
      resC.status(201).json({ success: true, booking_id: 'b-cita-1', bookings: [{ id: 'b-cita-1' }] });
    };
    const res = resMock();
    await controlador(client, { createSalonBooking: fakeCita }).confirmAura(
      reqMock({ salonMembership: { sub_rol: 'RECEPCIONISTA' }, body: { token: 'tok-c', confirmar: true } }),
      res
    );
    expect(res.body.estado).toBe('EJECUTADA');
    expect(recibido.body.client_phone).toBeNull();
  });

  test('agendar cita: un empleado no puede confirmarla', async () => {
    const fila = filaAccion({ accion: 'agendar_cita', parametros: { provider_id: 64, service_ids: ['svc-1'] } });
    const client = clienteFalso([
      [RE_SELECT_ACTION, { rows: [fila] }],
      [RE_CLAIM, { rows: [{ id: 5 }] }],
      [RE_CIERRE, { rows: [] }],
    ]);
    let llamado = false;
    const res = resMock();
    await controlador(client, { createSalonBooking: async () => { llamado = true; } }).confirmAura(
      reqMock({ salonMembership: { sub_rol: 'EMPLEADO' }, body: { token: 'tok-c', confirmar: true } }),
      res
    );
    expect(res.body.estado).toBe('ERROR');
    expect(res.body.texto).toContain('Tu rol no puede agendar citas');
    expect(llamado).toBe(false);
  });
});
