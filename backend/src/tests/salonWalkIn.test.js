// backend/src/tests/salonWalkIn.test.js
//
// Servicio sin cita (walk-in) desde el salón:
//   POST /api/salon/:salonId/walk-in-bookings
//
// Cliente que llega al punto físico sin reserva y hay agenda disponible:
// recepción crea la cita AT_SALON (una por servicio, con su precio) y, por
// defecto, la cobra en Caja en el mismo paso → queda en Agenda, suma en Caja
// (booking_id + persona_id) y en las Liquidaciones del profesional.

'use strict';

const { crearSalonBookingController } = require('../controllers/salonBookingController');

const SALON_ID = 17;
const OWNER_ID = 10;
const ANA_ID = 11;
const PEDRO_ID = 12;
const SERVICE_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const SERVICE_ID_2 = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff';

function resMock() {
  const r = { statusCode: 200, body: null };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
}

function reqMock(extra = {}) {
  return {
    user: { id: OWNER_ID, tenant_id: 'tenant-1' },
    appAudience: 'provider',
    salonId: SALON_ID,
    params: { salonId: String(SALON_ID) },
    query: {},
    body: {},
    ...extra,
  };
}

/** Cliente falso: la primera regla cuyo regex coincida con el SQL responde. */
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

function controlador(client) {
  return crearSalonBookingController({
    runAsSystem: async (fn) => fn(client),
    notifyProviderNewBooking: async () => {},
  });
}

const salon = {
  id: SALON_ID, id_dueno: OWNER_ID, nombre_salon: 'Studio Glow',
  direccion: 'Calle 1 # 2-3', ciudad: 'Bogotá', business_profile_id: 'bp-1',
  bp_provider_id: OWNER_ID, tenant_id: 'tenant-1',
};

const servicioCorte = {
  id: SERVICE_ID, provider_id: OWNER_ID, business_profile_id: 'bp-1',
  salon_id: SALON_ID, name: 'Corte', price: '50000.00', duration_minutes: 60,
  category: 'Cabello',
};

function reglasWalkIn(opts = {}) {
  return [
    [/FROM usuarios u LEFT JOIN perfiles_prestador p ON p\.id = u\.id WHERE u\.id = \$1/,
      { rows: [opts.profesional || { id: ANA_ID, is_active: true, estado_operativo: 'HABILITADO', estatus_verificacion: 'APROBADO' }] }],
    [/FROM salones s LEFT JOIN business_profiles bp ON bp\.id = s\.business_profile_id WHERE s\.id = \$1/,
      { rows: opts.salon ? [opts.salon] : [salon] }],
    [/SELECT 1 FROM \(SELECT CAST\(\$1 AS integer\) AS professional_id/,
      { rows: opts.pertenece === false ? [] : [{ '?column?': 1 }] }],
    [/FROM services WHERE id = ANY\(\$1::uuid\[\]\) AND is_active = true/,
      { rows: opts.services || [servicioCorte] }],
    [/FROM salon_service_professionals WHERE salon_id = \$1 AND service_id = ANY\(\$2::uuid\[\]\)/,
      { rows: opts.mapping || [] }],
    [/SELECT responsable_iva, tarifa_iva FROM usuarios WHERE id = \$1/,
      { rows: [{ responsable_iva: false, tarifa_iva: '0.19' }] }],
    [/INSERT INTO usuarios \(nombre, email, auth_provider/,
      (params) => ({ rows: [{ id: 999 }], params })],
    [/SELECT id FROM usuarios WHERE email = \$1 LIMIT 1/,
      { rows: [{ id: 999 }] }],
    [/SELECT b\.scheduled_at, COALESCE\(s\.duration_minutes, 60\) AS duration_minutes/,
      { rows: opts.existentes || [] }],
    [/INSERT INTO bookings/, (params) => ({ rows: [{
      id: params[0], scheduled_at: params[6], estado: 'CONFIRMADA',
      payment_status: 'pending_at_salon', payment_mode: 'AT_SALON',
      valor_bruto: params[7], pin_verificacion: params[13],
    }] })],
    [/UPDATE bookings SET payment_status = 'paid'/, { rows: [{ id: 'ok' }] }],
    [/INSERT INTO caja_movimientos/, (params) => ({ rows: [{
      id: 'mov-1', tipo: 'INGRESO', concepto: 'SERVICIO', monto: params[3],
      metodo_pago: params[4], constancia_ref: params[7], fecha_movimiento: new Date(),
    }] })],
  ];
}

const bodyBase = () => ({ provider_id: ANA_ID, service_ids: [SERVICE_ID] });

describe('POST /api/salon/:salonId/walk-in-bookings', () => {
  test('crea la cita AT_SALON y la cobra en Caja en un solo paso (booking_id + persona_id del profesional)', async () => {
    const client = clienteFalso(reglasWalkIn());
    const res = resMock();
    await controlador(client).createWalkInBooking(reqMock({ body: bodyBase() }), res);

    expect(res.statusCode).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.cobrado).toBe(true);
    expect(res.body.bookings).toHaveLength(1);
    expect(res.body.bookings[0]).toMatchObject({ estado: 'CONFIRMADA', payment_mode: 'AT_SALON' });

    const insert = client.llamadas.find((c) => c.sql.startsWith('INSERT INTO bookings'));
    expect(insert).toBeTruthy();
    expect(insert.sql).toContain("'CONFIRMADA', 'pending_at_salon', 'AT_SALON'");
    expect(Number(insert.params[7])).toBe(50000);
    const metadata = JSON.parse(insert.params[14]);
    expect(metadata).toMatchObject({ walk_in: true, booking_origin: 'SALON_DIRECT', payment_mode: 'AT_SALON' });

    const caja = client.llamadas.find((c) => c.sql.startsWith('INSERT INTO caja_movimientos'));
    expect(caja).toBeTruthy();
    expect(caja.sql).toContain("'INGRESO', 'SERVICIO'");
    // params: [tenant, salon, descripcion, monto, metodo, persona, booking, constancia, registrado_por, key, hash]
    expect(caja.params[0]).toBe('tenant-1');
    expect(caja.params[1]).toBe(SALON_ID);
    expect(Number(caja.params[3])).toBe(50000);
    expect(caja.params[5]).toBe(ANA_ID);
    expect(caja.params[6]).toBe(insert.params[0]);
    expect(res.body.movimientos[0]).toMatchObject({ tipo: 'INGRESO', concepto: 'SERVICIO', monto: 50000 });
  });

  test('con cobrar_ahora=false deja la cita pendiente de cobro y no registra Caja', async () => {
    const client = clienteFalso(reglasWalkIn());
    const res = resMock();
    await controlador(client).createWalkInBooking(
      reqMock({ body: { ...bodyBase(), cobrar_ahora: false } }),
      res
    );

    expect(res.statusCode).toBe(201);
    expect(res.body.cobrado).toBe(false);
    expect(client.llamadas.some((c) => c.sql.startsWith('INSERT INTO caja_movimientos'))).toBe(false);
    expect(client.llamadas.some((c) => c.sql.startsWith('UPDATE bookings'))).toBe(false);
  });

  test('varios servicios: una cita y un ingreso por servicio con el precio de cada uno', async () => {
    const client = clienteFalso(reglasWalkIn({
      services: [
        servicioCorte,
        { ...servicioCorte, id: SERVICE_ID_2, name: 'Peinado', price: '30000.00', duration_minutes: 30 },
      ],
    }));
    const res = resMock();
    await controlador(client).createWalkInBooking(
      reqMock({ body: { ...bodyBase(), service_ids: [SERVICE_ID, SERVICE_ID_2] } }),
      res
    );

    expect(res.statusCode).toBe(201);
    const inserts = client.llamadas.filter((c) => c.sql.startsWith('INSERT INTO bookings'));
    expect(inserts).toHaveLength(2);
    expect(Number(inserts[0].params[7])).toBe(50000);
    expect(Number(inserts[1].params[7])).toBe(30000);
    const cajas = client.llamadas.filter((c) => c.sql.startsWith('INSERT INTO caja_movimientos'));
    expect(cajas).toHaveLength(2);
    expect(Number(cajas[0].params[3])).toBe(50000);
    expect(Number(cajas[1].params[3])).toBe(30000);
  });

  test('rechaza si el profesional está ocupado en este momento (BOOKING_SLOT_TAKEN)', async () => {
    const client = clienteFalso(reglasWalkIn({
      existentes: [{ scheduled_at: new Date().toISOString(), duration_minutes: 60 }],
    }));
    const res = resMock();
    await controlador(client).createWalkInBooking(reqMock({ body: bodyBase() }), res);

    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('BOOKING_SLOT_TAKEN');
    expect(client.llamadas.some((c) => c.sql.startsWith('INSERT INTO bookings'))).toBe(false);
  });

  test('rechaza un profesional que no pertenece al salón', async () => {
    const client = clienteFalso(reglasWalkIn({ pertenece: false }));
    const res = resMock();
    await controlador(client).createWalkInBooking(reqMock({ body: bodyBase() }), res);

    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('BOOKING_PROFESSIONAL_NOT_IN_SALON');
  });

  test('valida metodo_pago y que haya al menos un servicio', async () => {
    const c1 = clienteFalso([]);
    const r1 = resMock();
    await controlador(c1).createWalkInBooking(
      reqMock({ body: { ...bodyBase(), metodo_pago: 'BITCOIN' } }),
      r1
    );
    expect(r1.statusCode).toBe(400);

    const c2 = clienteFalso([]);
    const r2 = resMock();
    await controlador(c2).createWalkInBooking(
      reqMock({ body: { provider_id: ANA_ID, service_ids: [] } }),
      r2
    );
    expect(r2.statusCode).toBe(400);
    expect(r2.body.code).toBe('BOOKING_FIELDS_MISSING');
  });

  test('rechaza servicio configurado para otro profesional', async () => {
    const client = clienteFalso(reglasWalkIn({
      mapping: [{ service_id: SERVICE_ID, professional_id: PEDRO_ID, activo: true }],
    }));
    const res = resMock();
    await controlador(client).createWalkInBooking(reqMock({ body: bodyBase() }), res);

    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('BOOKING_SERVICE_NOT_FOR_PROFESSIONAL');
  });
});

describe('walk-in con fecha y hora (scheduled_at)', () => {
  const enHoras = (h) => new Date(Date.now() + h * 3600 * 1000).toISOString();

  test('respeta la fecha y hora elegidas y consulta la agenda en la ventana correcta', async () => {
    const inicio = enHoras(3);
    const client = clienteFalso(reglasWalkIn());
    const res = resMock();
    await controlador(client).createWalkInBooking(
      reqMock({ body: { ...bodyBase(), scheduled_at: inicio } }),
      res
    );

    expect(res.statusCode).toBe(201);
    const insert = client.llamadas.find((c) => c.sql.startsWith('INSERT INTO bookings'));
    expect(new Date(insert.params[6]).getTime()).toBe(new Date(inicio).getTime());
    expect(res.body.scheduled_at).toBe(new Date(inicio).toISOString());
    expect(res.body.scheduled_end).toBe(new Date(new Date(inicio).getTime() + 60 * 60000).toISOString());

    const agenda = client.llamadas.find((c) => c.sql.startsWith('SELECT b.scheduled_at'));
    // params: [providerId, inicio-24h, fin]
    expect(agenda.params[0]).toBe(ANA_ID);
    expect(new Date(agenda.params[1]).getTime()).toBe(new Date(inicio).getTime() - 24 * 3600 * 1000);
    expect(new Date(agenda.params[2]).getTime()).toBe(new Date(inicio).getTime() + 60 * 60000);
    // Serializa por profesional + día de Colombia antes de buscar solapes.
    const lock = client.llamadas.find((c) => c.sql.startsWith('SELECT pg_advisory_xact_lock'));
    expect(lock).toBeTruthy();
    expect(lock.params[0]).toBe(ANA_ID);
    expect(lock.params[1]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  test('rechaza fecha y hora inválidas o pasadas', async () => {
    const c1 = clienteFalso(reglasWalkIn());
    const r1 = resMock();
    await controlador(c1).createWalkInBooking(
      reqMock({ body: { ...bodyBase(), scheduled_at: 'no-es-una-fecha' } }), r1
    );
    expect(r1.statusCode).toBe(400);
    expect(r1.body.code).toBe('BOOKING_DATETIME_INVALID');

    const c2 = clienteFalso(reglasWalkIn());
    const r2 = resMock();
    await controlador(c2).createWalkInBooking(
      reqMock({ body: { ...bodyBase(), scheduled_at: '2020-01-01T15:00:00.000Z' } }), r2
    );
    expect(r2.statusCode).toBe(400);
    expect(r2.body.code).toBe('BOOKING_DATETIME_PAST');
    expect(c2.llamadas.some((c) => c.sql.startsWith('INSERT INTO bookings'))).toBe(false);
  });

  test('rechaza solape con una cita existente en la hora elegida', async () => {
    const inicio = new Date(Date.now() + 2 * 3600 * 1000);
    const existente = new Date(inicio.getTime() + 30 * 60000);
    const client = clienteFalso(reglasWalkIn({
      existentes: [{ scheduled_at: existente.toISOString(), duration_minutes: 60 }],
    }));
    const res = resMock();
    await controlador(client).createWalkInBooking(
      reqMock({ body: { ...bodyBase(), scheduled_at: inicio.toISOString() } }), res
    );
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('BOOKING_SLOT_TAKEN');
    expect(client.llamadas.some((c) => c.sql.startsWith('INSERT INTO bookings'))).toBe(false);
  });

  test('valida la duración completa de todos los servicios (no trunca la cita)', async () => {
    const inicio = new Date(Date.now() + 2 * 3600 * 1000);
    // corte 60 + peinado 30 = 90 min. La cita existente empieza a los 70 min:
    // solo el primer servicio cabría; el bloque completo se cruza → 409.
    const existente = new Date(inicio.getTime() + 70 * 60000);
    const client = clienteFalso(reglasWalkIn({
      services: [
        servicioCorte,
        { ...servicioCorte, id: SERVICE_ID_2, name: 'Peinado', price: '30000.00', duration_minutes: 30 },
      ],
      existentes: [{ scheduled_at: existente.toISOString(), duration_minutes: 30 }],
    }));
    const res = resMock();
    await controlador(client).createWalkInBooking(
      reqMock({
        body: {
          provider_id: ANA_ID,
          service_ids: [SERVICE_ID, SERVICE_ID_2],
          scheduled_at: inicio.toISOString(),
        },
      }),
      res
    );
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('BOOKING_SLOT_TAKEN');
  });

  test('permite si la cita anterior termina justo cuando empieza la nueva', async () => {
    const inicio = new Date(Date.now() + 3 * 3600 * 1000);
    const existente = new Date(inicio.getTime() - 60 * 60000);
    const client = clienteFalso(reglasWalkIn({
      existentes: [{ scheduled_at: existente.toISOString(), duration_minutes: 60 }],
    }));
    const res = resMock();
    await controlador(client).createWalkInBooking(
      reqMock({ body: { ...bodyBase(), scheduled_at: inicio.toISOString() } }), res
    );
    expect(res.statusCode).toBe(201);
  });
});
