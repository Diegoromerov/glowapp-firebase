'use strict';

// backend/src/tests/salonAnalyticsService.test.js
// Tests para salonAnalyticsService.js con pg-mem (cliente falso)

const { getRevenueBreakdown, rangoDe, limites, cop } = require('../services/salonAnalyticsService');

const SALON_ID = 17;
const TENANT_ID = 'tenant-1';

// Helpers de fecha Colombia para tests
function hoyCO() {
  const now = new Date();
  const co = new Date(now.getTime() - 5 * 3600 * 1000);
  return `${co.getUTCFullYear()}-${String(co.getUTCMonth() + 1).padStart(2, '0')}-${String(co.getUTCDate()).padStart(2, '0')}`;
}
function haceDias(n) {
  const now = new Date();
  const co = new Date(now.getTime() - 5 * 3600 * 1000);
  co.setUTCDate(co.getUTCDate() - n);
  return `${co.getUTCFullYear()}-${String(co.getUTCMonth() + 1).padStart(2, '0')}-${String(co.getUTCDate()).padStart(2, '0')}`;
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

describe('salonAnalyticsService — helpers', () => {
  test('rangoDe: hoy devuelve fecha actual Colombia', () => {
    const r = rangoDe('hoy');
    expect(r.desde).toBe(hoyCO());
    expect(r.hasta).toBe(hoyCO());
  });

  test('rangoDe: semana devuelve lunes a domingo', () => {
    const r = rangoDe('semana');
    expect(r.desde).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(r.hasta).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(r.desde <= r.hasta).toBe(true);
  });

  test('limites: convierte rango a timestamps Colombia', () => {
    const rango = { desde: '2026-12-25', hasta: '2026-12-25', etiqueta: 'Hoy' };
    const l = limites(rango);
    expect(l.inicio).toBe('2026-12-25T00:00:00.000-05:00');
    expect(l.fin).toBe('2026-12-25T23:59:59.999-05:00');
  });

  test('cop: formatea pesos colombianos', () => {
    expect(cop(420000)).toBe('$420.000');
    expect(cop(1500000)).toBe('$1.500.000');
    expect(cop(-50000)).toBe('-$50.000');
    expect(cop(0)).toBe('$0');
  });
});

describe('getRevenueBreakdown', () => {
  const hoy = hoyCO();
  const inicio = hoy;
  const fin = hoy;
  const rango = { desde: inicio, hasta: fin, etiqueta: 'Hoy' };

  test('caso feliz: ingresos, egresos, por día, por concepto, top servicios, retail attach', async () => {
    const client = clienteFalso([
      // 1) Totales caja - simple aggregate, NO GROUP BY, ends with parameter
      [/FILTER[\s\S]*caja_movimientos[\s\S]*WHERE[\s\S]*salon_id[\s\S]*fecha_movimiento[\s\S]*\$\d+\s*$/,
        { rows: [{ ingresos: '420000.00', egresos: '50000.00', movimientos: '4' }] }],
      // 2) Citas completadas - simple COUNT, no JOIN, no primary_booking_id in SELECT
      [/^SELECT COUNT\(\*\)::int AS citas FROM bookings b[\s\S]*WHERE[\s\S]*salon_id[\s\S]*scheduled_at[\s\S]*COMPLETADA[\s\S]*is_primary/,
        { rows: [{ citas: '4' }]}],
      // 3) Por día - has GROUP BY DATE and ORDER BY fecha
      [/FILTER[\s\S]*caja_movimientos[\s\S]*WHERE[\s\S]*salon_id[\s\S]*fecha_movimiento[\s\S]*GROUP BY DATE\(fecha_movimiento[\s\S]*AT TIME ZONE[\s\S]*'America\/Bogota'\)[\s\S]*ORDER BY fecha/,
        { rows: [
          { fecha: hoy, ingresos: '420000.00', egresos: '50000.00', movimientos: '4' },
        ]}],
      // 4) Por concepto
      [/caja_movimientos[\s\S]*WHERE[\s\S]*salon_id[\s\S]*fecha_movimiento[\s\S]*GROUP BY tipo, concepto[\s\S]*ORDER BY tipo, ingresos DESC/,
        { rows: [
          { tipo: 'INGRESO', concepto: 'SERVICIO', ingresos: '380000.00', movimientos: '3' },
          { tipo: 'INGRESO', concepto: 'PRODUCTO', ingresos: '40000.00', movimientos: '1' },
          { tipo: 'GASTO', concepto: 'INSUMO', ingresos: '50000.00', movimientos: '1' },
        ]}],
      // 5) Top servicios - has LEFT JOIN services and GROUP BY s.id
      [/LEFT JOIN services s[\s\S]*GROUP BY s\.id, s\.name, s\.category[\s\S]*ORDER BY ingresos DESC LIMIT 10/,
        { rows: [
          { servicio_id: '1', servicio: 'Corte Caballero', categoria: 'Corte', ingresos: '150000.00', citas: '2' },
          { servicio_id: '2', servicio: 'Balayage', categoria: 'Color', ingresos: '230000.00', citas: '2' },
        ]}],
      // 6) Top productos (retail)
      [/caja_movimientos cm[\s\S]*WHERE[\s\S]*salon_id[\s\S]*fecha_movimiento[\s\S]*tipo = 'INGRESO'[\s\S]*concepto = 'PRODUCTO'[\s\S]*GROUP BY cm\.id, cm\.descripcion[\s\S]*ORDER BY ingresos DESC LIMIT 10/,
        { rows: [
          { movimiento_id: '10', producto: 'Shampoo Profesional 500ml', ingresos: '40000.00', unidades: '1' },
        ]}],
      // 7) Retail attach rate - starts with SELECT COUNT...primary_booking_id...has_retail
      [/^SELECT COUNT\(DISTINCT COALESCE\(b\.productos_adicionales->>'primary_booking_id'/,
        { rows: [{ total_citas: '4', citas_con_retail: '1' }]}],
    ]);

    const result = await getRevenueBreakdown(client, SALON_ID, TENANT_ID, rango);

    // Verificar estructura completa
    expect(result).toHaveProperty('periodo');
    expect(result.periodo).toEqual({ desde: hoy, hasta: hoy, etiqueta: 'Hoy' });

    expect(result).toHaveProperty('totales');
    expect(result.totales).toEqual({
      ingresos: 420000,
      egresos: 50000,
      neto: 370000,
      movimientos: 4,
      ticketMedio: 105000, // 420000 / 4 citas
    });

    expect(result).toHaveProperty('porDia');
    expect(result.porDia).toHaveLength(1);
    expect(result.porDia[0]).toEqual({
      fecha: hoy,
      ingresos: 420000,
      egresos: 50000,
      neto: 370000,
      movimientos: 4,
      ticketMedio: 105000,
    });

    expect(result).toHaveProperty('porConcepto');
    expect(result.porConcepto).toHaveLength(3);
    expect(result.porConcepto[0]).toEqual({
      tipo: 'INGRESO',
      concepto: 'SERVICIO',
      ingresos: 380000,
      movimientos: 3,
      ticketMedio: 126667,
    });

    expect(result).toHaveProperty('topServicios');
    expect(result.topServicios).toHaveLength(2);
    expect(result.topServicios[0]).toEqual({
      servicio_id: '1',
      servicio: 'Corte Caballero',
      categoria: 'Corte',
      ingresos: 150000,
      citas: 2,
      ticketMedio: 75000,
    });

    expect(result).toHaveProperty('topProductos');
    expect(result.topProductos).toHaveLength(1);
    expect(result.topProductos[0]).toEqual({
      movimiento_id: '10',
      producto: 'Shampoo Profesional 500ml',
      ingresos: 40000,
      unidades: 1,
      ticketMedio: 40000,
    });

    expect(result).toHaveProperty('retailAttachRate', 25.0); // 1/4 * 100
  });

  test('sin movimientos: devuelve ceros y arrays vacíos', async () => {
    const client = clienteFalso([
      [/FROM caja_movimientos WHERE salon_id = \$\d+ AND fecha_movimiento >= \$\d+ AND fecha_movimiento <= \$\d+ GROUP BY tipo/, { rows: [] }],
      [/FROM bookings b WHERE b\.salon_id = \$\d+ AND b\.scheduled_at >= \$\d+ AND b\.scheduled_at <= \$\d+ AND b\.estado::text = 'COMPLETADA'/, { rows: [{ citas: '0' }]}],
      [/FROM caja_movimientos WHERE salon_id = \$\d+ AND fecha_movimiento >= \$\d+ AND fecha_movimiento <= \$\d+ GROUP BY DATE\(fecha_movimiento AT TIME ZONE 'America\/Bogota'\)/, { rows: [] }],
      [/FROM caja_movimientos WHERE salon_id = \$\d+ AND fecha_movimiento >= \$\d+ AND fecha_movimiento <= \$\d+ GROUP BY tipo, concepto/, { rows: [] }],
      [/FROM bookings b LEFT JOIN services s ON s\.id = b\.service_id/, { rows: [] }],
      [/FROM caja_movimientos cm WHERE cm\.salon_id = \$\d+ AND cm\.fecha_movimiento >= \$\d+ AND cm\.fecha_movimiento <= \$\d+ AND cm\.tipo = 'INGRESO' AND cm\.concepto = 'PRODUCTO'/, { rows: [] }],
      [/FROM bookings b WHERE b\.salon_id = \$\d+ AND b\.scheduled_at >= \$\d+ AND b\.scheduled_at <= \$\d+ AND b\.estado::text = 'COMPLETADA'/, { rows: [{ total_citas: '0', citas_con_retail: '0' }]}],
    ]);

    const result = await getRevenueBreakdown(client, SALON_ID, TENANT_ID, rango);

    expect(result.totales).toEqual({
      ingresos: 0,
      egresos: 0,
      neto: 0,
      movimientos: 0,
      ticketMedio: 0,
    });
    expect(result.porDia).toEqual([]);
    expect(result.porConcepto).toEqual([]);
    expect(result.topServicios).toEqual([]);
    expect(result.topProductos).toEqual([]);
    expect(result.retailAttachRate).toBe(0);
  });

  test('solo egresos (sin ingresos): ticketMedio = 0', async () => {
    const client = clienteFalso([
      [/FILTER[\s\S]*caja_movimientos[\s\S]*WHERE[\s\S]*salon_id[\s\S]*fecha_movimiento[\s\S]*\$\d+\s*$/,
        { rows: [{ ingresos: '0', egresos: '50000.00', movimientos: '1' }]}],
      [/^SELECT COUNT\(\*\)::int AS citas FROM bookings b[\s\S]*WHERE[\s\S]*salon_id[\s\S]*scheduled_at[\s\S]*COMPLETADA[\s\S]*is_primary/,
        { rows: [{ citas: '0' }]}],
      [/FILTER[\s\S]*caja_movimientos[\s\S]*WHERE[\s\S]*salon_id[\s\S]*fecha_movimiento[\s\S]*GROUP BY DATE\(fecha_movimiento[\s\S]*AT TIME ZONE[\s\S]*'America\/Bogota'\)[\s\S]*ORDER BY fecha/, { rows: [] }],
      [/caja_movimientos[\s\S]*WHERE[\s\S]*salon_id[\s\S]*fecha_movimiento[\s\S]*GROUP BY tipo, concepto[\s\S]*ORDER BY tipo, ingresos DESC/,
        { rows: [{ tipo: 'GASTO', concepto: 'INSUMO', ingresos: '50000.00', movimientos: '1' }]}],
      [/LEFT JOIN services s[\s\S]*GROUP BY s\.id, s\.name, s\.category[\s\S]*ORDER BY ingresos DESC LIMIT 10$/, { rows: [] }],
      [/caja_movimientos cm[\s\S]*WHERE[\s\S]*salon_id[\s\S]*fecha_movimiento[\s\S]*tipo = 'INGRESO'[\s\S]*concepto = 'PRODUCTO'[\s\S]*GROUP BY cm\.id, cm\.descripcion[\s\S]*ORDER BY ingresos DESC LIMIT 10$/, { rows: [] }],
      [/^SELECT COUNT\(DISTINCT COALESCE\(b\.productos_adicionales->>'primary_booking_id'/,
        { rows: [{ total_citas: '0', citas_con_retail: '0' }]}],
    ]);

    const result = await getRevenueBreakdown(client, SALON_ID, TENANT_ID, rango);

    expect(result.totales.ingresos).toBe(0);
    expect(result.totales.egresos).toBe(50000);
    expect(result.totales.neto).toBe(-50000);
    expect(result.totales.ticketMedio).toBe(0);
  });

  test('periodo semana: usa rangoDe semana', async () => {
    const semana = rangoDe('semana');
    const client = clienteFalso([
      [/FROM caja_movimientos WHERE salon_id = \$\d+ AND fecha_movimiento >= \$\d+ AND fecha_movimiento <= \$\d+ GROUP BY tipo/, { rows: [] }],
      [/FROM bookings b WHERE b\.salon_id = \$\d+ AND b\.scheduled_at >= \$\d+ AND b\.scheduled_at <= \$\d+ AND b\.estado::text = 'COMPLETADA'/, { rows: [{ citas: '0' }]}],
      [/FROM caja_movimientos WHERE salon_id = \$\d+ AND fecha_movimiento >= \$\d+ AND fecha_movimiento <= \$\d+ GROUP BY DATE\(fecha_movimiento AT TIME ZONE 'America\/Bogota'\)/, { rows: [] }],
      [/FROM caja_movimientos WHERE salon_id = \$\d+ AND fecha_movimiento >= \$\d+ AND fecha_movimiento <= \$\d+ GROUP BY tipo, concepto/, { rows: [] }],
      [/FROM bookings b LEFT JOIN services s ON s\.id = b\.service_id/, { rows: [] }],
      [/FROM caja_movimientos cm WHERE cm\.salon_id = \$\d+ AND cm\.fecha_movimiento >= \$\d+ AND cm\.fecha_movimiento <= \$\d+ AND cm\.tipo = 'INGRESO' AND cm\.concepto = 'PRODUCTO'/, { rows: [] }],
      [/FROM bookings b WHERE b\.salon_id = \$\d+ AND b\.scheduled_at >= \$\d+ AND b\.scheduled_at <= \$\d+ AND b\.estado::text = 'COMPLETADA'/, { rows: [{ total_citas: '0', citas_con_retail: '0' }]}],
    ]);

    const result = await getRevenueBreakdown(client, SALON_ID, TENANT_ID, semana);

    expect(result.periodo.desde).toBe(semana.desde);
    expect(result.periodo.hasta).toBe(semana.hasta);
    expect(result.periodo.etiqueta).toBe('Esta semana');
  });
});

describe('getRevenueBreakdown — tipos de datos y edge cases', () => {
  const hoy = hoyCO();
  const rango = { desde: hoy, hasta: hoy, etiqueta: 'Hoy' };

  test('valores null/undefined en BD → 0', async () => {
    const client = clienteFalso([
      [/FROM caja_movimientos WHERE salon_id = \$\d+ AND fecha_movimiento >= \$\d+ AND fecha_movimiento <= \$\d+ GROUP BY tipo/,
        { rows: [{ tipo: 'INGRESO', total: null, n: null }]}],
      [/FROM bookings b WHERE b\.salon_id = \$\d+/, { rows: [{ citas: null }]}],
      [/FROM caja_movimientos WHERE salon_id = \$\d+ AND fecha_movimiento >= \$\d+ AND fecha_movimiento <= \$\d+ GROUP BY DATE/, { rows: [] }],
      [/FROM caja_movimientos WHERE salon_id = \$\d+ AND fecha_movimiento >= \$\d+ AND fecha_movimiento <= \$\d+ GROUP BY tipo, concepto/, { rows: [] }],
      [/FROM bookings b LEFT JOIN services s ON s\.id = b\.service_id/, { rows: [] }],
      [/FROM caja_movimientos cm WHERE cm\.salon_id = \$\d+ AND cm\.fecha_movimiento >= \$\d+ AND cm\.fecha_movimiento <= \$\d+ AND cm\.tipo = 'INGRESO' AND cm\.concepto = 'PRODUCTO'/, { rows: [] }],
      [/FROM bookings b WHERE b\.salon_id = \$\d+ AND b\.scheduled_at >= \$\d+ AND b\.scheduled_at <= \$\d+ AND b\.estado::text = 'COMPLETADA'/, { rows: [{ total_citas: null, citas_con_retail: null }]}],
    ]);

    const result = await getRevenueBreakdown(client, SALON_ID, TENANT_ID, rango);

    expect(result.totales.ingresos).toBe(0);
    expect(result.totales.egresos).toBe(0);
    expect(result.totales.movimientos).toBe(0);
    expect(result.totales.ticketMedio).toBe(0);
  });

  test('montos con decimales → redondeo a entero', async () => {
    const client = clienteFalso([
      [/FILTER[\s\S]*caja_movimientos[\s\S]*WHERE[\s\S]*salon_id[\s\S]*fecha_movimiento[\s\S]*\$\d+\s*$/,
        { rows: [{ ingresos: '420000.55', egresos: '0', movimientos: '3' }]}],
      [/^SELECT COUNT\(\*\)::int AS citas FROM bookings b[\s\S]*WHERE[\s\S]*salon_id[\s\S]*scheduled_at[\s\S]*COMPLETADA[\s\S]*is_primary/,
        { rows: [{ citas: '4' }]}],
      [/FILTER[\s\S]*caja_movimientos[\s\S]*WHERE[\s\S]*salon_id[\s\S]*fecha_movimiento[\s\S]*GROUP BY DATE\(fecha_movimiento[\s\S]*AT TIME ZONE[\s\S]*'America\/Bogota'\)[\s\S]*ORDER BY fecha/, { rows: [] }],
      [/caja_movimientos[\s\S]*WHERE[\s\S]*salon_id[\s\S]*fecha_movimiento[\s\S]*GROUP BY tipo, concepto[\s\S]*ORDER BY tipo, ingresos DESC$/, { rows: [] }],
      [/LEFT JOIN services s[\s\S]*GROUP BY s\.id, s\.name, s\.category[\s\S]*ORDER BY ingresos DESC LIMIT 10$/, { rows: [] }],
      [/caja_movimientos cm[\s\S]*WHERE[\s\S]*salon_id[\s\S]*fecha_movimiento[\s\S]*tipo = 'INGRESO'[\s\S]*concepto = 'PRODUCTO'[\s\S]*GROUP BY cm\.id, cm\.descripcion[\s\S]*ORDER BY ingresos DESC LIMIT 10$/, { rows: [] }],
      [/^SELECT COUNT\(DISTINCT COALESCE\(b\.productos_adicionales->>'primary_booking_id'/,
        { rows: [{ total_citas: '4', citas_con_retail: '1' }]}],
    ]);

    const result = await getRevenueBreakdown(client, SALON_ID, TENANT_ID, rango);

    expect(result.totales.ingresos).toBe(420001); // Math.round(420000.55)
  });
});