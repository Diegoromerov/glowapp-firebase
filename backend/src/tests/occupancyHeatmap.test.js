'use strict';

// backend/src/tests/occupancyHeatmap.test.js
// Tests unitarios para getOccupancyHeatmap con formatos reales de horario
// (salones.horario_atencion y salon_worker_horarios: {lunes:{open,start:'HH:MM',end}})

const { getOccupancyHeatmap } = require('../services/salonAnalyticsService');

function mockClient({ salon, pros = [], workers = [], reservados = [] }) {
  return {
    query: async (sql) => {
      const s = String(sql).replace(/\s+/g, ' ').trim();
      if (/FROM salones WHERE id = \$1/.test(s)) return { rows: salon ? [salon] : [] };
      if (/FROM salon_worker_horarios WHERE salon_id/.test(s)) return { rows: workers };
      if (/JOIN usuarios u ON/.test(s)) return { rows: pros };
      if (/FROM bookings b/.test(s)) return { rows: reservados };
      return { rows: [] };
    },
  };
}

const SALON_HORARIO = {
  horario_atencion: {
    lunes: { open: true, start: '09:00', end: '18:00' },
    martes: { open: true, start: '09:00', end: '18:00' },
    miercoles: { open: true, start: '09:00', end: '18:00' },
    jueves: { open: true, start: '09:00', end: '18:00' },
    viernes: { open: true, start: '09:00', end: '18:00' },
    sabado: { open: true, start: '10:00', end: '14:00' },
    domingo: { open: false },
  },
};

const RANGO_SEMANA = { desde: '2026-12-28', hasta: '2027-01-03', etiqueta: 'Esta semana' }; // lun → dom

describe('getOccupancyHeatmap (capacidad real del salón)', () => {
  test('2 profesionales elegibles + horario del salón → capacidad semanal 98h y pct por hora', async () => {
    const client = mockClient({
      salon: { id_dueno: 132, business_profile_id: 'salon-17', ...SALON_HORARIO },
      pros: [
        { id: 64, usuario_activo: true, estado_operativo: 'HABILITADO', estatus_verificacion: 'APROBADO', weekly_schedule: null },
        { id: 132, usuario_activo: true, estado_operativo: 'HABILITADO', estatus_verificacion: null, weekly_schedule: null },
      ],
      reservados: [{ dia_semana: 2, hora: 13, min_reservados: '30', citas: 1 }],
    });

    const res = await getOccupancyHeatmap(client, 17, 'default', RANGO_SEMANA);

    // lun-vie 9h + sab 4h = 49h por profesional; 2 profesionales = 98h
    expect(res.resumen.horas_totales).toBe(98);
    expect(res.resumen.profesionales).toBe(2);
    // Martes 13h: 2 profesionales × 60 min = 120 min; reservado 30 → 25%
    const cell = res.heatmap.find(c => c.dia_semana === 2 && c.hora === 13);
    expect(cell.ocupacion_pct).toBe(25);
    expect(cell.capacidad_minutos).toBe(120);
    // Domingo cerrado → capacidad 0 y pct 0
    const dom = res.heatmap.find(c => c.dia_semana === 0 && c.hora === 13);
    expect(dom.capacidad_minutos).toBe(0);
    expect(dom.ocupacion_pct).toBe(0);
    // Global: 30 min / 5880 min
    expect(res.resumen.ocupacion_global_pct).toBe(0.5);
  });

  test('horario de trabajadora más corto que el salón acota la capacidad', async () => {
    const client = mockClient({
      salon: { id_dueno: 132, business_profile_id: 'salon-17', ...SALON_HORARIO },
      pros: [
        { id: 64, usuario_activo: true, estado_operativo: 'HABILITADO', estatus_verificacion: 'APROBADO', weekly_schedule: null },
        { id: 132, usuario_activo: true, estado_operativo: 'HABILITADO', estatus_verificacion: null, weekly_schedule: null },
      ],
      workers: [
        { user_id: 64, weekly_schedule: { lunes: { open: true, start: '09:00', end: '12:00' } } },
      ],
      reservados: [],
    });

    const res = await getOccupancyHeatmap(client, 17, 'default', RANGO_SEMANA);
    // Un día ausente en el horario de la trabajadora se interpreta como CERRADO:
    // 132 completo: 2940 min; 64: solo lunes 180 min → total 3120 = 52h
    expect(res.resumen.horas_totales).toBe(52);
  });

  test('perfil elegibilidad: profesional NO habilitado no suma capacidad', async () => {
    const client = mockClient({
      salon: { id_dueno: 132, business_profile_id: 'salon-17', ...SALON_HORARIO },
      pros: [
        { id: 64, usuario_activo: true, estado_operativo: 'HABILITADO', estatus_verificacion: 'APROBADO', weekly_schedule: null },
        { id: 132, usuario_activo: true, estado_operativo: 'SUSPENDIDO', estatus_verificacion: null, weekly_schedule: null },
      ],
      reservados: [],
    });

    const res = await getOccupancyHeatmap(client, 17, 'default', RANGO_SEMANA);
    expect(res.resumen.profesionales).toBe(1);
    expect(res.resumen.horas_totales).toBe(49);
  });

  test('sin horario de salón usa el weekly_schedule del perfil ({activo,inicio,fin})', async () => {
    const client = mockClient({
      salon: { id_dueno: 64, business_profile_id: 'salon-17', horario_atencion: null },
      pros: [
        {
          id: 64,
          usuario_activo: true,
          estado_operativo: 'HABILITADO',
          estatus_verificacion: 'APROBADO',
          weekly_schedule: {
            lunes: { activo: true, inicio: 9, fin: 19 },
            martes: { activo: false },
          },
          active_start_hour: 9,
          active_end_hour: 19,
        },
      ],
      reservados: [],
    });

    const res = await getOccupancyHeatmap(client, 17, 'default', RANGO_SEMANA);
    // Igual que getColombiaSchedule: día ausente = abierto con active_start_hour..active_end_hour.
    // lunes..domingo abiertos excepto martes (activo:false): 6 días × 10h = 60h
    expect(res.resumen.horas_totales).toBe(60);
    const lunes13 = res.heatmap.find(c => c.dia_semana === 1 && c.hora === 13);
    expect(lunes13.capacidad_minutos).toBe(60);
    const martes13 = res.heatmap.find(c => c.dia_semana === 2 && c.hora === 13);
    expect(martes13.capacidad_minutos).toBe(0);
  });
});
