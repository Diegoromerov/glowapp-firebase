// backend/src/tests/salonBookingFlow.test.js
//
// Flujo de reserva para SALONES (lado cliente):
//   GET  /api/salons/:salonId/professionals
//   POST /api/bookings/salon  (pago en punto físico, sin Wompi)
//   PATCH /api/salon/:salonId/bookings/:bookingId/pay-at-salon (→ Caja)
//   GET/PUT /api/salon/:salonId/service-professionals (configuración)
//
// Se prueba el controlador con un cliente falso: lo que importa son las
// reglas acordadas (profesional del salón, servicios configurados, horario
// intersección, pago pendiente en salón y reconocimiento en Caja).

'use strict';

const crypto = require('crypto');
const { crearSalonBookingController } = require('../controllers/salonBookingController');

const SALON_ID = 17;
const OWNER_ID = 10;
const ANA_ID = 11;
const PEDRO_ID = 12;
const BOOKING_ID = '11111111-2222-4333-8444-555555555555';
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
    user: { id: 7, tenant_id: 'tenant-cliente' },
    appAudience: 'client',
    params: {},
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

function fechaFuturaBogota(hora = '15:00') {
  const objetivo = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const ymd = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(objetivo);
  return `${ymd}T${hora}:00-05:00`;
}

const salonPublico = {
  id: SALON_ID, id_dueno: OWNER_ID, nombre_salon: 'Studio Glow',
  direccion: 'Calle 1 # 2-3', ciudad: 'Bogotá', business_profile_id: 'bp-1',
  location_enabled: true, location_public: true, bp_provider_id: OWNER_ID, plan_saas: 'PRO',
};

const perfilesSalon = { rows: [
  { id: OWNER_ID, nombre: 'Dueña', foto_url: null, usuario_activo: true, estado_operativo: 'HABILITADO', business_name: null, perfil_activo: null, estatus_verificacion: null, es_dueno: true },
  { id: ANA_ID, nombre: 'Ana', foto_url: 'https://x/ana.png', usuario_activo: true, estado_operativo: 'HABILITADO', business_name: 'Ana Peluquería', perfil_activo: true, estatus_verificacion: 'APROBADO', es_dueno: false },
  { id: PEDRO_ID, nombre: 'Pedro', foto_url: null, usuario_activo: true, estado_operativo: 'HABILITADO', business_name: null, perfil_activo: true, estatus_verificacion: 'APROBADO', es_dueno: false },
  { id: 13, nombre: 'Inactivo', foto_url: null, usuario_activo: false, estado_operativo: 'HABILITADO', business_name: null, perfil_activo: true, estatus_verificacion: 'APROBADO', es_dueno: false },
] };

describe('GET /api/salons/:salonId/professionals', () => {
  test('incluye al dueño y a los empleados elegibles, excluye inactivos y respeta la configuración por servicio', async () => {
    const client = clienteFalso([
      [/FROM salones s LEFT JOIN business_profiles bp ON bp\.id = s\.business_profile_id WHERE s\.id = \$1/, { rows: [salonPublico] }],
      [/JOIN usuarios u ON \( u\.id = s\.id_dueno/, perfilesSalon],
      [/FROM salon_service_professionals WHERE salon_id = \$1 AND service_id = \$2/, { rows: [{ professional_id: ANA_ID, activo: true }] }],
    ]);
    const res = resMock();
    await controlador(client).listSalonProfessionals(
      reqMock({ params: { salonId: String(SALON_ID) }, query: { service_id: SERVICE_ID } }),
      res
    );

    expect(res.statusCode).toBe(200);
    expect(res.body.professionals.map((p) => p.id)).toEqual([ANA_ID]);
    expect(res.body.salon).toMatchObject({ id: SALON_ID, address: 'Calle 1 # 2-3', city: 'Bogotá' });
  });

  test('si el servicio no tiene filas activas en salon_service_professionals aplican todos los activos (incluido el dueño)', async () => {
    const client = clienteFalso([
      [/FROM salones s LEFT JOIN business_profiles bp ON bp\.id = s\.business_profile_id WHERE s\.id = \$1/, { rows: [salonPublico] }],
      [/JOIN usuarios u ON \( u\.id = s\.id_dueno/, perfilesSalon],
      [/FROM salon_service_professionals WHERE salon_id = \$1 AND service_id = \$2/, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).listSalonProfessionals(
      reqMock({ params: { salonId: String(SALON_ID) }, query: { service_id: SERVICE_ID } }),
      res
    );

    expect(res.statusCode).toBe(200);
    expect(res.body.professionals.map((p) => p.id)).toEqual([OWNER_ID, ANA_ID, PEDRO_ID]);
  });

  test('un salón no publicado en el marketplace responde 404 SALON_NOT_PUBLIC', async () => {
    const client = clienteFalso([
      [/FROM salones s LEFT JOIN business_profiles bp ON bp\.id = s\.business_profile_id WHERE s\.id = \$1/, { rows: [{ ...salonPublico, location_public: false }] }],
    ]);
    const res = resMock();
    await controlador(client).listSalonProfessionals(
      reqMock({ params: { salonId: String(SALON_ID) } }),
      res
    );

    expect(res.statusCode).toBe(404);
    expect(res.body.code).toBe('SALON_NOT_PUBLIC');
  });
});

describe('POST /api/bookings/salon (pago en punto físico)', () => {
  function reglasCreacion(opts = {}) {
    const servicios = opts.services || [{
      id: SERVICE_ID, provider_id: OWNER_ID, business_profile_id: 'bp-1', salon_id: SALON_ID,
      name: 'Corte', price: '50000.00', duration_minutes: 60, category: 'Cabello',
    }];
    return [
      [/FROM usuarios u LEFT JOIN perfiles_prestador p ON p\.id = u\.id WHERE u\.id = \$1/,
        { rows: [opts.profesional || { id: ANA_ID, is_active: true, estado_operativo: 'HABILITADO', estatus_verificacion: 'APROBADO' }] }],
      [/FROM salones s LEFT JOIN business_profiles bp ON bp\.id = s\.business_profile_id WHERE s\.id = \$1/,
        { rows: [opts.salon || salonPublico] }],
      [/SELECT 1 FROM \(SELECT CAST\(\$1 AS integer\) AS professional_id/,
        { rows: opts.pertenece === false ? [] : [{ '?column?': 1 }] }],
      [/FROM services WHERE id = ANY\(\$1::uuid\[\]\) AND is_active = true/, { rows: servicios }],
      [/FROM salon_service_professionals WHERE salon_id = \$1 AND service_id = ANY\(\$2::uuid\[\]\)/,
        { rows: opts.mapping || [] }],
      [/SELECT responsable_iva, tarifa_iva FROM usuarios WHERE id = \$1/, { rows: [{ responsable_iva: false, tarifa_iva: '0.19' }] }],
      [/SELECT pg_advisory_xact_lock/, { rows: [] }],
      [/SELECT p\.active_start_hour, p\.active_end_hour, p\.weekly_schedule, s\.horario_atencion/,
        { rows: [opts.hours || { active_start_hour: 9, active_end_hour: 18, weekly_schedule: null, horario_atencion: null }] }],
      [/COALESCE\(b\.productos_adicionales->>'is_primary'/,
        { rows: opts.dup ? [{ id: BOOKING_ID }] : [] }],
      [/SELECT b\.scheduled_at, COALESCE\(s\.duration_minutes, 60\) AS duration_minutes/,
        { rows: opts.existentes || [] }],
      [/INSERT INTO bookings/, (params) => ({ rows: [{
        id: params[0], scheduled_at: params[6], estado: 'CONFIRMADA',
        payment_status: 'pending_at_salon', payment_mode: 'AT_SALON',
        valor_bruto: params[7], pin_verificacion: params[13],
      }] })],
    ];
  }

  const bodyBase = () => ({
    provider_id: ANA_ID,
    salon_id: SALON_ID,
    service_ids: [SERVICE_ID],
    scheduled_at: fechaFuturaBogota('15:00'),
  });

  test('crea la reserva AT_SALON: CONFIRMADA, pago pendiente en salón, sin Wompi y con dirección del salón', async () => {
    const client = clienteFalso(reglasCreacion());
    const res = resMock();
    await controlador(client).createSalonBooking(reqMock({ body: bodyBase() }), res);

    expect(res.statusCode).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.booking_id).toBeTruthy();
    expect(res.body.booking).toMatchObject({ estado: 'CONFIRMADA', payment_status: 'pending_at_salon', payment_mode: 'AT_SALON' });

    const insert = client.llamadas.find((c) => c.sql.startsWith('INSERT INTO bookings'));
    expect(insert).toBeTruthy();
    expect(insert.sql).toContain("'CONFIRMADA', 'pending_at_salon', 'AT_SALON'");
    // params: [id, client, provider, service, bp, salon, scheduled, valor, subtotal, iva, tarifa, address, notes, pin, metadata]
    expect(Number(insert.params[7])).toBe(50000);
    expect(insert.params[11]).toBe('Calle 1 # 2-3, Bogotá');
    const metadata = JSON.parse(insert.params[14]);
    expect(metadata).toMatchObject({ payment_mode: 'AT_SALON', booking_origin: 'MARKETPLACE', is_primary: true });
    expect(metadata.products).toEqual([]);
  });

  test('rechaza un profesional que no pertenece al salón', async () => {
    const client = clienteFalso(reglasCreacion({ pertenece: false }));
    const res = resMock();
    await controlador(client).createSalonBooking(reqMock({ body: bodyBase() }), res);

    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('BOOKING_PROFESSIONAL_NOT_IN_SALON');
  });

  test('rechaza si el servicio está configurado para otro profesional', async () => {
    const client = clienteFalso(reglasCreacion({ mapping: [{ service_id: SERVICE_ID, professional_id: PEDRO_ID, activo: true }] }));
    const res = resMock();
    await controlador(client).createSalonBooking(reqMock({ body: bodyBase() }), res);

    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('BOOKING_SERVICE_NOT_FOR_PROFESSIONAL');
  });

  test('rechaza una hora fuera de la intersección horario salón ∩ horario profesional', async () => {
    const client = clienteFalso(reglasCreacion({
      hours: { active_start_hour: 9, active_end_hour: 12, weekly_schedule: null, horario_atencion: null },
    }));
    const res = resMock();
    await controlador(client).createSalonBooking(reqMock({ body: bodyBase() }), res);

    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('BOOKING_SLOT_INVALID');
  });

  test('rechaza solape con otra cita activa del profesional', async () => {
    const client = clienteFalso(reglasCreacion({
      existentes: [{ scheduled_at: fechaFuturaBogota('15:00'), duration_minutes: 60 }],
    }));
    const res = resMock();
    await controlador(client).createSalonBooking(reqMock({ body: bodyBase() }), res);

    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('BOOKING_SLOT_TAKEN');
  });

  test('doble toque reciente devuelve la misma reserva (idempotente)', async () => {
    const client = clienteFalso(reglasCreacion({ dup: true }));
    const res = resMock();
    await controlador(client).createSalonBooking(reqMock({ body: bodyBase() }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ success: true, booking_id: BOOKING_ID, idempotente: true });
  });

  test('varios servicios: cada cita lleva su propio precio (se pueden pagar por separado en el salón)', async () => {
    const client = clienteFalso(reglasCreacion({
      services: [
        { id: SERVICE_ID, provider_id: OWNER_ID, business_profile_id: 'bp-1', salon_id: SALON_ID, name: 'Corte', price: '50000.00', duration_minutes: 60, category: 'Cabello' },
        { id: SERVICE_ID_2, provider_id: OWNER_ID, business_profile_id: 'bp-1', salon_id: SALON_ID, name: 'Peinado', price: '30000.00', duration_minutes: 30, category: 'Cabello' },
      ],
    }));
    const res = resMock();
    await controlador(client).createSalonBooking(
      reqMock({ body: { ...bodyBase(), service_ids: [SERVICE_ID, SERVICE_ID_2] } }),
      res
    );

    expect(res.statusCode).toBe(201);
    const inserts = client.llamadas.filter((c) => c.sql.startsWith('INSERT INTO bookings'));
    expect(inserts).toHaveLength(2);
    expect(Number(inserts[0].params[7])).toBe(50000);
    expect(Number(inserts[1].params[7])).toBe(30000);
    // La cita primaria ya no carga el total del grupo: cada una es cobrable.
    expect(inserts.every((i) => Number(i.params[7]) > 0)).toBe(true);
  });

  // ── Fase 2 · D9.2 · D10: horario por salón de la trabajadora ──────────────
  function diaFuturoBogota() {
    const objetivo = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const ymd = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(objetivo);
    const dias = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
    return dias[new Date(`${ymd}T12:00:00.000Z`).getUTCDay()];
  }
  function horarioDeUnDia(dia, campos) {
    return { [dia]: campos };
  }

  test('Fase 2: si la trabajadora tiene horario en este salón, la cita fuera de él se rechaza', async () => {
    const dia = diaFuturoBogota();
    const client = clienteFalso(reglasCreacion({
      hours: {
        active_start_hour: 6, active_end_hour: 22, weekly_schedule: null,
        horario_atencion: horarioDeUnDia(dia, { open: true, start: '08:00', end: '18:00' }),
        horario_trabajadora: horarioDeUnDia(dia, { open: true, start: '09:00', end: '12:00' }),
      },
    }));
    const res = resMock();
    await controlador(client).createSalonBooking(reqMock({ body: bodyBase() }), res); // 15:00
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('BOOKING_SLOT_INVALID');
  });

  test('Fase 2: sin horario propio en el salón manda el horario_atencion del salón (precargado)', async () => {
    const dia = diaFuturoBogota();
    const client = clienteFalso(reglasCreacion({
      hours: {
        active_start_hour: 6, active_end_hour: 22, weekly_schedule: null,
        horario_atencion: horarioDeUnDia(dia, { open: true, start: '08:00', end: '18:00' }),
      },
    }));
    const res = resMock();
    await controlador(client).createSalonBooking(reqMock({ body: bodyBase() }), res); // 15:00
    expect(res.statusCode).toBe(201);
    expect(res.body.booking).toMatchObject({ estado: 'CONFIRMADA', payment_mode: 'AT_SALON' });
  });

  test('Fase 2: día cerrado del salón rechaza la cita aunque la profesional tuviera horario semanal global', async () => {
    const dia = diaFuturoBogota();
    const client = clienteFalso(reglasCreacion({
      hours: {
        active_start_hour: 6, active_end_hour: 22,
        weekly_schedule: { [dia]: { activo: true, inicio: 8, fin: 20 } },
        horario_atencion: { ...horarioDeUnDia(dia, { open: false }) },
      },
    }));
    const res = resMock();
    await controlador(client).createSalonBooking(reqMock({ body: bodyBase() }), res);
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('BOOKING_SLOT_INVALID');
  });
});

describe('PATCH /api/salon/:salonId/bookings/:bookingId/pay-at-salon', () => {
  const metodo = (extra) => reqMock({
    salonId: SALON_ID,
    salonMembership: { sub_rol: 'DUEÑO' },
    params: { salonId: String(SALON_ID), bookingId: BOOKING_ID },
    body: { metodo_pago: 'EFECTIVO' },
    ...extra,
  });

  const citaBase = {
    id: BOOKING_ID, provider_id: ANA_ID, salon_id: SALON_ID, business_profile_id: 'bp-1',
    valor_bruto: '50000.00', estado: 'CONFIRMADA', payment_mode: 'AT_SALON',
    payment_status: 'pending_at_salon', service_id: SERVICE_ID, scheduled_at: new Date(),
    service_name: 'Corte',
  };

  test('marca la cita como pagada y registra el ingreso en caja_movimientos (reconocido en Caja)', async () => {
    const client = clienteFalso([
      [/FROM bookings b LEFT JOIN services s ON s\.id = b\.service_id WHERE b\.id = \$1 AND b\.salon_id = \$2/, { rows: [citaBase] }],
      [/SELECT bp\.tenant_id FROM salones s JOIN business_profiles bp/, { rows: [{ tenant_id: 'tenant-1' }] }],
      [/UPDATE bookings SET payment_status = 'paid', estado = 'COMPLETADA'/, { rows: [{ id: BOOKING_ID, estado: 'COMPLETADA', payment_status: 'paid', completed_at: new Date() }] }],
      [/INSERT INTO caja_movimientos/, { rows: [{
        id: 'mov-1', tipo: 'INGRESO', concepto: 'SERVICIO', monto: '50000.00',
        metodo_pago: 'EFECTIVO', constancia_ref: 'CJ-17-20261216-AB12', fecha_movimiento: new Date(),
      }] }],
    ]);
    const res = resMock();
    await controlador(client).payBookingAtSalon(metodo(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ success: true, booking_id: BOOKING_ID, payment_status: 'paid', estado: 'COMPLETADA' });
    expect(res.body.movimiento).toMatchObject({ tipo: 'INGRESO', concepto: 'SERVICIO', monto: 50000, metodo_pago: 'EFECTIVO' });

    const upd = client.llamadas.find((c) => c.sql.startsWith('UPDATE bookings'));
    expect(upd).toBeTruthy();
    expect(upd.sql).toContain("estado = 'COMPLETADA'");
    expect(upd.sql).toContain('completed_at = COALESCE(completed_at, NOW())');

    const insert = client.llamadas.find((c) => c.sql.startsWith('INSERT INTO caja_movimientos'));
    expect(insert).toBeTruthy();
    // params: [tenant, salon, descripcion, monto, metodo, persona, booking, constancia, registrado_por, key, hash]
    expect(insert.params[0]).toBe('tenant-1');
    expect(insert.params[1]).toBe(SALON_ID);
    expect(insert.params[3]).toBe(50000);
    expect(insert.params[4]).toBe('EFECTIVO');
    expect(insert.params[5]).toBe(ANA_ID);
    expect(insert.params[6]).toBe(BOOKING_ID);
    expect(insert.sql).toContain("'INGRESO', 'SERVICIO'");
  });

  test('si ya estaba pagada no vuelve a tocar la cita ni la caja', async () => {
    const client = clienteFalso([
      [/FROM bookings b LEFT JOIN services s ON s\.id = b\.service_id WHERE b\.id = \$1 AND b\.salon_id = \$2/,
        { rows: [{ ...citaBase, payment_status: 'paid' }] }],
    ]);
    const res = resMock();
    await controlador(client).payBookingAtSalon(metodo(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ success: true, ya_pagada: true });
    expect(client.llamadas.some((c) => c.sql.startsWith('UPDATE bookings'))).toBe(false);
    expect(client.llamadas.some((c) => c.sql.startsWith('INSERT INTO caja_movimientos'))).toBe(false);
  });

  test('rechaza una cita que no se cobra en el salón (payment_mode GATEWAY)', async () => {
    const client = clienteFalso([
      [/FROM bookings b LEFT JOIN services s ON s\.id = b\.service_id WHERE b\.id = \$1 AND b\.salon_id = \$2/,
        { rows: [{ ...citaBase, payment_mode: 'GATEWAY' }] }],
    ]);
    const res = resMock();
    await controlador(client).payBookingAtSalon(metodo(), res);

    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('BOOKING_NOT_AT_SALON');
  });

  test('valida metodo_pago', async () => {
    const client = clienteFalso([]);
    const res = resMock();
    await controlador(client).payBookingAtSalon(metodo({ body: { metodo_pago: 'BITCOIN' } }), res);
    expect(res.statusCode).toBe(400);
  });
});

describe('PUT /api/salon/:salonId/service-professionals', () => {
  test('reemplaza la configuración de servicios del profesional', async () => {
    const client = clienteFalso([
      [/SELECT id, business_profile_id, id_dueno FROM salones WHERE id = \$1/, { rows: [{ id: SALON_ID, business_profile_id: 'bp-1', id_dueno: OWNER_ID }] }],
      [/SELECT 1 FROM \( SELECT CAST\(\$1 AS integer\) AS professional_id/, { rows: [{ '?column?': 1 }] }],
      [/SELECT id FROM services WHERE id = ANY\(\$1::uuid\[\]\) AND is_active = true/, { rows: [{ id: SERVICE_ID }, { id: SERVICE_ID_2 }] }],
      [/DELETE FROM salon_service_professionals/, { rows: [] }],
      [/INSERT INTO salon_service_professionals/, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).putProfessionalServices(
      reqMock({
        salonId: SALON_ID,
        salonMembership: { sub_rol: 'DUEÑO' },
        params: { salonId: String(SALON_ID) },
        body: { professional_id: ANA_ID, service_ids: [SERVICE_ID, SERVICE_ID_2] },
      }),
      res
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ success: true, professional_id: ANA_ID });
    const inserts = client.llamadas.filter((c) => c.sql.startsWith('INSERT INTO salon_service_professionals'));
    expect(inserts).toHaveLength(2);
    expect(inserts[0].params).toEqual([SALON_ID, ANA_ID, SERVICE_ID]);
  });

  test('rechaza servicios que no pertenecen al salón', async () => {
    const ajeno = crypto.randomUUID();
    const client = clienteFalso([
      [/SELECT id, business_profile_id, id_dueno FROM salones WHERE id = \$1/, { rows: [{ id: SALON_ID, business_profile_id: 'bp-1', id_dueno: OWNER_ID }] }],
      [/SELECT 1 FROM \( SELECT CAST\(\$1 AS integer\) AS professional_id/, { rows: [{ '?column?': 1 }] }],
      [/SELECT id FROM services WHERE id = ANY\(\$1::uuid\[\]\) AND is_active = true/, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).putProfessionalServices(
      reqMock({
        salonId: SALON_ID,
        params: { salonId: String(SALON_ID) },
        body: { professional_id: ANA_ID, service_ids: [ajeno] },
      }),
      res
    );

    expect(res.statusCode).toBe(400);
    expect(res.body.missing_service_ids).toEqual([ajeno]);
  });
});
