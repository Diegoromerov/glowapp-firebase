// backend/src/tests/auraCopilotSalon.test.js
// Herramientas del Co-Pilot IA: lecturas completas del salón y propuestas de
// acción (propose_salon_action). Cliente pg falso; runAsSystem interceptado.

'use strict';

jest.mock('../config/db', () => ({
  pool: { query: jest.fn(), connect: jest.fn() },
  systemPool: { connect: jest.fn() },
}));

jest.mock('../services/usageMeteringService', () => ({
  consumeAuraBusinessQuery: jest.fn(async () => ({ allowed: true, plan: 'FREE_TRIAL', limit: 100, current: 1, remaining: 99 })),
  withBusinessComplianceRead: jest.fn(async (_u, fn) => fn()),
  getPlanLimits: jest.fn(() => ({ TEAM_SEATS: 3, SITES: 1, AURA_QUERIES: 100, DIRECT_BOOKINGS: 50 })),
}));

const tenantRouting = require('../config/tenantRouting');

const fakePg = { llamadas: [] };
fakePg.query = async (sql, params = []) => {
  const limpio = String(sql).replace(/\s+/g, ' ').trim();
  fakePg.llamadas.push({ sql: limpio, params });
  for (const [re, valor] of fakePg._rutas || []) {
    if (re.test(limpio)) return typeof valor === 'function' ? valor(params, limpio) : valor;
  }
  return { rows: [] };
};

// auraToolExecutor desestructura runAsSystem al requerirse: se reemplaza antes.
// (Función normal, no jest.fn: la config de jest resetea mocks entre pruebas.)
tenantRouting.runAsSystem = async (_deps, fn) => fn(fakePg);

const { executeAuraTool, AURA_TOOLS_DEFINITIONS } = require('../services/auraToolExecutor');
const salonAction = require('../services/salonActionService');
const salonData = require('../services/salonDataService');

const CTX_QUERY = /FROM salones s LEFT JOIN business_profiles bp ON bp\.id = s\.business_profile_id WHERE \(\$1::text IS NOT NULL/;
const MEMBRESIA_QUERY = /FROM memberships WHERE business_profile_id = \$1 AND user_id = \$2 AND status = 'ACTIVE'/;
const TRABAJADORES_QUERY = /SELECT m\.user_id, COALESCE\(NULLIF\(u\.nombre, ''\), u\.email\) AS nombre, u\.email, m\.role/;
const BUSCAR_TRABAJADOR_QUERY = /SELECT m\.user_id, COALESCE\(NULLIF\(u\.nombre, ''\), u\.email\) AS nombre FROM memberships m LEFT JOIN usuarios u ON u\.id = m\.user_id WHERE m\.business_profile_id = \$1 AND m\.status = 'ACTIVE' ORDER BY m\.user_id/;
const SERVICIOS_BUSCAR_QUERY = /SELECT id::text AS id, name, price, duration_minutes FROM services WHERE is_active = true/;

const SALON_ROW = {
  salon_id: 21,
  nombre_salon: 'salon prueba adrian',
  direccion: 'Calle 21',
  ciudad: 'Bogotá',
  telefono: null,
  business_profile_id: 'salon-21',
  id_dueno: 152,
  horario_atencion: null,
  tenant_id: 'tenant-21',
  plan_saas: 'FREE_TRIAL',
  periodo_liquidacion: null,
};

function rutasBase(subRol = 'DUEÑO') {
  fakePg._rutas = [
    [CTX_QUERY, { rows: [SALON_ROW] }],
    [MEMBRESIA_QUERY, { rows: [{ user_id: 152, role: subRol === 'EMPLEADO' ? 'MEMBER' : 'OWNER', sub_rol: subRol, comision_porcentaje: 100, recibe_pagos: true }] }],
    [TRABAJADORES_QUERY, { rows: [
      { user_id: 152, nombre: 'Adrian Romero', email: 'a@x.co', role: 'OWNER', sub_rol: 'DUEÑO', comision_porcentaje: null, recibe_pagos: true, servicios: ['Balayage Cenizo + Hidratación'] },
      { user_id: 64, nombre: 'Sonia Herrera', email: 's@x.co', role: 'MEMBER', sub_rol: 'EMPLEADO', comision_porcentaje: '50.00', recibe_pagos: false, servicios: ['Manicure tradicional', 'Soft Gel (sistema press-on en gel)'] },
    ] }],
    [BUSCAR_TRABAJADOR_QUERY, { rows: [
      { user_id: 152, nombre: 'Adrian Romero' },
      { user_id: 64, nombre: 'Sonia Herrera' },
    ] }],
    [SERVICIOS_BUSCAR_QUERY, { rows: [
      { id: '3743689b-cd85-461e-9caa-9f9a1d56b0dd', name: 'Manicure tradicional', price: '36000.00', duration_minutes: 35 },
      { id: 'ea60b2ce-0eef-45fc-96aa-365fe1bfc8ca', name: 'Soft Gel (sistema press-on en gel)', price: '80000.00', duration_minutes: 120 },
    ] }],
    [/INSERT INTO salon_aura_actions/, { rows: [] }],
  ];
}

describe('Aura Co-Pilot · definiciones de herramientas', () => {
  test('incluye las 9 lecturas del salón y propose_salon_action', () => {
    const names = AURA_TOOLS_DEFINITIONS.map((t) => t.function.name);
    for (const n of [
      'get_salon_overview', 'get_salon_workers', 'get_salon_services', 'get_salon_agenda',
      'get_salon_cash', 'get_salon_inventory', 'get_salon_clients', 'get_salon_plan',
      'get_salon_payouts', 'propose_salon_action',
    ]) {
      expect(names).toContain(n);
    }
  });
});

describe('Aura Co-Pilot · lecturas del salón', () => {
  beforeEach(() => {
    fakePg.llamadas = [];
    rutasBase('DUEÑO');
  });

  test('get_salon_workers devuelve el equipo real con nombres y servicios', async () => {
    const r = await executeAuraTool('get_salon_workers', {}, 152, 'SALON', 'salon-21');
    expect(r.status).toBe('success');
    expect(r.total).toBe(2);
    expect(r.trabajadores.map((w) => w.nombre)).toEqual(['Adrian Romero', 'Sonia Herrera']);
    expect(r.trabajadores[1]).toMatchObject({ rol: 'EMPLEADO', comision_porcentaje: 50 });
    expect(r.trabajadores[1].servicios).toContain('Soft Gel (sistema press-on en gel)');
  });

  test('get_salon_cash: un empleado no puede ver la caja', async () => {
    rutasBase('EMPLEADO');
    const r = await executeAuraTool('get_salon_cash', { period: 'hoy' }, 152, 'SALON', 'salon-21');
    expect(r.status).toBe('forbidden');
    expect(r.message).toContain('no puede consultar la caja');
  });

  test('obtenerAgenda expone fecha y hora en Colombia (no UTC)', async () => {
    fakePg._rutas = [
      [/FROM bookings b LEFT JOIN services s ON s\.id = b\.service_id/, { rows: [{
        id: 'b-1', scheduled_at: new Date('2026-12-23T19:00:00.000Z'), estado: 'CONFIRMADA',
        payment_status: 'paid', cliente: 'Laura', profesional: 'Sonia Herrera',
        servicio: 'Manicure tradicional', valor_bruto: '36000.00', provider_id: 64,
      }] }],
    ];
    const agenda = await salonData.obtenerAgenda(fakePg, { salonId: 21 }, 'manana');
    expect(agenda.total).toBe(1);
    expect(agenda.citas[0]).toMatchObject({ fecha: '2026-12-23', hora: '14:00', servicio: 'Manicure tradicional' });
  });
});

describe('Aura Co-Pilot · propose_salon_action', () => {
  beforeEach(() => {
    fakePg.llamadas = [];
    rutasBase('DUEÑO');
  });

  test('agendar_cita: valida y crea la propuesta con fecha/hora convertidas a UTC', async () => {
    const manana = new Date(Date.UTC(
      new Date(Date.now() - 5 * 3600 * 1000).getUTCFullYear(),
      new Date(Date.now() - 5 * 3600 * 1000).getUTCMonth(),
      new Date(Date.now() - 5 * 3600 * 1000).getUTCDate() + 1,
    )).toISOString().slice(0, 10);
    const r = await executeAuraTool('propose_salon_action', {
      action: 'agendar_cita',
      parameters: {
        worker_name: 'Sonia',
        service_name: 'Manicure tradicional',
        fecha: manana,
        hora: '14:00',
        client_name: 'Laura Gómez',
      },
    }, 152, 'SALON', 'salon-21');

    expect(r.status).toBe('propuesta');
    expect(r.token).toBeTruthy();
    expect(r.resumen.join(' ')).toContain(`${manana} 14:00`);
    expect(r.resumen.join(' ')).toContain('Sonia Herrera');
    expect(r.instrucciones).toContain(`[[AURA_PROPUESTA:${r.token}]]`);

    const ins = fakePg.llamadas.find((c) => c.sql.startsWith('INSERT INTO salon_aura_actions'));
    expect(ins).toBeTruthy();
    const pars = JSON.parse(ins.params[5]);
    expect(pars).toMatchObject({
      provider_id: 64,
      service_nombre: 'Manicure tradicional',
      fecha: manana,
      hora: '14:00',
      scheduled_at: `${manana}T19:00:00.000Z`,
      client_name: 'Laura Gómez',
    });
  });

  test('agendar_cita: fecha en el pasado se rechaza', async () => {
    const r = await executeAuraTool('propose_salon_action', {
      action: 'agendar_cita',
      parameters: { worker_name: 'Sonia', service_name: 'Manicure tradicional', fecha: '2020-01-01', hora: '10:00' },
    }, 152, 'SALON', 'salon-21');
    expect(r.status).toBe('error');
    expect(r.message).toContain('futura');
  });

  test('adelanto: un empleado no puede proponerlo', async () => {
    rutasBase('EMPLEADO');
    const r = await executeAuraTool('propose_salon_action', {
      action: 'adelanto',
      parameters: { worker_name: 'Sonia', monto: 50000, metodo_pago: 'EFECTIVO' },
    }, 152, 'SALON', 'salon-21');
    expect(r.status).toBe('error');
    expect(r.message).toContain('rol');
  });

  test('caja_movimiento: monto inválido se rechaza', async () => {
    const r = await executeAuraTool('propose_salon_action', {
      action: 'caja_movimiento',
      parameters: { tipo: 'INGRESO', concepto: 'SERVICIO', monto: 0 },
    }, 152, 'SALON', 'salon-21');
    expect(r.status).toBe('error');
    expect(r.message).toContain('monto');
  });

  test('agendar_cita: servicio ambiguo ("manicure") devuelve las opciones en vez de elegir al azar', async () => {
    rutasBase('DUEÑO');
    fakePg._rutas = [
      [SERVICIOS_BUSCAR_QUERY, { rows: [
        { id: 'svc-semi', name: 'Manicure semipermanente', price: '70000.00', duration_minutes: 90 },
        { id: 'svc-trad', name: 'Manicure tradicional', price: '36000.00', duration_minutes: 35 },
      ] }],
      ...fakePg._rutas,
    ];
    const manana = new Date(Date.now() - 5 * 3600 * 1000 + 86400000).toISOString().slice(0, 10);
    const r = await executeAuraTool('propose_salon_action', {
      action: 'agendar_cita',
      worker_name: 'Sonia',
      service_name: 'manicure',
      fecha: manana,
      hora: '10:00',
    }, 152, 'SALON', 'salon-21');
    expect(r.status).toBe('error');
    expect(r.message).toContain('Hay varios servicios que coinciden');
    expect(r.message).toContain('Manicure semipermanente');
    expect(r.message).toContain('Manicure tradicional');
  });

  test('fechaHoraColombiaAIso: 14:00 Colombia = 19:00 UTC', () => {
    const dt = salonAction.fechaHoraColombiaAIso('2026-12-23', '14:00');
    expect(dt.toISOString()).toBe('2026-12-23T19:00:00.000Z');
    expect(salonAction.fechaHoraColombiaAIso('23/12/2026', '14:00')).toBeNull();
    expect(salonAction.fechaHoraColombiaAIso('2026-12-23', '25:99')).toBeNull();
  });

  test('agendar_cita con campos planos (action + worker_name/fecha/hora al mismo nivel)', async () => {
    // Fecha relativa a hoy (Colombia) para que el test no caduque al pasar el día.
    const co = new Date(Date.now() - 5 * 3600 * 1000 + 3 * 86400000);
    const fecha = co.toISOString().slice(0, 10);
    const r = await executeAuraTool('propose_salon_action', {
      action: 'agendar_cita',
      worker_name: 'Sonia',
      service_name: 'Manicure tradicional',
      fecha,
      hora: '10:00',
      client_name: 'Laura',
    }, 152, 'SALON', 'salon-21');

    expect(r.status).toBe('propuesta');
    expect(r.resumen.join(' ')).toContain(`${fecha} 10:00`);
    expect(r.resumen.join(' ')).toContain('Laura');
    const ins = fakePg.llamadas.find((c) => c.sql.startsWith('INSERT INTO salon_aura_actions'));
    const pars = JSON.parse(ins.params[5]);
    expect(pars).toMatchObject({
      provider_id: 64,
      service_nombre: 'Manicure tradicional',
      scheduled_at: `${fecha}T15:00:00.000Z`,
      client_name: 'Laura',
    });
  });
});
