'use strict';

// backend/src/tests/dashboardKpis.test.js
// Tests unitarios para getDashboardKpis (KPIs ejecutivos con comparación real)

const { getDashboardKpis, rangoDe, limites } = require('../services/salonAnalyticsService');

const SALON_ID = 21;
const TENANT_ID = 'tenant-1';

function clientePorRangos(mapaPorInicio) {
  return {
    query: async (sql, params = []) => {
      const limpio = String(sql).replace(/\s+/g, ' ').trim();
      const inicio = params[1];
      const datos = mapaPorInicio[inicio] || { ingresos: 0, egresos: 0, movimientos: 0, citas: 0 };

      if (/FILTER[\s\S]*caja_movimientos[\s\S]*WHERE[\s\S]*\$\d+\s*$/.test(limpio)) {
        return {
          rows: [{
            ingresos: String(datos.ingresos),
            egresos: String(datos.egresos),
            movimientos: String(datos.movimientos),
          }],
        };
      }
      if (/^SELECT COUNT\(\*\)::int AS citas FROM bookings b/.test(limpio)) {
        return { rows: [{ citas: datos.citas }] };
      }
      return { rows: [] };
    },
  };
}

describe('getDashboardKpis', () => {
  const hoyLim = limites(rangoDe('hoy')).inicio;
  const ayerLim = limites(rangoDe('ayer')).inicio;
  const semLim = limites(rangoDe('semana_pasada')).inicio;

  test('hoy sin datos → values en 0 y deltaPct null', async () => {
    const client = clientePorRangos({});
    const res = await getDashboardKpis(client, SALON_ID, TENANT_ID, rangoDe('hoy'));

    expect(res.kpis).toHaveLength(6);
    expect(res.kpis.find(k => k.key === 'ingresos')).toEqual({
      key: 'ingresos',
      label: 'Ingresos Hoy',
      value: 0,
      deltaPct: null,
      deltaLabel: null,
      trend: null,
    });
    expect(res.kpis.find(k => k.key === 'citas')).toEqual({
      key: 'citas',
      label: 'Citas Hoy',
      value: 0,
      deltaPct: null,
      deltaLabel: null,
      trend: null,
    });
    expect(res.kpis.find(k => k.key === 'ticket')).toEqual({
      key: 'ticket',
      label: 'Ticket Promedio',
      value: 0,
      deltaPct: null,
      deltaLabel: null,
      trend: null,
    });
    expect(res.kpis.find(k => k.key === 'neto')).toEqual({
      key: 'neto',
      label: 'Neto Caja',
      value: 0,
      deltaPct: null,
      deltaLabel: null,
      trend: null,
    });
    expect(res.kpis.find(k => k.key === 'ocupacion')).toEqual({
      key: 'ocupacion',
      label: '% Sillas llenas',
      value: 0,
      unit: '%',
      deltaPct: null,
      deltaLabel: null,
      trend: null,
    });
    expect(res.kpis.find(k => k.key === 'retorno')).toEqual({
      key: 'retorno',
      label: '% Vuelven 30d',
      value: 0,
      unit: '%',
      deltaPct: null,
      deltaLabel: null,
      trend: null,
    });
  });

  test('hoy con datos + ayer + semana pasada → calcula deltas y usa citas reales (no movimientos)', async () => {
    const client = clientePorRangos({
      [hoyLim]: { ingresos: 300000, egresos: 50000, movimientos: 12, citas: 3 },
      [ayerLim]: { ingresos: 200000, egresos: 20000, movimientos: 5, citas: 4 },
      [semLim]: { ingresos: 400000, egresos: 0, movimientos: 5, citas: 5 }, // ticketMedio = 80000
    });

    const res = await getDashboardKpis(client, SALON_ID, TENANT_ID, rangoDe('hoy'));

    const ingresos = res.kpis.find(k => k.key === 'ingresos');
    expect(ingresos).toEqual({
      key: 'ingresos',
      label: 'Ingresos Hoy',
      value: 300000,
      deltaPct: 50,
      deltaLabel: 'vs ayer',
      trend: 'up',
    });

    const citas = res.kpis.find(k => k.key === 'citas');
    // Debe usar citas reales (3 hoy vs 4 ayer = -25%), NO movimientos (12)
    expect(citas).toEqual({
      key: 'citas',
      label: 'Citas Hoy',
      value: 3,
      deltaPct: -25,
      deltaLabel: 'vs ayer',
      trend: 'down',
    });

    const ticket = res.kpis.find(k => k.key === 'ticket');
    // hoy ticketMedio = 300000 / 3 = 100000; semana pasada = 80000 → +25%
    expect(ticket).toEqual({
      key: 'ticket',
      label: 'Ticket Promedio',
      value: 100000,
      deltaPct: 25,
      deltaLabel: 'vs semana',
      trend: 'up',
    });

    const neto = res.kpis.find(k => k.key === 'neto');
    expect(neto).toEqual({
      key: 'neto',
      label: 'Neto Caja',
      value: 250000,
      deltaPct: null,
      deltaLabel: null,
      trend: 'up',
    });
  });
});
