'use strict';

// backend/src/tests/insightLoop.test.js
// Tests unitarios para Fase B: baseline al confirmar + medirResultado real + closeLoop

const {
  construirBaseline,
  medirResultado,
  VENTANA_DIAS_POR_TIPO,
} = require('../services/insightOrchestrator');

describe('insightLoop — baseline y medición real', () => {
  test('VENTANA_DIAS_POR_TIPO define ventanas diferenciadas', () => {
    expect(VENTANA_DIAS_POR_TIPO.revenue).toBe(7);
    expect(VENTANA_DIAS_POR_TIPO.gap).toBe(7);
    expect(VENTANA_DIAS_POR_TIPO.staff).toBe(14);
    expect(VENTANA_DIAS_POR_TIPO.cross_sell).toBe(14);
    expect(VENTANA_DIAS_POR_TIPO.retention).toBe(30);
    expect(VENTANA_DIAS_POR_TIPO.inventory).toBe(30);
  });

  test('construirBaseline extrae métrica base y rango desde metadata_json', () => {
    const insight = {
      tipo: 'revenue',
      metadata_json: {
        periodoAnalisis: { desde: '2026-12-23', hasta: '2026-12-29' },
        kpisClave: { margen_hora_top: 25000, ocupacion_global: 20 },
      },
    };
    const b = construirBaseline(insight, { servicio_id: 'srv-1' });
    expect(b).toEqual({
      tipo_metrica: 'margen_hora_top',
      valor: 25000,
      desde: '2026-12-23',
      hasta: '2026-12-29',
      extra: { ocupacion_global: 20, servicio_id: 'srv-1' },
    });
  });

  test('medirResultado devuelve sin_datos cuando la ventana aún está en curso', async () => {
    const client = { query: async () => ({ rows: [] }) };
    const ahora = new Date();
    const res = await medirResultado(
      client,
      { id: 1, salon_id: 21, tenant_id: 't1', tipo: 'revenue', impacto_estimado_cop: 500000 },
      { ejecutada_en: ahora.toISOString(), ventana_dias: 7, baseline_json: { valor: 20000 } }
    );
    expect(res.sin_datos).toBe(true);
    expect(res.motivo).toBe('ventana en curso');
  });

  test('medirResultado calcula impacto real post-ventana para revenue', async () => {
    const client = {
      query: async (sql) => {
        const s = String(sql);
        if (s.includes('FROM services s') && s.includes('LEFT JOIN bookings')) {
          return {
            rows: [
              {
                servicio_id: 'srv-1',
                nombre: 'Corte Premium',
                categoria: 'Corte',
                precio: 200000,
                duracion_min: 60,
                citas: '10',
                ingresos: '2000000',
              },
            ],
          };
        }
        if (s.includes('comision_promedio')) {
          return { rows: [{ servicio_id: 'srv-1', comision_promedio: '50' }] };
        }
        return { rows: [] };
      },
    };

    const hace10Dias = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
    const res = await medirResultado(
      client,
      { id: 1, salon_id: 21, tenant_id: 't1', tipo: 'revenue', impacto_estimado_cop: 440000 },
      {
        ejecutada_en: hace10Dias,
        ventana_dias: 7,
        baseline_json: { tipo_metrica: 'margen_hora_top', valor: 20000, extra: { servicio_id: 'srv-1' } },
      }
    );

    // precio 200000 - 5% insumos (10000) - 50% comision (100000) = 90000/h (60 min)
    expect(res.sin_datos).toBeUndefined();
    expect(res.metrica_antes).toBe(20000);
    expect(res.metrica_despues).toBe(90000);
    expect(res.impacto_real_cop).toBe((90000 - 20000) * 2 * 22);
    expect(res.delta_pct).toBe(350);
    expect(res.calculado_en).toBeDefined();
  });
});
