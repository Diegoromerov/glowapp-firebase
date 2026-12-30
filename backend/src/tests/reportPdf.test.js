'use strict';

// backend/src/tests/reportPdf.test.js
// Tests unitarios para reportPdfService (PDF completo de 9 secciones y caso vacío)

const { renderReportPdfBuffer } = require('../services/reportPdfService');

describe('reportPdfService', () => {
  test('genera PDF válido > 5KB con todas las secciones pobladas', async () => {
    const heatmap = Array.from({ length: 168 }, (_, i) => ({
      dia_semana: Math.floor(i / 24),
      hora: i % 24,
      ocupacion_pct: (i % 4) * 25,
    }));

    const buf = await renderReportPdfBuffer({
      salonNombre: 'Salón Aura Test',
      report: { tipo: 'semanal', generado_en: '2026-12-29T10:00:00Z' },
      rango: { desde: '2026-12-23', hasta: '2026-12-29' },
      revenue: {
        totales: { ingresos: 3500000, egresos: 900000, neto: 2600000, ticketMedio: 120000, movimientos: 32 },
        porDia: [
          { fecha: '2026-12-28', ingresos: 1500000 },
          { fecha: '2026-12-29', ingresos: 2000000 },
        ],
        topServicios: [
          { servicio: 'Balayage', categoria: 'Color', citas: 12, ingresos: 2400000, ticketMedio: 200000 },
        ],
      },
      occupancy: { heatmap },
      staff: {
        profesionales: [
          { nombre: 'Ana Pérez', ingresos_totales: 2100000, ingresos_retail: 450000 },
        ],
      },
      retention: {
        cohortes: [{ mes_cohorte: '2026-11', total_clientes: 30, mes_1_pct: 45, mes_2_pct: 30, mes_3_pct: 20 }],
      },
      inventory: {
        items: [{ nombre: 'Tinte 7.1', stock_actual: 1, stock_minimo: 5, estado: 'critico' }],
      },
      cashflow: {
        waterfall: [
          { etapa: 'INGRESOS', monto: 3500000 },
          { etapa: 'GASTOS', monto: 900000 },
          { etapa: 'NETO', monto: 2600000 },
        ],
        top_gastos: [{ concepto: 'INSUMO', descripcion: 'Compra tintes', monto: 600000 }],
      },
      insights: [
        {
          severidad: 'oportunidad',
          hallazgo: 'Balayage deja $45k/hora',
          accion_propuesta: { labelBoton: 'Bloquear 2h/día' },
          impacto_estimado_cop: 1173348,
          estado: 'nuevo',
          creado_en: '2026-12-29T00:00:00Z',
        },
      ],
    });

    expect(Buffer.isBuffer(buf)).toBe(true);
    expect(buf.slice(0, 4).toString('utf8')).toBe('%PDF');
    expect(buf.length).toBeGreaterThan(5000);
  });

  test('no lanza con métricas vacías (todo en 0)', async () => {
    const buf = await renderReportPdfBuffer({
      salonNombre: 'Salón Vacío',
      report: { tipo: 'semanal' },
      rango: { desde: '2026-12-23', hasta: '2026-12-29' },
    });
    expect(Buffer.isBuffer(buf)).toBe(true);
    expect(buf.slice(0, 4).toString('utf8')).toBe('%PDF');
  });
});
