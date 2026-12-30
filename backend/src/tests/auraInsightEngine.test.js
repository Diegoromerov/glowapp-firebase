'use strict';

// backend/src/tests/auraInsightEngine.test.js
// Tests unitarios para auraInsightEngine (verificando metadata.grafico real en cada regla)

const { generarInsights } = require('../services/auraInsightEngine');

describe('auraInsightEngine — metadata.grafico real', () => {
  test('genera grafico consistente con métricas reales en reglas 1, 2, 3, 4, 5 y 7', () => {
    const heatmap = Array.from({ length: 168 }, (_, i) => ({
      dia_semana: Math.floor(i / 24),
      hora: i % 24,
      ocupacion_pct: i % 5 === 0 ? 35 : 10,
    }));

    const insights = generarInsights({
      revenue: {
        porDia: [
          { fecha: '2026-12-28', ingresos: 150000 },
          { fecha: '2026-12-29', ingresos: 220000 },
        ],
      },
      serviceProfitability: {
        periodo: { desde: '2026-12-23', hasta: '2026-12-29' },
        servicios: [
          { servicio_id: 's1', nombre: 'Balayage', margen_hora: 45000, ranking_rentabilidad: 1 },
        ],
      },
      occupancy: {
        heatmap,
        resumen: { ocupacion_global_pct: 25 },
      },
      inventory: {
        periodo: { desde: '2026-12-23', hasta: '2026-12-29' },
        resumen: { criticos: 1, agotados: 1, total_activos: 10 },
        items: [
          { nombre: 'Tinte 7.1', estado: 'agotado', stock_actual: 0, stock_minimo: 5, costo_unitario: 18000 },
          { nombre: 'Oxidante 20v', estado: 'critico', stock_actual: 2, stock_minimo: 6, costo_unitario: 12000 },
        ],
      },
      retention: {
        periodo: { desde: '2026-11-01', hasta: '2026-12-29' },
        funnel: { conversion_pct: 30 },
        cohortes: [
          { mes_cohorte: '2026-11', total_clientes: 40, mes_1_pct: 25, mes_2_pct: 15, mes_3_pct: 10 },
        ],
      },
      gaps: {
        periodo: { desde: '2026-12-23', hasta: '2026-12-29' },
        resumen: { horas_perdidas: 18, total_huecos: 5, ingreso_estimado_perdido_cop: 1200000 },
        por_dia: [{ fecha: '2026-12-28', horas_libres: 6 }],
      },
      staff: {
        periodo: { desde: '2026-12-23', hasta: '2026-12-29' },
        profesionales: [
          { user_id: 1, nombre: 'Ana', ingresos_retail: 800000, retail_attach_pct: 40 },
          { user_id: 2, nombre: 'Luis', ingresos_retail: 50000, retail_attach_pct: 5 },
          { user_id: 3, nombre: 'Sara', ingresos_retail: 50000, retail_attach_pct: 5 },
        ],
      },
      crossSell: {
        periodo: { desde: '2026-12-23', hasta: '2026-12-29' },
        resumen: { attach_global_pct: 30 },
        por_servicio: [
          { servicio: 'Corte', citas: 20, attach_pct: 5, ticket_promedio_con_retail: 90000, ticket_promedio_sin_retail: 50000 },
          { servicio: 'Color', citas: 10, attach_pct: 45, ticket_promedio_con_retail: 200000, ticket_promedio_sin_retail: 150000 },
        ],
        por_profesional: [{ profesional: 'Ana' }],
      },
    });

    expect(insights.length).toBeGreaterThanOrEqual(6);

    for (const ins of insights) {
      expect(ins.metadata.grafico).toBeDefined();
      const g = ins.metadata.grafico;
      expect(Array.isArray(g.xLabels)).toBe(true);
      expect(Array.isArray(g.series)).toBe(true);
      expect(g.series.length).toBeGreaterThan(0);
      if (g.tipo === 'heatmap') {
        expect(g.xLabels).toHaveLength(24);
        expect(g.series[0].values).toHaveLength(168);
      } else {
        expect(g.xLabels.length).toBe(g.series[0].values.length);
      }
    }

    const rev = insights.find(i => i.tipo === 'revenue');
    expect(rev.metadata.grafico.series[0].values).toEqual([150000, 220000]);

    const inv = insights.find(i => i.tipo === 'inventory');
    expect(inv.metadata.grafico.tipo).toBe('horizontalBar');
    expect(inv.metadata.grafico.xLabels).toEqual(['Tinte 7.1', 'Oxidante 20v']);
    expect(inv.metadata.grafico.series[0].values).toEqual([0, 2]);
  });
});
