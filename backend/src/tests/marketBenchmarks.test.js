'use strict';

// backend/src/tests/marketBenchmarks.test.js
// Tests unitarios para getMarketBenchmarks con k-anonimato (>= 5 salones)

const { getMarketBenchmarks, rangoDe } = require('../services/salonAnalyticsService');

describe('getMarketBenchmarks', () => {
  test('con 4 salones en la ciudad → disponible:false (k-anonimato)', async () => {
    const client = {
      query: async (sql) => {
        const s = String(sql);
        if (s.includes('FROM salones WHERE id')) {
          return { rows: [{ ciudad: 'Bogotá' }] };
        }
        if (s.includes('FROM salones s')) {
          return {
            rows: [
              { ref_id: 1, citas: 10, ingresos: '1000000', minutos: '600' },
              { ref_id: 2, citas: 12, ingresos: '1200000', minutos: '720' },
              { ref_id: 3, citas: 8, ingresos: '800000', minutos: '480' },
              { ref_id: 4, citas: 15, ingresos: '1500000', minutos: '900' },
            ],
          };
        }
        return { rows: [] };
      },
    };

    const res = await getMarketBenchmarks(client, 1, 't1', rangoDe('mes'));
    expect(res.disponible).toBe(false);
    expect(res.total_salones).toBe(4);
    expect(res.mensaje).toContain('suficientes salones');
  });

  test('con >= 5 salones → devuelve percentiles p25/p50/p75 sin exponer IDs individuales', async () => {
    const client = {
      query: async (sql) => {
        const s = String(sql);
        if (s.includes('FROM salones WHERE id')) {
          return { rows: [{ ciudad: 'Medellín' }] };
        }
        if (s.includes('FROM salones s')) {
          return {
            rows: [
              { ref_id: 1, citas: 10, ingresos: '500000', minutos: '600' },   // ticket 50k, ing/h 50k
              { ref_id: 2, citas: 10, ingresos: '800000', minutos: '600' },   // ticket 80k
              { ref_id: 3, citas: 10, ingresos: '1000000', minutos: '600' },  // ticket 100k
              { ref_id: 4, citas: 10, ingresos: '1200000', minutos: '600' },  // ticket 120k
              { ref_id: 5, citas: 10, ingresos: '1600000', minutos: '600' },  // ticket 160k
            ],
          };
        }
        if (s.includes('GROUP BY sv.name')) {
          return {
            rows: [
              { servicio: 'Balayage', citas: 40 },
              { servicio: 'Corte', citas: 35 },
            ],
          };
        }
        return { rows: [] };
      },
    };

    const res = await getMarketBenchmarks(client, 1, 't1', rangoDe('mes'));
    expect(res.disponible).toBe(true);
    expect(res.ciudad).toBe('Medellín');
    expect(res.total_salones).toBe(5);
    expect(res.percentiles.ticket_medio).toEqual({ p25: 80000, p50: 100000, p75: 120000 });
    expect(res.percentiles.ingreso_hora).toEqual({ p25: 80000, p50: 100000, p75: 120000 });
    expect(res.servicios_top).toEqual([
      { servicio: 'Balayage', citas: 40 },
      { servicio: 'Corte', citas: 35 },
    ]);
    expect(JSON.stringify(res)).not.toContain('ref_id');
  });
});
