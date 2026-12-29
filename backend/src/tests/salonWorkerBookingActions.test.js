// backend/src/tests/salonWorkerBookingActions.test.js
//
// Fase 1 (D7 · D8 · D11 · D12) — acciones de la trabajadora del salón sobre
// sus citas, liberación de agenda de "no asistió" y devolución 100% en caja.

'use strict';

// Fase 4: los avisos de cancelación se prueban en salonNotifications.test.js;
// aquí se mockean para no tocar la BD real al cancelar.
jest.mock('../services/salonNotificationsService', () => ({
  notificarCancelacionCita: jest.fn(async () => []),
  notificarAdelanto: jest.fn(async () => []),
  notificarHorarioCambiado: jest.fn(async () => []),
}));

const { crearSalonBookingController } = require('../controllers/salonBookingController');

const SALON_ID = 21;
const SONIA_ID = 64;
const OTRA_ID = 77;
const BOOKING_ID = '11111111-2222-4333-8444-555555555555';

function resMock() {
  const r = { statusCode: 200, body: null };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
}

function reqMock(extra = {}) {
  return {
    user: { id: SONIA_ID, tenant_id: 'tenant-1' },
    appAudience: 'provider',
    params: { salonId: String(SALON_ID), bookingId: BOOKING_ID },
    query: {},
    body: {},
    salonId: SALON_ID,
    salonMembership: { sub_rol: 'EMPLEADO' },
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

function controlador(client) {
  return crearSalonBookingController({
    runAsSystem: async (fn) => fn(client),
    notifyProviderNewBooking: async () => {},
  });
}

const citaBase = {
  id: BOOKING_ID, provider_id: SONIA_ID, salon_id: SALON_ID, business_profile_id: 'bp-1',
  valor_bruto: '70000.00', estado: 'CONFIRMADA', payment_mode: 'AT_SALON',
  payment_status: 'pending_at_salon', service_name: 'Alisado', scheduled_at: new Date(),
};

describe('pay-at-salon — permisos de la trabajadora y estados', () => {
  test('la trabajadora puede cobrar SU propia cita AT_SALON y la deja COMPLETADA', async () => {
    const client = clienteFalso([
      [/FROM bookings b LEFT JOIN services s ON s\.id = b\.service_id WHERE b\.id = \$1 AND b\.salon_id = \$2/, { rows: [{ ...citaBase, provider_id: SONIA_ID }] }],
      [/SELECT bp\.tenant_id FROM salones s JOIN business_profiles bp/, { rows: [{ tenant_id: 'tenant-1' }] }],
      [/UPDATE bookings SET payment_status = 'paid', estado = 'COMPLETADA'/, { rows: [{ id: BOOKING_ID, estado: 'COMPLETADA', payment_status: 'paid', completed_at: new Date() }] }],
      [/INSERT INTO caja_movimientos/, { rows: [{ id: 'mov-1', tipo: 'INGRESO', concepto: 'SERVICIO', monto: '70000.00', metodo_pago: 'EFECTIVO' }] }],
    ]);
    const res = resMock();
    await controlador(client).payBookingAtSalon(reqMock({ body: { metodo_pago: 'EFECTIVO' } }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.estado).toBe('COMPLETADA');
    expect(res.body.movimiento).toMatchObject({ tipo: 'INGRESO', monto: 70000 });
  });

  test('la trabajadora NO puede cobrar la cita de otra persona (403 BOOKING_NOT_OWN)', async () => {
    const client = clienteFalso([
      [/FROM bookings b LEFT JOIN services s ON s\.id = b\.service_id WHERE b\.id = \$1 AND b\.salon_id = \$2/, { rows: [{ ...citaBase, provider_id: OTRA_ID }] }],
    ]);
    const res = resMock();
    await controlador(client).payBookingAtSalon(reqMock(), res);

    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('BOOKING_NOT_OWN');
    expect(client.llamadas.some((c) => c.sql.startsWith('UPDATE bookings'))).toBe(false);
  });

  test('rechaza cobrar una cita marcada NO_ASISTIO', async () => {
    const client = clienteFalso([
      [/FROM bookings b LEFT JOIN services s ON s\.id = b\.service_id WHERE b\.id = \$1 AND b\.salon_id = \$2/, { rows: [{ ...citaBase, estado: 'NO_ASISTIO' }] }],
    ]);
    const res = resMock();
    await controlador(client).payBookingAtSalon(reqMock(), res);

    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('BOOKING_NO_SHOW');
  });
});

describe('walk-in — la trabajadora solo registra citas en sitio para sí misma', () => {
  test('provider_id ajeno → 403 BOOKING_WALKIN_SELF_ONLY sin tocar la base', async () => {
    const client = clienteFalso([]);
    const res = resMock();
    await controlador(client).createWalkInBooking(
      reqMock({ body: { provider_id: OTRA_ID, service_ids: ['aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'] } }),
      res
    );

    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('BOOKING_WALKIN_SELF_ONLY');
    expect(client.llamadas.length).toBe(0);
  });

  test('admin/recepción puede registrar para cualquier profesional (no lo bloquea el guard)', async () => {
    const client = clienteFalso([
      [/FROM usuarios u LEFT JOIN perfiles_prestador/, { rows: [{ id: OTRA_ID, is_active: false, estado_operativo: 'HABILITADO', estatus_verificacion: 'APROBADO' }] }],
    ]);
    const res = resMock();
    await controlador(client).createWalkInBooking(
      reqMock({
        salonMembership: { sub_rol: 'RECEPCIONISTA' },
        body: { provider_id: OTRA_ID, service_ids: ['aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'] },
      }),
      res
    );

    expect(res.body.code).not.toBe('BOOKING_WALKIN_SELF_ONLY');
    expect(client.llamadas.length).toBeGreaterThan(0);
  });
});

describe('cancel-mine', () => {
  test('la trabajadora cancela su cita NO cobrada (libera el tiempo)', async () => {
    const client = clienteFalso([
      [/FROM bookings b LEFT JOIN services s ON s\.id = b\.service_id LEFT JOIN usuarios uc ON uc\.id = b\.client_id.*WHERE b\.id = \$1 AND b\.salon_id = \$2/, { rows: [{ ...citaBase }] }],
      [/UPDATE bookings SET estado = 'CANCELADA'/, { rows: [{ id: BOOKING_ID, estado: 'CANCELADA', cancelado_at: new Date() }] }],
    ]);
    const res = resMock();
    await controlador(client).cancelMySalonBooking(reqMock(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.estado).toBe('CANCELADA');
  });

  test('no puede cancelar su cita ya cobrada (409 BOOKING_ALREADY_PAID)', async () => {
    const client = clienteFalso([
      [/FROM bookings b LEFT JOIN services s ON s\.id = b\.service_id LEFT JOIN usuarios uc ON uc\.id = b\.client_id.*WHERE b\.id = \$1 AND b\.salon_id = \$2/, { rows: [{ ...citaBase, payment_status: 'paid' }] }],
    ]);
    const res = resMock();
    await controlador(client).cancelMySalonBooking(reqMock(), res);

    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('BOOKING_ALREADY_PAID');
    expect(client.llamadas.some((c) => c.sql.startsWith('UPDATE bookings'))).toBe(false);
  });

  test('no puede cancelar la cita de otra persona (403 BOOKING_NOT_OWN)', async () => {
    const client = clienteFalso([
      [/FROM bookings b LEFT JOIN services s ON s\.id = b\.service_id LEFT JOIN usuarios uc ON uc\.id = b\.client_id.*WHERE b\.id = \$1 AND b\.salon_id = \$2/, { rows: [{ ...citaBase, provider_id: OTRA_ID }] }],
    ]);
    const res = resMock();
    await controlador(client).cancelMySalonBooking(reqMock(), res);

    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('BOOKING_NOT_OWN');
  });

  test('recepción puede cancelar una cita ajena no cobrada', async () => {
    const client = clienteFalso([
      [/FROM bookings b LEFT JOIN services s ON s\.id = b\.service_id LEFT JOIN usuarios uc ON uc\.id = b\.client_id.*WHERE b\.id = \$1 AND b\.salon_id = \$2/, { rows: [{ ...citaBase, provider_id: OTRA_ID }] }],
      [/UPDATE bookings SET estado = 'CANCELADA'/, { rows: [{ id: BOOKING_ID, estado: 'CANCELADA', cancelado_at: new Date() }] }],
    ]);
    const res = resMock();
    await controlador(client).cancelMySalonBooking(reqMock({ salonMembership: { sub_rol: 'RECEPCIONISTA' } }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.estado).toBe('CANCELADA');
  });

  test('cita ya cancelada → idempotente 200', async () => {
    const client = clienteFalso([
      [/FROM bookings b LEFT JOIN services s ON s\.id = b\.service_id LEFT JOIN usuarios uc ON uc\.id = b\.client_id.*WHERE b\.id = \$1 AND b\.salon_id = \$2/, { rows: [{ ...citaBase, estado: 'CANCELADA' }] }],
    ]);
    const res = resMock();
    await controlador(client).cancelMySalonBooking(reqMock(), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.ya_cancelada).toBe(true);
  });
});

describe('no-show', () => {
  test('marca NO_ASISTIO una cita ya empezada y avisa que hay que devolver si estaba pagada', async () => {
    const client = clienteFalso([
      [/FROM bookings b WHERE b\.id = \$1 AND b\.salon_id = \$2/, { rows: [{ ...citaBase, payment_status: 'paid', ya_empezo: true }] }],
      [/UPDATE bookings SET estado = 'NO_ASISTIO'/, { rows: [{ id: BOOKING_ID, estado: 'NO_ASISTIO', payment_status: 'paid' }] }],
    ]);
    const res = resMock();
    await controlador(client).markSalonBookingNoShow(reqMock(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ estado: 'NO_ASISTIO', pagada: true, requiere_devolucion: true, puede_devolver: false });
  });

  test('rechaza marcar no-asistió antes de la hora de la cita', async () => {
    const client = clienteFalso([
      [/FROM bookings b WHERE b\.id = \$1 AND b\.salon_id = \$2/, { rows: [{ ...citaBase, ya_empezo: false }] }],
    ]);
    const res = resMock();
    await controlador(client).markSalonBookingNoShow(reqMock(), res);

    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('BOOKING_NOT_STARTED');
  });

  test('no puede marcar la cita de otra persona (403)', async () => {
    const client = clienteFalso([
      [/FROM bookings b WHERE b\.id = \$1 AND b\.salon_id = \$2/, { rows: [{ ...citaBase, provider_id: OTRA_ID, ya_empezo: true }] }],
    ]);
    const res = resMock();
    await controlador(client).markSalonBookingNoShow(reqMock(), res);
    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('BOOKING_NOT_OWN');
  });
});

describe('refund — devolución 100% en caja', () => {
  test('registra GASTO/DEVOLUCION por el monto exacto del ingreso y marca refunded', async () => {
    const client = clienteFalso([
      [/FROM bookings b LEFT JOIN services s ON s\.id = b\.service_id WHERE b\.id = \$1 AND b\.salon_id = \$2/, { rows: [{ ...citaBase, payment_status: 'paid' }] }],
      [/FROM caja_movimientos WHERE booking_id = \$1 AND salon_id = \$2 AND tipo = 'INGRESO' AND concepto = 'SERVICIO'/, { rows: [{ id: 'mov-ing', tenant_id: 'tenant-1', monto: '70000.00', metodo_pago: 'EFECTIVO' }] }],
      [/INSERT INTO caja_movimientos/, { rows: [{ id: 'mov-dev', tipo: 'GASTO', concepto: 'DEVOLUCION', monto: '70000.00', metodo_pago: 'EFECTIVO', constancia_ref: 'CJ-21-X', fecha_movimiento: new Date() }] }],
      [/UPDATE bookings SET payment_status = 'refunded'/, { rows: [{ id: BOOKING_ID, payment_status: 'refunded', devuelto_en: new Date() }] }],
    ]);
    const res = resMock();
    await controlador(client).refundSalonBooking(reqMock({ salonMembership: { sub_rol: 'DUEÑO' } }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ payment_status: 'refunded', monto: 70000 });
    expect(res.body.movimiento).toMatchObject({ tipo: 'GASTO', concepto: 'DEVOLUCION', monto: 70000 });

    const ins = client.llamadas.find((c) => c.sql.startsWith('INSERT INTO caja_movimientos'));
    expect(ins.sql).toContain("'GASTO', 'DEVOLUCION'");
    expect(ins.params[3]).toBe(70000); // monto = 100% del ingreso (D12)
    expect(ins.params[6]).toBe(BOOKING_ID);
    expect(ins.params[9]).toBe(`booking-${BOOKING_ID}-refund`);
  });

  test('ya devuelta → idempotente (no vuelve a insertar ni actualizar)', async () => {
    const client = clienteFalso([
      [/FROM bookings b LEFT JOIN services s ON s\.id = b\.service_id WHERE b\.id = \$1 AND b\.salon_id = \$2/, { rows: [{ ...citaBase, payment_status: 'refunded' }] }],
    ]);
    const res = resMock();
    await controlador(client).refundSalonBooking(reqMock({ salonMembership: { sub_rol: 'DUEÑO' } }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.ya_devuelta).toBe(true);
    expect(client.llamadas.some((c) => c.sql.startsWith('INSERT') || c.sql.startsWith('UPDATE'))).toBe(false);
  });

  test('cita no cobrada → 409 BOOKING_NOT_PAID', async () => {
    const client = clienteFalso([
      [/FROM bookings b LEFT JOIN services s ON s\.id = b\.service_id WHERE b\.id = \$1 AND b\.salon_id = \$2/, { rows: [{ ...citaBase, payment_status: 'pending_at_salon' }] }],
    ]);
    const res = resMock();
    await controlador(client).refundSalonBooking(reqMock({ salonMembership: { sub_rol: 'DUEÑO' } }), res);

    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('BOOKING_NOT_PAID');
  });

  test('pagada sin ingreso en caja → 409 BOOKING_PAYMENT_WITHOUT_CAJA', async () => {
    const client = clienteFalso([
      [/FROM bookings b LEFT JOIN services s ON s\.id = b\.service_id WHERE b\.id = \$1 AND b\.salon_id = \$2/, { rows: [{ ...citaBase, payment_status: 'paid' }] }],
      [/FROM caja_movimientos WHERE booking_id = \$1 AND salon_id = \$2/, { rows: [] }],
    ]);
    const res = resMock();
    await controlador(client).refundSalonBooking(reqMock({ salonMembership: { sub_rol: 'DUEÑO' } }), res);

    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('BOOKING_PAYMENT_WITHOUT_CAJA');
  });

  test('cita GATEWAY → 409 BOOKING_NOT_AT_SALON', async () => {
    const client = clienteFalso([
      [/FROM bookings b LEFT JOIN services s ON s\.id = b\.service_id WHERE b\.id = \$1 AND b\.salon_id = \$2/, { rows: [{ ...citaBase, payment_mode: 'GATEWAY', payment_status: 'paid' }] }],
    ]);
    const res = resMock();
    await controlador(client).refundSalonBooking(reqMock({ salonMembership: { sub_rol: 'ADMINISTRADOR' } }), res);

    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('BOOKING_NOT_AT_SALON');
  });
});
