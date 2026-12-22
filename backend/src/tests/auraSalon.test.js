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
