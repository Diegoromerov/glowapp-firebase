// backend/src/tests/salonWorkerSchedule.test.js
//
// Fase 2 — T2.1 (horario_atencion obligatorio) y T2.2 (horario por salón de la
// trabajadora). Prueba utilidades puras + endpoints GET/PUT /me/schedule.

'use strict';

jest.mock('../config/db', () => ({ pool: {}, systemPool: {} }));
jest.mock('../config/tenantRouting', () => ({
  runAsSystem: async (_deps, fn) => fn(global.__salonScheduleClient),
}));

const {
  normalizarHorarioSalon,
  validarContencionHorario,
  diaScheduleDesdeHorario,
  horarioSalonDesdeWeeklySchedule,
  resolverHorarioInicialSalon,
  defaultHorarioAtencion,
} = require('../utils/salonSchedule');
const salonScheduleController = require('../controllers/salonScheduleController');
const { validateSchedule } = require('../controllers/salonProfileController');

const SALON_ID = 21;
const SONIA_ID = 64;

const SALON_HORARIO = {
  lunes: { open: true, start: '08:00', end: '18:00' },
  martes: { open: true, start: '08:00', end: '18:00' },
  miercoles: { open: true, start: '08:00', end: '18:00' },
  jueves: { open: true, start: '08:00', end: '18:00' },
  viernes: { open: true, start: '08:00', end: '18:00' },
  sabado: { open: true, start: '08:00', end: '18:00' },
  domingo: { open: false },
};

function resMock() {
  const r = { statusCode: 200, body: null };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
}

function reqMock(extra = {}) {
  return {
    user: { id: SONIA_ID },
    salonId: SALON_ID,
    params: { salonId: String(SALON_ID) },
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

function reglasBase({ salonHorario = SALON_HORARIO, workerRows = [] } = {}) {
  return [
    [/FROM salones s JOIN business_profiles bp ON bp\.id = s\.business_profile_id WHERE s\.id = \$1/,
      { rows: [{ id: SALON_ID, horario_atencion: salonHorario, tenant_id: 'tenant-1' }] }],
    [/FROM salon_worker_horarios WHERE salon_id = \$1 AND user_id = \$2/, { rows: workerRows }],
    [/INSERT INTO salon_worker_horarios/, { rows: [] }],
    [/^UPDATE salon_worker_horarios/, { rows: [] }],
  ];
}

describe('utils salonSchedule', () => {
  test('normalizarHorarioSalon valida y normaliza el horario del salón', () => {
    const ok = normalizarHorarioSalon(SALON_HORARIO);
    expect(ok.ok).toBe(true);
    expect(ok.horario.domingo).toEqual({ open: false });
    expect(ok.horario.lunes).toEqual({ open: true, start: '08:00', end: '18:00' });
  });

  test('rechaza horario nulo, vacío, sin días abiertos o con horas inválidas', () => {
    expect(normalizarHorarioSalon(null).ok).toBe(false);
    expect(normalizarHorarioSalon({}).ok).toBe(false);
    expect(normalizarHorarioSalon({ lunes: { open: false } }).ok).toBe(false);
    expect(normalizarHorarioSalon({ lunes: { open: true, start: '18:00', end: '08:00' } }).ok).toBe(false);
    expect(normalizarHorarioSalon({ lunes: { open: true, start: '8:00', end: '18:00' } }).ok).toBe(false);
  });

  test('validateSchedule del perfil del salón vuelve obligatorio el horario (D10.1)', () => {
    expect(() => validateSchedule(null)).toThrow(/horario/i);
    expect(() => validateSchedule({})).toThrow(/horario/i);
    expect(validateSchedule(SALON_HORARIO)).toMatchObject({ lunes: { open: true, start: '08:00', end: '18:00' } });
  });

  test('contención: el horario de la trabajadora solo puede acotarse dentro del salón', () => {
    const acotado = {
      lunes: { open: true, start: '09:00', end: '13:00' },
      martes: { open: false },
      miercoles: { open: false },
      jueves: { open: false },
      viernes: { open: false },
      sabado: { open: false },
      domingo: { open: false },
    };
    expect(validarContencionHorario(acotado, SALON_HORARIO).ok).toBe(true);

    const fuera = { ...acotado, lunes: { open: true, start: '07:00', end: '13:00' } };
    const r = validarContencionHorario(fuera, SALON_HORARIO);
    expect(r.ok).toBe(false);
    expect(r.code).toBe('SCHEDULE_OUTSIDE_SALON_HOURS');

    const enDiaCerrado = { ...acotado, domingo: { open: true, start: '09:00', end: '12:00' } };
    expect(validarContencionHorario(enDiaCerrado, SALON_HORARIO).code).toBe('SCHEDULE_OUTSIDE_SALON_HOURS');

    const todoCerrado = Object.fromEntries(Object.keys(SALON_HORARIO).map((d) => [d, { open: false }]));
    expect(validarContencionHorario(todoCerrado, SALON_HORARIO).ok).toBe(false);
  });

  test('diaScheduleDesdeHorario convierte a horas enteras del motor de slots', () => {
    // 2026-12-29 es martes.
    const martes = { ...SALON_HORARIO, martes: { open: true, start: '09:30', end: '18:30' } };
    expect(diaScheduleDesdeHorario(martes, '2026-12-29')).toEqual({ isActive: true, startHour: 10, endHour: 18 });
    // 2026-12-27 es domingo (cerrado).
    expect(diaScheduleDesdeHorario(SALON_HORARIO, '2026-12-27')).toEqual({ isActive: false });
  });

  test('horarioSalonDesdeWeeklySchedule convierte el weekly_schedule del dueño', () => {
    const salon = horarioSalonDesdeWeeklySchedule({
      lunes: { activo: true, inicio: 9, fin: 19 },
      domingo: { activo: false },
    });
    expect(salon.lunes).toEqual({ open: true, start: '09:00', end: '19:00' });
    expect(salon.domingo).toEqual({ open: false });
    expect(salon.martes).toEqual({ open: false });
    expect(horarioSalonDesdeWeeklySchedule(null)).toBeNull();
  });

  test('resolverHorarioInicialSalon: body → dueño → default L–S 08-18', () => {
    const delBody = resolverHorarioInicialSalon({ horario_atencion: SALON_HORARIO });
    expect(delBody.origen).toBe('body');

    const bad = resolverHorarioInicialSalon({ horario_atencion: { lunes: { open: true, start: 'x', end: '18:00' } } });
    expect(bad.ok).toBe(false);

    const delDueno = resolverHorarioInicialSalon({
      weekly_schedule_dueno: { lunes: { activo: true, inicio: 8, fin: 17 }, domingo: { activo: false } },
    });
    expect(delDueno.origen).toBe('dueno');
    expect(delDueno.horario.lunes).toEqual({ open: true, start: '08:00', end: '17:00' });

    const def = resolverHorarioInicialSalon({});
    expect(def.origen).toBe('default');
    expect(def.horario).toEqual(defaultHorarioAtencion());
    expect(def.horario.sabado).toEqual({ open: true, start: '08:00', end: '18:00' });
    expect(def.horario.domingo).toEqual({ open: false });
  });
});

describe('GET /api/salon/:salonId/me/schedule', () => {
  test('sin fila propia devuelve el horario del salón como precargado', async () => {
    global.__salonScheduleClient = clienteFalso(reglasBase());
    const res = resMock();
    await salonScheduleController.getMySchedule(reqMock(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ success: true, personalizado: false });
    expect(res.body.horario).toEqual(SALON_HORARIO);
    expect(res.body.horario_salon).toEqual(SALON_HORARIO);
  });

  test('con fila propia devuelve su horario personalizado', async () => {
    const propio = { ...SALON_HORARIO, lunes: { open: true, start: '10:00', end: '14:00' } };
    global.__salonScheduleClient = clienteFalso(reglasBase({
      workerRows: [{ weekly_schedule: propio, actualizado_en: new Date('2026-12-29T05:00:00Z') }],
    }));
    const res = resMock();
    await salonScheduleController.getMySchedule(reqMock(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.personalizado).toBe(true);
    expect(res.body.horario.lunes).toEqual({ open: true, start: '10:00', end: '14:00' });
  });
});

describe('PUT /api/salon/:salonId/me/schedule', () => {
  test('guarda un horario acotado dentro del horario del salón', async () => {
    const client = clienteFalso(reglasBase());
    global.__salonScheduleClient = client;
    const res = resMock();
    const body = { ...SALON_HORARIO, lunes: { open: true, start: '09:00', end: '13:00' } };
    await salonScheduleController.putMySchedule(reqMock({ body }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ success: true, personalizado: true });
    expect(res.body.horario.lunes).toEqual({ open: true, start: '09:00', end: '13:00' });
    const ins = client.llamadas.find((c) => c.sql.startsWith('INSERT INTO salon_worker_horarios'));
    expect(ins).toBeTruthy();
    expect(ins.params[0]).toBe('tenant-1');
    expect(ins.params[1]).toBe(SALON_ID);
    expect(ins.params[2]).toBe(SONIA_ID);
    expect(JSON.parse(ins.params[3]).lunes).toEqual({ open: true, start: '09:00', end: '13:00' });
    expect(ins.sql).toContain('ON CONFLICT (salon_id, user_id)');
  });

  test('rechaza un horario fuera del horario del salón (400 SCHEDULE_OUTSIDE_SALON_HOURS) y no guarda', async () => {
    const client = clienteFalso(reglasBase());
    global.__salonScheduleClient = client;
    const res = resMock();
    const body = { ...SALON_HORARIO, lunes: { open: true, start: '06:00', end: '20:00' } };
    await salonScheduleController.putMySchedule(reqMock({ body }), res);

    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('SCHEDULE_OUTSIDE_SALON_HOURS');
    expect(res.body.dia).toBe('lunes');
    expect(client.llamadas.some((c) => c.sql.startsWith('INSERT'))).toBe(false);
  });

  test('rechaza abrir un día en que el salón no atiende', async () => {
    const client = clienteFalso(reglasBase());
    global.__salonScheduleClient = client;
    const res = resMock();
    const body = { ...SALON_HORARIO, domingo: { open: true, start: '09:00', end: '13:00' } };
    await salonScheduleController.putMySchedule(reqMock({ body }), res);

    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('SCHEDULE_OUTSIDE_SALON_HOURS');
    expect(res.body.dia).toBe('domingo');
  });

  test('rechaza body sin formato de horario', async () => {
    global.__salonScheduleClient = clienteFalso(reglasBase());
    const res = resMock();
    await salonScheduleController.putMySchedule(reqMock({ body: { horario: 'mañana' } }), res);
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('SCHEDULE_INVALID');
  });

  test('salón inexistente → 404', async () => {
    global.__salonScheduleClient = clienteFalso([
      [/FROM salones s JOIN business_profiles bp/, { rows: [] }],
    ]);
    const res = resMock();
    await salonScheduleController.getMySchedule(reqMock(), res);
    expect(res.statusCode).toBe(404);
    expect(res.body.code).toBe('SALON_NOT_FOUND');
  });
});
