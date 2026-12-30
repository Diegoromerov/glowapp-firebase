'use strict';

// backend/src/tests/biFlow.test.js
// Test E2E de flujo BI completo: generarInsights -> baseline -> medirResultado -> narrar -> PDF

const { generarInsights } = require('../services/auraInsightEngine');
const { construirBaseline, medirResultado } = require('../services/insightOrchestrator');
const { narrarInsights, limpiarCacheNarrativas } = require('../services/auraInsightNarrator');
const { renderReportPdfBuffer } = require('../services/reportPdfService');

describe('BI E2E Flow', () => {
  beforeEach(() => limpiarCacheNarrativas());

  test('flujo completo: insights >= 3 -> baseline -> medición post -> narrativa -> PDF válido', async () => {
    const heatmap = Array.from({ length: 168 }, (_, i) => ({
      dia_semana: Math.floor(i / 24),
      hora: i % 24,
      ocupacion_pct: 15,
    }));

    // 1) Generar insights
    const insights = generarInsights({
      revenue: { porDia: [{ fecha: '2026-12-29', ingresos: 350000 }] },
      serviceProfitability: {
        periodo: { desde: '2026-12-23', hasta: '2026-12-29' },
        servicios: [{ servicio_id: 's1', nombre: 'Balayage', margen_hora: 45000, ranking_rentabilidad: 1 }],
      },
      occupancy: { heatmap, resumen: { ocupacion_global_pct: 20 } },
      inventory: {
        periodo: { desde: '2026-12-23', hasta: '2026-12-29' },
        resumen: { criticos: 1, agotados: 1, total_activos: 10 },
        items: [{ nombre: 'Tinte 7.1', estado: 'agotado', stock_actual: 0, stock_minimo: 5, costo_unitario: 15000 }],
      },
      gaps: {
        periodo: { desde: '2026-12-23', hasta: '2026-12-29' },
        resumen: { horas_perdidas: 20, total_huecos: 6, ingreso_estimado_perdido_cop: 900000 },
        por_dia: [{ fecha: '2026-12-28', horas_libres: 5 }],
      },
    });

    expect(insights.length).toBeGreaterThanOrEqual(3);
    const top = insights[0];
    expect(top.metadata.grafico).toBeDefined();

    // 2) Capturar baseline al confirmar
    const baseline = construirBaseline(
      { tipo: top.tipo, metadata_json: top.metadata, impacto_estimado_cop: top.impactoEstimadoCop },
      top.accionPropuesta.parametros
    );
    expect(baseline.valor).toBeDefined();

    // 3) Medición real post-ventana
    const hace10Dias = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
    const fakeClient = {
      query: async (sql) => {
        const s = String(sql);
        if (s.includes('FROM services s')) {
          return { rows: [{ servicio_id: 's1', nombre: 'Balayage', categoria: 'Corte', precio: 200000, duracion_min: 60, citas: '5', ingresos: '1000000' }] };
        }
        return { rows: [] };
      },
    };
    const medicion = await medirResultado(
      fakeClient,
      { id: 1, salon_id: 21, tenant_id: 't1', tipo: 'revenue', impacto_estimado_cop: top.impactoEstimadoCop },
      { ejecutada_en: hace10Dias, ventana_dias: 7, baseline_json: { valor: 20000, extra: { servicio_id: 's1' } } }
    );
    expect(medicion.calculado_en).toBeDefined();

    // 4) Narrativa (fallback limpio sin API key)
    const nar = await narrarInsights(insights, { llmCall: async () => null });
    expect(nar.narrativas).toHaveLength(insights.length);

    // 5) PDF completo
    const pdf = await renderReportPdfBuffer({
      salonNombre: 'Salón E2E',
      report: { tipo: 'semanal' },
      rango: { desde: '2026-12-23', hasta: '2026-12-29' },
      revenue: { totales: { ingresos: 350000, egresos: 50000, neto: 300000, ticketMedio: 70000, movimientos: 5 }, porDia: [] },
      occupancy: { heatmap },
      insights: insights.map(i => ({ ...i, impacto_estimado_cop: i.impactoEstimadoCop, accion_propuesta: i.accionPropuesta })),
    });
    expect(pdf.slice(0, 4).toString('utf8')).toBe('%PDF');
    expect(pdf.length).toBeGreaterThan(3000);
  });
});
