'use strict';

// backend/src/services/auraInsightEngine.js
// Motor de insights: recibe métricas del salonAnalyticsService y genera insights accionables
// Reglas heurísticas puras (testables, sin LLM en MVP)

/**
 * @typedef {Object} Insight
 * @property {string} tipo - 'revenue'|'occupancy'|'retention'|'inventory'|'staff'|'cashflow'|'gap'|'cross_sell'
 * @property {string} severidad - 'critica'|'atencion'|'oportunidad'
 * @property {string} hallazgo - 1 frase en lenguaje gerente
 * @property {Object} evidencia - {query, params, rows[], resumen}
 * @property {Object} accionPropuesta - {tipo, parametros, labelBoton}
 * @property {number} impactoEstimadoCop - COP (positivo = ganancia, negativo = ahorro)
 * @property {number} confianza - 0-1
 * @property {Object} metadata - {periodoAnalisis, kpisClave}
 */

/**
 * Genera insights a partir de métricas brutas
 * @param {Object} metricas - Output de todas las queries de salonAnalyticsService
 * @returns {Insight[]}
 */
function generarInsights(metricas) {
  const insights = [];
  const { revenue, occupancy, staff, retention, inventory, cashflow, serviceProfitability, gaps, crossSell } = metricas;

  // ============================================================
  // REGLA 1: Servicio top rentable con baja ocupación → Bloquear agenda
  // ============================================================
  if (serviceProfitability?.servicios?.length && occupancy?.heatmap) {
    const topService = serviceProfitability.servicios[0]; // ya rankado por margen_hora
    const avgOccupancy = occupancy.resumen?.ocupacion_global_pct || 0;

    if (topService && topService.margen_hora > 0 && avgOccupancy < 50) {
      // Verificar si el servicio top tiene baja ocupación en sus horas
      const serviceName = topService.nombre;
      const topServ = serviceProfitability.servicios.slice(0, 5);
      const revPorDia = revenue?.porDia?.length ? revenue.porDia.slice(-7) : null;
      const graficoRegla1 = revPorDia
        ? {
            tipo: 'barGrouped',
            xLabels: revPorDia.map(d => String(d.fecha).slice(5)),
            series: [{ label: 'Ingresos (COP)', values: revPorDia.map(d => Number(d.ingresos) || 0) }],
          }
        : {
            tipo: 'barGrouped',
            xLabels: topServ.map(s => s.nombre),
            series: [{ label: 'Margen/hora (COP)', values: topServ.map(s => Number(s.margen_hora) || 0) }],
          };
      insights.push({
        tipo: 'revenue',
        severidad: 'oportunidad',
        hallazgo: `"${serviceName}" deja $${(topService.margen_hora / 1000).toFixed(0)}k/hora pero la ocupación global es ${avgOccupancy}%`,
        evidencia: {
          query: 'getServiceProfitability + getOccupancyHeatmap',
          resumen: `Top servicio: ${serviceName} (margen $${topService.margen_hora}/h, ranking #${topService.ranking_rentabilidad}). Ocupación global: ${avgOccupancy}%`
        },
        accionPropuesta: {
          tipo: 'bloquear_agenda',
          parametros: {
            servicio_id: topService.servicio_id,
            servicio_nombre: topService.nombre,
            duracion_horas: 2,
            horarios_sugeridos: ['14:00-16:00', '10:00-12:00'], // horas valle típicas
          },
          labelBoton: `Bloquear 2h/día para ${serviceName}`,
        },
        impactoEstimadoCop: Math.round(topService.margen_hora * 2 * 22), // 2h x 22 días laborales
        confianza: 0.75,
        metadata: {
          periodoAnalisis: { desde: serviceProfitability.periodo?.desde, hasta: serviceProfitability.periodo?.hasta },
          kpisClave: { margen_hora_top: topService.margen_hora, ocupacion_global: avgOccupancy },
          grafico: graficoRegla1,
        }
      });
    }
  }

  // ============================================================
  // REGLA 2: Stock crítico/agotado → Pedir ya
  // ============================================================
  if (inventory?.items?.length) {
    const criticos = inventory.items.filter(i => i.estado === 'critico' || i.estado === 'agotado');
    if (criticos.length > 0) {
      const nombres = criticos.slice(0, 5).map(i => i.nombre).join(', ');
      const topCrit = criticos.slice(0, 6);
      insights.push({
        tipo: 'inventory',
        severidad: criticos.some(i => i.estado === 'agotado') ? 'critica' : 'atencion',
        hallazgo: `${criticos.length} productos ${criticos.some(i => i.estado === 'agotado') ? 'agotados' : 'bajo mínimo'}: ${nombres}${criticos.length > 5 ? '...' : ''}`,
        evidencia: {
          query: 'getInventoryHealth',
          resumen: `${inventory.resumen?.criticos || 0} críticos, ${inventory.resumen?.agotados || 0} agotados de ${inventory.resumen?.total_activos} items`
        },
        accionPropuesta: {
          tipo: 'pedir_stock',
          parametros: {
            items: criticos.map(i => ({
              nombre: i.nombre,
              cantidad_sugerida: Math.max(i.stock_minimo * 2 - i.stock_actual, i.stock_minimo),
              proveedor: i.proveedor || 'Por definir',
            })),
          },
          labelBoton: 'Generar orden de compra',
        },
        impactoEstimadoCop: -criticos.reduce((s, i) => s + (i.costo_unitario * Math.max(i.stock_minimo, 1)), 0), // costo de la orden (negativo = gasto)
        confianza: 0.9,
        metadata: {
          periodoAnalisis: { desde: inventory.periodo?.desde, hasta: inventory.periodo?.hasta },
          kpisClave: { criticos: inventory.resumen?.criticos, agotados: inventory.resumen?.agotados },
          grafico: {
            tipo: 'horizontalBar',
            xLabels: topCrit.map(i => i.nombre),
            series: [{ label: 'Stock actual', values: topCrit.map(i => Number(i.stock_actual) || 0) }],
          },
        }
      });
    }
  }

  // ============================================================
  // REGLA 3: Retención día 30 < 40% → Reactivación automática
  // ============================================================
  if (retention?.cohortes?.length) {
    const ultimaCohorte = retention.cohortes[0];
    if (ultimaCohorte && ultimaCohorte.mes_1_pct < 40) {
      insights.push({
        tipo: 'retention',
        severidad: 'atencion',
        hallazgo: `Solo ${ultimaCohorte.mes_1_pct}% de clientes nuevos vuelve al mes 1 (objetivo: >40%)`,
        evidencia: {
          query: 'getClientRetention',
          resumen: `Cohorte ${ultimaCohorte.mes_cohorte}: ${ultimaCohorte.total_clientes} nuevos, mes 1: ${ultimaCohorte.mes_1_pct}%, mes 2: ${ultimaCohorte.mes_2_pct}%, mes 3: ${ultimaCohorte.mes_3_pct}%`
        },
        accionPropuesta: {
          tipo: 'crear_promo',
          parametros: {
            nombre: 'Bienvenida - 15% en 2da visita',
            segmento: 'clientes_nuevos_30d',
            descuento_pct: 15,
            validez_dias: 30,
            canal: 'whatsapp',
          },
          labelBoton: 'Activar reactivación WhatsApp',
        },
        impactoEstimadoCop: Math.round(ultimaCohorte.total_clientes * (1 - ultimaCohorte.mes_1_pct / 100) * 80000 * 0.15), // clientes perdidos * ticket * 15%
        confianza: 0.8,
        metadata: {
          periodoAnalisis: { desde: retention.periodo?.desde, hasta: retention.periodo?.hasta },
          kpisClave: { mes_1_pct: ultimaCohorte.mes_1_pct, conversion_funnel: retention.funnel?.conversion_pct },
          grafico: {
            tipo: 'cohort',
            xLabels: ['Total', 'Mes 1', 'Mes 2', 'Mes 3'],
            series: [{
              label: 'Retención',
              values: [
                Number(ultimaCohorte.total_clientes) || 0,
                Number(ultimaCohorte.mes_1_pct) || 0,
                Number(ultimaCohorte.mes_2_pct) || 0,
                Number(ultimaCohorte.mes_3_pct) || 0,
              ],
            }],
          },
        }
      });
    }
  }

  // ============================================================
  // REGLA 4: Huecos >2h en agenda → Promo horas valle
  // ============================================================
  if (gaps?.resumen?.horas_perdidas > 10) {
    const hasHeatmap = occupancy?.heatmap?.length === 168;
    const diasGaps = gaps.por_dia?.slice(0, 7) || [];
    const graficoGap = hasHeatmap
      ? {
          tipo: 'heatmap',
          xLabels: Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`),
          series: [{ label: 'Ocupación %', values: occupancy.heatmap.map(c => Number(c.ocupacion_pct) || 0) }],
        }
      : {
          tipo: 'barGrouped',
          xLabels: diasGaps.map(d => String(d.fecha).slice(5)),
          series: [{ label: 'Horas libres', values: diasGaps.map(d => Number(d.horas_libres) || 0) }],
        };
    insights.push({
      tipo: 'gap',
      severidad: 'oportunidad',
      hallazgo: `${gaps.resumen.horas_perdidas}h/semana sin citas (${gaps.resumen.total_huecos} huecos >2h) = ~$${(gaps.resumen.ingreso_estimado_perdido_cop / 1e6).toFixed(1)}M perdidos/mes`,
      evidencia: {
        query: 'getGapAnalysis',
        resumen: `${gaps.resumen.total_huecos} huecos, ${gaps.resumen.horas_perdidas}h libres. Top día: ${gaps.por_dia?.[0]?.fecha || 'N/A'} (${gaps.por_dia?.[0]?.horas_libres || 0}h)`
      },
      accionPropuesta: {
        tipo: 'crear_promo',
        parametros: {
          nombre: 'Horas Valle - 20% dto',
          franjas: gaps.por_dia?.slice(0, 3).map(d => ({ fecha: d.fecha, horas_libres: d.horas_libres })) || [],
          descuento_pct: 20,
          servicios_elegibles: 'todos',
        },
        labelBoton: 'Crear promo horas valle',
      },
      impactoEstimadoCop: Math.round(gaps.resumen.ingreso_estimado_perdido_cop * 0.3), // recuperar 30%
      confianza: 0.7,
      metadata: {
        periodoAnalisis: { desde: gaps.periodo?.desde, hasta: gaps.periodo?.hasta },
        kpisClave: { horas_perdidas: gaps.resumen.horas_perdidas, ingreso_perdido: gaps.resumen.ingreso_estimado_perdido_cop },
        grafico: graficoGap,
      }
    });
  }

  // ============================================================
  // REGLA 5: Profesional top retail 2.5x promedio → Incentivar + sombra
  // ============================================================
  if (staff?.profesionales?.length >= 2) {
    const top = staff.profesionales[0];
    const avgRetail = staff.profesionales.reduce((s, p) => s + (p.ingresos_retail || 0), 0) / staff.profesionales.length;
    if (top.ingresos_retail > avgRetail * 2.5) {
      const topPros = staff.profesionales.slice(0, 6);
      insights.push({
        tipo: 'staff',
        severidad: 'oportunidad',
        hallazgo: `${top.nombre} vende ${(top.ingresos_retail / avgRetail).toFixed(1)}x más retail que el promedio ($${(top.ingresos_retail / 1000).toFixed(0)}k vs $${(avgRetail / 1000).toFixed(0)}k)`,
        evidencia: {
          query: 'getStaffPerformance',
          resumen: `Top: ${top.nombre} (retail $${top.ingresos_retail}, attach ${top.retail_attach_pct}%). Promedio equipo: $${Math.round(avgRetail)}`
        },
        accionPropuesta: {
          tipo: 'incentivar_equipo',
          parametros: {
            profesional_id: top.user_id,
            profesional_nombre: top.nombre,
            tipo_incentivo: 'comision_extra_retail',
            valor_pct: 5, // 5% extra sobre retail
            duracion_meses: 3,
            incluye_sombra: true,
          },
          labelBoton: `Activar incentivo retail para ${top.nombre}`,
        },
        impactoEstimadoCop: Math.round(top.ingresos_retail * 0.2 * 3), // 20% uplift x 3 meses
        confianza: 0.7,
        metadata: {
          periodoAnalisis: { desde: staff.periodo?.desde, hasta: staff.periodo?.hasta },
          kpisClave: { top_retail: top.ingresos_retail, avg_retail: Math.round(avgRetail) },
          grafico: {
            tipo: 'horizontalBar',
            xLabels: topPros.map(p => p.nombre),
            series: [{ label: 'Retail (COP)', values: topPros.map(p => Number(p.ingresos_retail) || 0) }],
          },
        }
      });
    }
  }

  // ============================================================
  // REGLA 6: Gasto insumos creció >20% → Renegociar proveedores
  // ============================================================
  if (cashflow?.por_categoria) {
    const insumosMes = cashflow.por_categoria.find(c => c.concepto === 'INSUMO' && c.tipo === 'GASTO');
    // Necesitaríamos comparar con mes anterior; por ahora placeholder
    // En implementación real se pasaría mes anterior como parámetro extra
  }

  // ============================================================
  // REGLA 7: Cross-sell bajo en servicio top → Capacitar
  // ============================================================
  if (crossSell?.por_servicio?.length) {
    const topService = crossSell.por_servicio[0];
    if (topService && topService.attach_pct < crossSell.resumen?.attach_global_pct * 0.5) {
      const topServ = crossSell.por_servicio.slice(0, 6);
      insights.push({
        tipo: 'cross_sell',
        severidad: 'atencion',
        hallazgo: `"${topService.servicio}" tiene attach retail ${topService.attach_pct}% (global: ${crossSell.resumen.attach_global_pct}%)`,
        evidencia: {
          query: 'getCrossSellMetrics',
          resumen: `Servicio top: ${topService.servicio} (${topService.citas} citas, attach ${topService.attach_pct}%). Global: ${crossSell.resumen.attach_global_pct}%`
        },
        accionPropuesta: {
          tipo: 'capacitar_equipo',
          parametros: {
            servicio: topService.servicio,
            foco: 'recomendacion_productos_post_servicio',
            profesional_mentor: crossSell.por_profesional?.[0]?.profesional || 'Top performer',
          },
          labelBoton: 'Programar capacitación',
        },
        impactoEstimadoCop: Math.round(topService.citas * (topService.ticket_promedio_con_retail - topService.ticket_promedio_sin_retail) * 0.3),
        confianza: 0.65,
        metadata: {
          periodoAnalisis: { desde: crossSell.periodo?.desde, hasta: crossSell.periodo?.hasta },
          kpisClave: { attach_top: topService.attach_pct, attach_global: crossSell.resumen.attach_global_pct },
          grafico: {
            tipo: 'barGrouped',
            xLabels: topServ.map(s => s.servicio),
            series: [{ label: 'Attach %', values: topServ.map(s => Number(s.attach_pct) || 0) }],
          },
        }
      });
    }
  }

  // Ordenar por severidad (critica > atencion > oportunidad) y confianza
  const severidadOrder = { critica: 3, atencion: 2, oportunidad: 1 };
  return insights.sort((a, b) =>
    severidadOrder[b.severidad] - severidadOrder[a.severidad] || b.confianza - a.confianza
  );
}

/**
 * Genera insights para un período específico (wrapper para jobs)
 */
async function generarInsightsParaPeriodo(salonId, tenantId, periodo = 'semana', analyticsService) {
  const metricas = await Promise.all([
    analyticsService.runGetRevenueBreakdown(salonId, tenantId, periodo),
    analyticsService.runGetOccupancyHeatmap(salonId, tenantId, periodo),
    analyticsService.runGetStaffPerformance(salonId, tenantId, periodo),
    analyticsService.runGetClientRetention(salonId, tenantId, periodo),
    analyticsService.runGetInventoryHealth(salonId, tenantId, periodo),
    analyticsService.runGetCashFlow(salonId, tenantId, periodo),
    analyticsService.runGetServiceProfitability(salonId, tenantId, periodo),
    analyticsService.runGetGapAnalysis(salonId, tenantId, periodo),
    analyticsService.runGetCrossSellMetrics(salonId, tenantId, periodo),
  ]);

  const [revenue, occupancy, staff, retention, inventory, cashflow, serviceProfitability, gaps, crossSell] = metricas;

  return generarInsights({ revenue, occupancy, staff, retention, inventory, cashflow, serviceProfitability, gaps, crossSell });
}

module.exports = {
  generarInsights,
  generarInsightsParaPeriodo,
};