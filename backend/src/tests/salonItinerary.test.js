// backend/src/tests/salonItinerary.test.js
//
// Fase A · D13 — Itinerario multi-profesional: encadenado automático,
// atomicidad ante un profesional sin agenda y reflexión por cita.

'use strict';

jest.mock('../services/salonNotificationsService', () => ({
  notificarCancelacionCita: jest.fn(async () => []),
  notificarAdelanto: jest.fn(async () => []),
  notificarHorarioCambiado: jest.fn(async () => []),
}));

const { crearSalonBookingController } = require('../controllers/salonBookingController');
const { normalizarItemsItinerario, encontrarHueco } = require('../utils/itineraryPlanner');

const SALON_ID = 21;
const CLIENT_ID = 999;
const SVC_BALAYAGE = 'b5424276-032c-4844-ad68-cc33f3e41e2b';
const SVC_BASE = 'f13ba2e2-8f36-4891-9a9e-8d08ac64023e';
const SVC_MANI = '3743689b-cd85-461e-9caa-9f9a1d56b0dd';

function resMock() {
  const r = { statusCode: 200, body: null };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
}

function fechaFutura() {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 7);
  return `${d.toISOString().slice(0, 10)}`;
}

const DIA_ABIERTO = { open: true, start: '08:00', end: '18:00' };
const TODO_ABIERTO = {
  lunes: DIA_ABIERTO, martes: DIA_ABIERTO, miercoles: DIA_ABIERTO, jueves: DIA_ABIERTO,
  viernes: DIA_ABIERTO, sabado: DIA_ABIERTO, domingo: DIA_ABIERTO,
};

function clienteItinerario({ workerSched = [], extra } = {}) {
  const inserts = [];
  const client = {
    query: async (sql, params = []) => {
      const s = String(sql).replace(/\s+/g, ' ').trim();
      if (/FROM salones s JOIN usuarios u ON/.test(s)) {
        return { rows: [
          { id: 152, nombre: 'Adrian Romero', foto_url: null, usuario_activo: true, estado_operativo: 'HABILITADO', estatus_verificacion: null, business_name: null, es_dueno: true },
          { id: 64, nombre: 'Sonia Herrera', foto_url: null, usuario_activo: true, estado_operativo: 'HABILITADO', estatus_verificacion: 'APROBADO', business_name: null, es_dueno: false },
          { id: 201, nombre: 'Martha Rincon', foto_url: null, usuario_activo: true, estado_operativo: 'HABILITADO', estatus_verificacion: 'APROBADO', business_name: null, es_dueno: false },
        ] };
      }
      if (/FROM salones s LEFT JOIN business_profiles bp/.test(s) && /horario_atencion/.test(s)) {
        return { rows: [{
          id: SALON_ID, id_dueno: 152, nombre_salon: 'salon prueba adrian', direccion: 'Calle 1', ciudad: 'Bogotá',
          business_profile_id: 'bp-21', horario_atencion: TODO_ABIERTO, location_enabled: true, location_public: true,
          bp_provider_id: 152, plan_saas: 'FREEMIUM',
        }] };
      }
      if (/SELECT id, provider_id, business_profile_id, salon_id, name, price, duration_minutes, category FROM services/.test(s)) {
        return { rows: [
          { id: SVC_BALAYAGE, provider_id: 152, business_profile_id: 'bp-21', salon_id: String(SALON_ID), name: 'Balayage Cenizo + Hidratación', price: '30000.00', duration_minutes: 60, category: null },
          { id: SVC_BASE, provider_id: 152, business_profile_id: 'bp-21', salon_id: String(SALON_ID), name: 'Base Rubber (nivelación)', price: '30000.00', duration_minutes: 60, category: null },
          { id: SVC_MANI, provider_id: 152, business_profile_id: 'bp-21', salon_id: String(SALON_ID), name: 'Manicure tradicional', price: '30000.00', duration_minutes: 60, category: null },
        ] };
      }
      if (/SELECT service_id, professional_id, activo FROM salon_service_professionals/.test(s)) {
        return { rows: [
          { service_id: SVC_BALAYAGE, professional_id: 152, activo: true },
          { service_id: SVC_BALAYAGE, professional_id: 201, activo: true },
          { service_id: SVC_BASE, professional_id: 64, activo: true },
          { service_id: SVC_BASE, professional_id: 201, activo: true },
          { service_id: SVC_MANI, professional_id: 64, activo: true },
          { service_id: SVC_MANI, professional_id: 201, activo: true },
        ] };
      }
      if (/FROM salon_worker_horarios WHERE salon_id/.test(s)) return { rows: workerSched };
      if (/FROM perfiles_prestador WHERE id = ANY/.test(s)) return { rows: [] };
      if (/FROM bookings b LEFT JOIN services s ON s\.id = b\.service_id WHERE b\.provider_id = ANY/.test(s)) {
        return { rows: (extra && extra.ocupados) || [] };
      }
      if (/pg_advisory_xact_lock/.test(s)) return { rows: [] };
      if (/group_id' IS NOT NULL/.test(s)) return { rows: [] };
      if (/SELECT responsable_iva, tarifa_iva FROM usuarios/.test(s)) return { rows: [{ responsable_iva: false, tarifa_iva: 0 }] };
      if (/INSERT INTO bookings/.test(s)) {
        inserts.push(params);
        return { rows: [{ id: params[0], scheduled_at: params[6], estado: 'CONFIRMADA', payment_status: 'pending_at_salon', payment_mode: 'AT_SALON', valor_bruto: params[7], pin_verificacion: params[13] }] };
      }
      if (extra && extra.query) return extra.query(s, params);
      return { rows: [] };
    },
    inserts,
  };
  return client;
}

function controlador(client) {
  const notificados = [];
  const ctrl = crearSalonBookingController({
    runAsSystem: async (fn) => fn(client),
    notifyProviderNewBooking: async (pid) => { notificados.push(pid); },
  });
  return { ctrl, notificados };
}

describe('itineraryPlanner (puro)', () => {
  test('normaliza items: acepta "any" y rechaza duplicados/formato', () => {
    const ok = normalizarItemsItinerario([
      { service_id: SVC_BASE, professional_id: 201 },
      { service_id: SVC_MANI, professional_id: 'any' },
    ]);
    expect(ok.ok).toBe(true);
    expect(ok.items[0].requestedProfessionalId).toBe(201);
    expect(ok.items[1].requestedProfessionalId).toBeNull();
    expect(normalizarItemsItinerario([{ service_id: SVC_BASE }, { service_id: SVC_BASE }]).ok).toBe(false);
    expect(normalizarItemsItinerario([{ service_id: 'malo' }]).ok).toBe(false);
    expect(normalizarItemsItinerario([]).ok).toBe(false);
  });

  test('encontrarHueco salta una cita ocupada y no ofrece huecos fuera de la ventana', () => {
    const base = Date.parse('2026-12-31T15:00:00.000Z');
    const windows = [{ startMs: base, endMs: base + 3 * 3600000 }];
    const busy = [{ startMs: base + 3600000, endMs: base + 2 * 3600000 }];
    const hueco = encontrarHueco({ durationMinutes: 60, windows, busy, desdeMs: base + 3600000 });
    expect(hueco.startMs).toBe(base + 2 * 3600000);
    expect(hueco.endMs).toBe(base + 3 * 3600000);
    expect(encontrarHueco({ durationMinutes: 60, windows: [], busy, desdeMs: base })).toBeNull();
    expect(encontrarHueco({ durationMinutes: 90, windows, busy, desdeMs: base + 2 * 3600000 })).toBeNull();
  });
});

describe('createSalonItineraryBooking (D13)', () => {
  test('crea 3 citas encadenadas, una por profesional, con su propio valor y un PIN', async () => {
    const client = clienteItinerario();
    const { ctrl, notificados } = controlador(client);
    const fecha = fechaFutura();
    const res = resMock();
    await ctrl.createSalonBooking({
      user: { id: CLIENT_ID },
      appAudience: 'client',
      body: {
        salon_id: String(SALON_ID),
        scheduled_at: `${fecha}T20:00:00.000Z`, // 15:00 en Colombia
        items: [
          { service_id: SVC_BALAYAGE, professional_id: 152 },
          { service_id: SVC_BASE, professional_id: 201 },
          { service_id: SVC_MANI, professional_id: 64 },
        ],
      },
    }, res);

    expect(res.body.success).toBe(true);
    expect(res.body.total).toBe(90000);
    expect(client.inserts).toHaveLength(3);
    // 15:00, 16:00 y 17:00 Colombia (20:00, 21:00, 22:00 UTC)
    expect(client.inserts.map((p) => new Date(p[6]).toISOString())).toEqual([
      `${fecha}T20:00:00.000Z`, `${fecha}T21:00:00.000Z`, `${fecha}T22:00:00.000Z`,
    ]);
    expect(client.inserts.map((p) => p[2])).toEqual([152, 201, 64]);
    expect(client.inserts.map((p) => Number(p[7]))).toEqual([30000, 30000, 30000]);
    const metas = client.inserts.map((p) => JSON.parse(p[14]));
    expect(metas[0].is_primary).toBe(true);
    expect(metas[1].group_id).toBe(metas[0].group_id);
    expect(metas[2].group_position).toBe(2);
    expect(new Set(client.inserts.map((p) => p[13])).size).toBe(1); // PIN compartido
    expect(notificados).toEqual(expect.arrayContaining([152, 201, 64]));
  });

  test('un profesional sin agenda ese día → 409 con item_idx/razón y NO crea ninguna cita', async () => {
    const cerrado = {
      lunes: { open: false }, martes: { open: false }, miercoles: { open: false },
      jueves: { open: false }, viernes: { open: false }, sabado: { open: false }, domingo: { open: false },
    };
    const client = clienteItinerario({ workerSched: [{ user_id: 201, weekly_schedule: cerrado }] });
    const { ctrl } = controlador(client);
    const res = resMock();
    await ctrl.createSalonBooking({
      user: { id: CLIENT_ID },
      appAudience: 'client',
      body: {
        salon_id: String(SALON_ID),
        scheduled_at: `${fechaFutura()}T20:00:00.000Z`,
        items: [
          { service_id: SVC_BALAYAGE, professional_id: 152 },
          { service_id: SVC_BASE, professional_id: 201 },
          { service_id: SVC_MANI, professional_id: 64 },
        ],
      },
    }, res);

    expect(res.statusCode).toBe(409);
    expect(res.body).toMatchObject({
      success: false, code: 'ITINERARY_SLOT_UNAVAILABLE', item_idx: 1,
      service_id: SVC_BASE, professional_id: 201, reason: 'SIN_AGENDA',
    });
    expect(res.body.error).toContain('Martha Rincon');
    expect(client.inserts).toHaveLength(0);
  });
});
