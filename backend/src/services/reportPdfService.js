'use strict';

// backend/src/services/reportPdfService.js
// Generador de PDF ejecutivo completo (9 secciones: Portada, Resumen, Ingresos, Agenda, Equipo, Clientes, Inventario, Caja, Plan de Acción)

const { cop } = require('./salonAnalyticsService');

let PDFDocument = null;
try { PDFDocument = require('pdfkit'); } catch (_) { PDFDocument = null; }

function ensureSpace(doc, needed = 120) {
  if (doc.y + needed > doc.page.height - 50) {
    doc.addPage();
  }
}

function drawSectionTitle(doc, num, title) {
  ensureSpace(doc, 90);
  doc.moveDown(0.5);
  doc.fillColor('#7E2A6B').fontSize(13).font('Helvetica-Bold').text(`${num}. ${title}`);
  doc.moveTo(42, doc.y + 2).lineTo(552, doc.y + 2).lineWidth(0.7).strokeColor('#E0D6DF').stroke();
  doc.moveDown(0.5);
  doc.fillColor('#111111').font('Helvetica').fontSize(9);
}

function drawSimpleTable(doc, headers, rows, colWidths) {
  ensureSpace(doc, 60);
  const startX = 42;
  let y = doc.y;

  // Header
  doc.fillColor('#F5EFF4').rect(startX, y, colWidths.reduce((a, b) => a + b, 0), 18).fill();
  doc.fillColor('#333333').font('Helvetica-Bold').fontSize(8);
  let x = startX + 4;
  headers.forEach((h, i) => {
    doc.text(String(h), x, y + 5, { width: colWidths[i] - 8, ellipsis: true });
    x += colWidths[i];
  });
  y += 18;

  // Rows
  doc.font('Helvetica').fontSize(8).fillColor('#222222');
  for (const row of rows) {
    if (y + 18 > doc.page.height - 50) {
      doc.addPage();
      y = 48;
    }
    x = startX + 4;
    row.forEach((cell, i) => {
      doc.text(String(cell ?? '—'), x, y + 4, { width: colWidths[i] - 8, ellipsis: true });
      x += colWidths[i];
    });
    doc.moveTo(startX, y + 17).lineTo(startX + colWidths.reduce((a, b) => a + b, 0), y + 17)
      .lineWidth(0.3).strokeColor('#EEEEEE').stroke();
    y += 18;
  }
  doc.x = startX;
  doc.y = y + 6;
}

function drawBarChart(doc, items, { width = 500, height = 95, color = '#7E2A6B' } = {}) {
  if (!items.length) return;
  ensureSpace(doc, height + 36);
  const chartX = 42;
  const baseY = doc.y + height + 10;
  const maxVal = Math.max(...items.map(i => Number(i.value) || 0), 1);
  const step = width / items.length;
  const barW = Math.max(6, Math.min(36, step - 6));

  doc.lineWidth(0.5).strokeColor('#CCCCCC').moveTo(chartX, baseY).lineTo(chartX + width, baseY).stroke();
  items.forEach((it, idx) => {
    const val = Math.max(0, Number(it.value) || 0);
    const h = Math.max(1, Math.round((val / maxVal) * height));
    const x = chartX + idx * step;
    doc.fillColor(it.color || color).rect(x, baseY - h, barW, h).fill();
    doc.fillColor('#666666').fontSize(6).text(String(it.label).slice(0, 8), x, baseY + 3, {
      width: barW + 6,
      align: 'center',
    });
  });
  doc.fillColor('#111111').fontSize(7).text(`Max: ${cop(maxVal)}`, chartX + width - 90, baseY - height - 10);
  doc.x = 42;
  doc.y = baseY + 20;
}

function drawHorizontalBars(doc, items) {
  if (!items.length) return;
  ensureSpace(doc, items.length * 18 + 20);
  const startX = 42;
  const labelW = 140;
  const maxBarW = 280;
  const maxVal = Math.max(...items.map(i => Number(i.value) || 0), 1);

  for (const it of items) {
    const y = doc.y;
    const val = Math.max(0, Number(it.value) || 0);
    const w = Math.max(2, Math.round((val / maxVal) * maxBarW));
    doc.fillColor('#222222').fontSize(8).text(String(it.label).slice(0, 24), startX, y + 2, { width: labelW - 6 });
    doc.fillColor('#7E2A6B').rect(startX + labelW, y + 2, w, 10).fill();
    doc.fillColor('#444444').fontSize(8).text(it.formatted || cop(val), startX + labelW + w + 6, y + 2);
    doc.y = y + 16;
  }
  doc.x = startX;
}

function drawHeatmap(doc, heatmap) {
  if (!Array.isArray(heatmap) || heatmap.length === 0) {
    doc.text('Sin datos de ocupación en el periodo.');
    return;
  }
  ensureSpace(doc, 110);
  const days = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  const startX = 42;
  const labelW = 32;
  const cellW = 19;
  const cellH = 11;
  let y = doc.y;

  // Header horas pares
  doc.fontSize(6).fillColor('#666666');
  for (let h = 0; h < 24; h += 2) {
    doc.text(String(h).padStart(2, '0'), startX + labelW + h * cellW, y, { width: cellW * 2 });
  }
  y += 10;

  for (let d = 0; d < 7; d++) {
    doc.fillColor('#333333').fontSize(7).text(days[d], startX, y + 2, { width: labelW - 4 });
    for (let h = 0; h < 24; h++) {
      const cell = heatmap.find(c => Number(c.dia_semana) === d && Number(c.hora) === h);
      const pct = Number(cell?.ocupacion_pct) || 0;
      const color = pct >= 70 ? '#7E2A6B' : pct >= 40 ? '#B56CA3' : pct >= 15 ? '#DFC0D8' : '#F3EEF2';
      doc.fillColor(color).rect(startX + labelW + h * cellW, y, cellW - 1, cellH - 1).fill();
    }
    y += cellH;
  }
  doc.x = startX;
  doc.y = y + 8;
}

/**
 * Renderiza el PDF completo de 9 secciones en un Buffer.
 */
async function renderReportPdfBuffer({
  salonNombre = 'Salón',
  report = {},
  rango = {},
  revenue = {},
  occupancy = {},
  staff = {},
  retention = {},
  inventory = {},
  cashflow = {},
  insights = [],
}) {
  if (!PDFDocument) throw new Error('pdfkit no disponible');

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 42, size: 'A4' });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));

    // 1. PORTADA
    doc.fillColor('#7E2A6B').fontSize(22).font('Helvetica-Bold').text('Reporte Ejecutivo — Aura BI');
    doc.moveDown(0.3);
    doc.fillColor('#333333').fontSize(13).font('Helvetica').text(salonNombre);
    doc.fontSize(10).fillColor('#666666')
      .text(`Tipo: ${String(report.tipo || 'semanal').toUpperCase()}  |  Periodo: ${rango.desde || '—'} a ${rango.hasta || '—'}`)
      .text(`Generado: ${new Date(report.generado_en || Date.now()).toISOString().slice(0, 10)}`);
    doc.moveDown(0.8);

    // 2. RESUMEN EJECUTIVO
    drawSectionTitle(doc, 1, 'Resumen Ejecutivo');
    const tot = revenue.totales || {};
    doc.text(`Ingresos: ${cop(tot.ingresos || 0)}    |    Egresos: ${cop(tot.egresos || 0)}    |    Neto: ${cop(tot.neto || 0)}`);
    doc.text(`Ticket medio: ${cop(tot.ticketMedio || 0)}    |    Movimientos de caja: ${tot.movimientos || 0}`);
    doc.moveDown(0.4);
    const top3 = insights.slice(0, 3);
    if (top3.length) {
      doc.font('Helvetica-Bold').text('Top 3 Insights:');
      doc.font('Helvetica');
      top3.forEach((i, idx) => {
        doc.text(`${idx + 1}. [${String(i.severidad || '').toUpperCase()}] ${i.hallazgo || ''} (${cop(i.impacto_estimado_cop || 0)}/mes)`);
      });
    } else {
      doc.text('Sin insights activos en el periodo.');
    }

    // 3. INGRESOS
    drawSectionTitle(doc, 2, 'Ingresos y Top Servicios');
    const porDia = (revenue.porDia || []).slice(-14);
    if (porDia.length) {
      drawBarChart(doc, porDia.map(d => ({ label: String(d.fecha).slice(5, 10), value: d.ingresos })));
    } else {
      doc.text('Sin movimientos de ingresos por día en este periodo.');
    }
    const topServ = (revenue.topServicios || []).slice(0, 5);
    if (topServ.length) {
      drawSimpleTable(
        doc,
        ['Servicio', 'Categoría', 'Citas', 'Ingresos', 'Ticket'],
        topServ.map(s => [s.servicio || '—', s.categoria || '—', s.citas || 0, cop(s.ingresos || 0), cop(s.ticketMedio || 0)]),
        [170, 95, 50, 100, 95]
      );
    }

    // 4. AGENDA (HEATMAP)
    drawSectionTitle(doc, 3, 'Agenda — Ocupación por Día y Hora');
    drawHeatmap(doc, occupancy.heatmap || []);

    // 5. EQUIPO
    drawSectionTitle(doc, 4, 'Equipo — Ingreso por Profesional y Retail');
    const pros = (staff.profesionales || []).slice(0, 6);
    if (pros.length) {
      drawHorizontalBars(doc, pros.map(p => ({
        label: p.nombre || 'Profesional',
        value: p.ingresos_totales || p.ingresos_servicios || 0,
        formatted: `${cop(p.ingresos_totales || 0)} (Retail: ${cop(p.ingresos_retail || 0)})`,
      })));
    } else {
      doc.text('Sin datos de desempeño de equipo en el periodo.');
    }

    // 6. CLIENTES (COHORTES)
    drawSectionTitle(doc, 5, 'Clientes — Cohortes de Retención');
    const cohortes = (retention.cohortes || []).slice(0, 4);
    if (cohortes.length) {
      drawSimpleTable(
        doc,
        ['Cohorte', 'Nuevos', 'Mes 1', 'Mes 2', 'Mes 3'],
        cohortes.map(c => [c.mes_cohorte, c.total_clientes, `${c.mes_1_pct}%`, `${c.mes_2_pct}%`, `${c.mes_3_pct}%`]),
        [120, 90, 100, 100, 100]
      );
    } else {
      doc.text('Sin cohortes de retención registradas.');
    }

    // 7. INVENTARIO
    drawSectionTitle(doc, 6, 'Inventario — Top 5 Críticos / Rotación');
    const itemsInv = (inventory.items || []).slice(0, 5);
    if (itemsInv.length) {
      drawSimpleTable(
        doc,
        ['Producto', 'Stock Actual', 'Mínimo', 'Estado'],
        itemsInv.map(i => [i.nombre, i.stock_actual, i.stock_minimo, String(i.estado || '').toUpperCase()]),
        [240, 90, 90, 90]
      );
    } else {
      doc.text('Sin alertas de inventario en el periodo.');
    }

    // 8. CAJA (WATERFALL + TOP GASTOS)
    drawSectionTitle(doc, 7, 'Caja — Waterfall y Principales Gastos');
    const wf = cashflow.waterfall || [
      { etapa: 'INGRESOS', monto: tot.ingresos || 0, color: '#2E7D32' },
      { etapa: 'GASTOS', monto: tot.egresos || 0, color: '#9E4B3D' },
      { etapa: 'NETO', monto: Math.max(0, tot.neto || 0), color: '#1F1A15' },
    ];
    drawBarChart(doc, wf.map(w => ({
      label: w.etapa,
      value: Math.max(0, Number(w.monto) || 0),
      color: w.etapa === 'GASTOS' ? '#9E4B3D' : w.etapa === 'INGRESOS' ? '#2E7D32' : '#1F1A15',
    })), { width: 320, height: 80 });
    const topGastos = (cashflow.top_gastos || []).slice(0, 5);
    if (topGastos.length) {
      drawSimpleTable(
        doc,
        ['Concepto', 'Descripción', 'Monto'],
        topGastos.map(g => [g.concepto || 'GASTO', g.descripcion || '—', cop(g.monto || 0)]),
        [120, 270, 120]
      );
    }

    // 9. PLAN DE ACCIÓN
    drawSectionTitle(doc, 8, 'Plan de Acción');
    if (insights.length) {
      drawSimpleTable(
        doc,
        ['#', 'Acción', 'Responsable', 'Fecha', 'Impacto', 'Estado'],
        insights.map((ins, idx) => {
          const ap = typeof ins.accion_propuesta === 'string'
            ? (() => { try { return JSON.parse(ins.accion_propuesta); } catch (_) { return {}; } })()
            : (ins.accion_propuesta || {});
          return [
            idx + 1,
            ap.labelBoton || ins.hallazgo || '—',
            'Gerencia',
            ins.creado_en ? String(ins.creado_en).slice(0, 10) : (rango.hasta || '—'),
            cop(ins.impacto_estimado_cop || 0),
            String(ins.estado || 'nuevo').toUpperCase(),
          ];
        }),
        [24, 210, 72, 68, 76, 60]
      );
    } else {
      doc.text('Sin acciones pendientes en el plan.');
    }

    doc.end();
  });
}

module.exports = {
  renderReportPdfBuffer,
};
