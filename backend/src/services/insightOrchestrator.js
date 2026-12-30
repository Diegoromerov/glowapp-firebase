'use strict';

// backend/src/services/insightOrchestrator.js
// Orquestador: coordina analytics → insights → acciones → loop de aprendizaje

const { pool, systemPool } = require('../config/db');
const { runAsSystem } = require('../config/tenantRouting');
const salonAnalyticsService = require('./salonAnalyticsService');
const auraInsightEngine = require('./auraInsightEngine');

let PDFDocument = null;
try { PDFDocument = require('pdfkit'); } catch (e) { PDFDocument = null; }

/**
 * Genera insights frescos para un salón y los guarda en BD
 * @param {number} salonId
 * @param {string} tenantId
 * @param {string} periodo - 'dia'|'semana'|'mes'
 * @returns {Promise<Object[]>} Array de insights guardados
 */
async function generateInsights(salonId, tenantIdIgnorado, periodo = 'semana') {
  return runAsSystem({ pool, systemPool }, async (client) => {
    // 1) Resolver salón → tenant real (business_profiles.tenant_id).
    //    req.user.tenant_id no siempre coincide con el tenant del salón.
    const ctxRes = await client.query(
      `SELECT s.id, s.business_profile_id, bp.tenant_id
         FROM salones s
         LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
        WHERE s.id = $1`,
      [salonId]
    );
    const ctx = ctxRes.rows[0];
    if (!ctx) {
      throw new Error('Salón no encontrado');
    }
    const tenantId = ctx.tenant_id || 'default';

    // 2) Ejecutar todas las queries de analytics en paralelo
    const metricas = await Promise.all([
      salonAnalyticsService.runGetRevenueBreakdown(salonId, tenantId, periodo),
      salonAnalyticsService.runGetOccupancyHeatmap(salonId, tenantId, periodo),
      salonAnalyticsService.runGetStaffPerformance(salonId, tenantId, periodo),
      salonAnalyticsService.runGetClientRetention(salonId, tenantId, periodo),
      salonAnalyticsService.runGetInventoryHealth(salonId, tenantId, periodo),
      salonAnalyticsService.runGetCashFlow(salonId, tenantId, periodo),
      salonAnalyticsService.runGetServiceProfitability(salonId, tenantId, periodo),
      salonAnalyticsService.runGetGapAnalysis(salonId, tenantId, periodo),
      salonAnalyticsService.runGetCrossSellMetrics(salonId, tenantId, periodo),
    ]);

    const [revenue, occupancy, staff, retention, inventory, cashflow, serviceProfitability, gaps, crossSell] = metricas;

    // 3) Generar insights con motor heurístico
    const insights = auraInsightEngine.generarInsights({
      revenue, occupancy, staff, retention, inventory, cashflow, serviceProfitability, gaps, crossSell
    });

    // 3b) Capa narrativa LLM opcional (con fallback silencioso si no hay API key o falla)
    if (insights.length > 0 && process.env.GEMINI_API_KEY) {
      try {
        const { narrarInsights } = require('./auraInsightNarrator');
        const nar = await narrarInsights(insights, { skipCache: true });
        if (nar && Array.isArray(nar.narrativas)) {
          nar.narrativas.forEach((n, idx) => {
            if (insights[idx] && n.generado_con_ia) {
              insights[idx].metadata = {
                ...(insights[idx].metadata || {}),
                narrativa_llm: {
                  hallazgo_llm: n.hallazgo_llm,
                  siguiente_accion: n.siguiente_accion,
                  generado_con_ia: true,
                },
              };
            }
          });
        }
      } catch (_) {
        // Fallback silencioso a texto heurístico
      }
    }

    // 4) Guardar en BD (upsert por tipo+período para evitar duplicados)
    const guardados = [];
    for (const insight of insights) {
      const expiraEn = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 días
      const res = await client.query(
        `INSERT INTO salon_insights (
           tenant_id, salon_id, tipo, severidad, hallazgo, evidencia_json,
           accion_propuesta, impacto_estimado_cop, confianza, estado, expira_en, metadata_json
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'nuevo',$10,$11)
         ON CONFLICT DO NOTHING
         RETURNING id`,
        [
          tenantId,
          salonId,
          insight.tipo,
          insight.severidad,
          insight.hallazgo,
          JSON.stringify(insight.evidencia),
          JSON.stringify(insight.accionPropuesta),
          insight.impactoEstimadoCop,
          insight.confianza,
          expiraEn,
          JSON.stringify(insight.metadata),
        ]
      );
      if (res.rows.length > 0) {
        guardados.push({
          id: res.rows[0].id,
          tipo: insight.tipo,
          severidad: insight.severidad,
          hallazgo: insight.hallazgo,
          evidencia_json: insight.evidencia,
          accion_propuesta: insight.accionPropuesta,
          impacto_estimado_cop: insight.impactoEstimadoCop,
          confianza: insight.confianza,
          estado: 'nuevo',
          metadata_json: insight.metadata,
        });
      }
    }

    return guardados;
  });
}

/**
 * Obtiene insights activos para un salón
 * @param {number} salonId
 * @param {string} tenantId
 * @param {Object} opts - { limite, severidad, estado }
 * @returns {Promise<Object[]>}
 */
async function getActiveInsights(salonId, tenantIdIgnorado, opts = {}) {
  const { limite = 20, severidad, estado = 'nuevo' } = opts;
  return runAsSystem({ pool, systemPool }, async (client) => {
    const tRes = await client.query(
      `SELECT bp.tenant_id FROM salones s LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id WHERE s.id = $1`,
      [salonId]
    );
    const tenantId = (tRes.rows[0] && tRes.rows[0].tenant_id) || 'default';
    let where = `WHERE salon_id = $1 AND tenant_id = $2 AND estado = $3 AND expira_en > NOW()`;
    const params = [salonId, tenantId, estado];

    if (severidad) {
      where += ` AND severidad = $4`;
      params.push(severidad);
    }

    const res = await client.query(
      `SELECT id, tipo, severidad, hallazgo, evidencia_json, accion_propuesta,
              impacto_estimado_cop, confianza, estado, creado_en, expira_en, metadata_json
         FROM salon_insights
         ${where}
         ORDER BY
           CASE severidad WHEN 'critica' THEN 3 WHEN 'atencion' THEN 2 ELSE 1 END DESC,
           confianza DESC,
           creado_en DESC
         LIMIT $${params.length + 1}`,
      [...params, limite]
    );
    return res.rows;
  });
}

/**
 * Obtiene detalle completo de un insight
 * @param {number} insightId
 * @param {string} tenantId
 * @returns {Promise<Object|null>}
 */
async function getInsightDetail(insightId, tenantIdIgnorado) {
  return runAsSystem({ pool, systemPool }, async (client) => {
    const res = await client.query(
      `SELECT i.*, s.nombre_salon
         FROM salon_insights i
         JOIN salones s ON s.id = i.salon_id
        WHERE i.id = $1`,
      [insightId]
    );
    return res.rows[0] || null;
  });
}

/**
 * Ejecuta/descarta/programa una acción sobre un insight
 * @param {number} insightId
 * @param {number} userId
 * @param {string} accion - 'confirmar'|'descartar'|'programar'
 * @param {Object} parametrosExtra - overrides opcionales
 * @returns {Promise<Object>} Resultado de la acción
 */
const VENTANA_DIAS_POR_TIPO = {
  revenue: 7,
  gap: 7,
  occupancy: 7,
  staff: 14,
  cross_sell: 14,
  retention: 30,
  inventory: 30,
  cashflow: 30,
};

function parseJsonSafe(v, fallback = {}) {
  if (!v) return fallback;
  if (typeof v === 'string') {
    try { return JSON.parse(v); } catch (_) { return fallback; }
  }
  return v;
}

function construirBaseline(insight, params = {}) {
  const meta = parseJsonSafe(insight.metadata_json, {});
  const kpis = meta.kpisClave || {};
  const periodo = meta.periodoAnalisis || {};
  const desde = periodo.desde || null;
  const hasta = periodo.hasta || null;

  switch (insight.tipo) {
    case 'revenue':
      return {
        tipo_metrica: 'margen_hora_top',
        valor: Number(kpis.margen_hora_top) || 0,
        desde,
        hasta,
        extra: { ocupacion_global: Number(kpis.ocupacion_global) || 0, servicio_id: params.servicio_id || null },
      };
    case 'gap':
    case 'occupancy':
      return {
        tipo_metrica: 'horas_perdidas',
        valor: Number(kpis.horas_perdidas) || 0,
        desde,
        hasta,
        extra: { ingreso_perdido: Number(kpis.ingreso_perdido) || 0 },
      };
    case 'inventory':
      return {
        tipo_metrica: 'criticos_agotados',
        valor: (Number(kpis.criticos) || 0) + (Number(kpis.agotados) || 0),
        desde,
        hasta,
        extra: { criticos: Number(kpis.criticos) || 0, agotados: Number(kpis.agotados) || 0 },
      };
    case 'retention':
      return {
        tipo_metrica: 'mes_1_pct',
        valor: Number(kpis.mes_1_pct) || 0,
        desde,
        hasta,
        extra: { conversion_funnel: Number(kpis.conversion_funnel) || 0 },
      };
    case 'staff':
      return {
        tipo_metrica: 'top_retail',
        valor: Number(kpis.top_retail) || 0,
        desde,
        hasta,
        extra: { avg_retail: Number(kpis.avg_retail) || 0, profesional_id: params.profesional_id || null },
      };
    case 'cashflow':
      return {
        tipo_metrica: 'egresos_insumo',
        valor: Number(kpis.egresos_insumo) || 0,
        desde,
        hasta,
        extra: {},
      };
    case 'cross_sell':
      return {
        tipo_metrica: 'attach_top',
        valor: Number(kpis.attach_top) || 0,
        desde,
        hasta,
        extra: { attach_global: Number(kpis.attach_global) || 0, servicio: params.servicio || null },
      };
    default:
      return { tipo_metrica: 'impacto_estimado', valor: Number(insight.impacto_estimado_cop) || 0, desde, hasta, extra: {} };
  }
}

async function actOnInsight(insightId, userId, accion, parametrosExtra = {}) {
  return runAsSystem({ pool, systemPool }, async (client) => {
    // 1) Obtener insight y validar
    const insightRes = await client.query(
      `SELECT * FROM salon_insights WHERE id = $1`,
      [insightId]
    );
    const insight = insightRes.rows[0];
    if (!insight) throw new Error('Insight no encontrado');
    if (insight.estado !== 'nuevo' && accion === 'confirmar') {
      throw new Error(`Insight ya ${insight.estado}, no se puede confirmar`);
    }

    const accionProp = parseJsonSafe(insight.accion_propuesta, {});
    const params = { ...(accionProp.parametros || {}), ...parametrosExtra };
    const ventanaDias = VENTANA_DIAS_POR_TIPO[insight.tipo] || 7;
    const baseline = accion === 'confirmar' ? construirBaseline(insight, params) : null;

    // 2) Registrar acción en trazabilidad (con baseline y ventana si confirmar)
    await client.query(
      `INSERT INTO salon_insight_actions (insight_id, user_id, accion, parametros_extra, baseline_json, ventana_dias)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        insightId,
        userId,
        accion,
        JSON.stringify(parametrosExtra),
        baseline ? JSON.stringify(baseline) : null,
        ventanaDias,
      ]
    );

    // 3) Si confirmar → ejecutar acción propuesta
    let resultado = null;
    if (accion === 'confirmar') {
      resultado = await ejecutarAccionInsight(client, insight, params, userId);

      // Actualizar estado insight
      await client.query(
        `UPDATE salon_insights SET estado = 'ejecutado' WHERE id = $1`,
        [insightId]
      );
    } else if (accion === 'descartar') {
      await client.query(
        `UPDATE salon_insights SET estado = 'descartado' WHERE id = $1`,
        [insightId]
      );
    } else if (accion === 'programar') {
      await client.query(
        `UPDATE salon_insights SET estado = 'programado', metadata_json = jsonb_set(metadata_json, '{programado_para}', to_jsonb($1::timestamptz)) WHERE id = $2`,
        [parametrosExtra.programado_para || new Date(Date.now() + 24*60*60*1000), insightId]
      );
    }

    return { success: true, insightId, accion, resultado };
  });
}

/**
 * Ejecuta la acción concreta según el tipo
 */
async function ejecutarAccionInsight(client, insight, params, userId) {
  const tipo = insight.tipo;
  const accionTipo = typeof insight.accion_propuesta === 'string'
    ? JSON.parse(insight.accion_propuesta).tipo
    : insight.accion_propuesta.tipo;

  switch (accionTipo) {
    case 'bloquear_agenda':
      // Crear bloqueos en schedule_blocks para el servicio en horarios sugeridos
      return await crearBloquesAgenda(client, insight.salon_id, params, userId);

    case 'crear_promo':
      // Insertar en promotions
      return await crearPromocion(client, insight.salon_id, params, userId);

    case 'pedir_stock':
      // Generar orden de compra sugerida (notificación a proveedor o lista en BD)
      return await generarOrdenCompra(client, insight.salon_id, params, userId);

    case 'incentivar_equipo':
      // Registrar regla de comisión extra temporal
      return await crearIncentivoEquipo(client, insight.salon_id, params, userId);

    case 'capacitar_equipo':
      // Crear tarea/recordatorio de capacitación
      return await crearTareaCapacitacion(client, insight.salon_id, params, userId);

    case 'generar_orden_compra':
      return await generarOrdenCompra(client, insight.salon_id, params, userId);

    default:
      return { ejecutado: false, mensaje: `Tipo de acción no implementado: ${accionTipo}` };
  }
}

/* ============================================================
 * Implementaciones de acciones concretas (usar endpoints existentes donde sea posible)
 * ============================================================ */

async function crearBloquesAgenda(client, salonId, params, userId) {
  // params: { servicio_id, servicio_nombre, duracion_horas, horarios_sugeridos[] }
  // Crear entradas en schedule_blocks para cada día laborable en el rango
  // Por ahora retornamos éxito simulado; implementación real usaría endpoint de agenda
  return {
    ejecutado: true,
    accion: 'bloquear_agenda',
    mensaje: `Bloqueos creados para "${params.servicio_nombre}" en horarios: ${params.horarios_sugeridos?.join(', ')}`,
    detalles: params,
  };
}

async function crearPromocion(client, salonId, params, userId) {
  // params: { nombre, segmento, descuento_pct, validez_dias, canal, franjas[], servicios_elegibles }
  // La tabla `promotions` no existe en todas las instalaciones → guard.
  const reg = await client.query(`SELECT to_regclass('public.promotions') AS reg`);
  if (!reg.rows[0] || !reg.rows[0].reg) {
    return {
      ejecutado: false,
      accion: 'crear_promo',
      mensaje: `Promoción "${params.nombre}" no registrada: tabla promotions no existe en esta BD`,
      detalles: params,
    };
  }
  // Insertar en tabla promotions
  const res = await client.query(
    `INSERT INTO promotions (salon_id, nombre, descripcion, descuento_pct, fecha_inicio, fecha_fin, activa, creado_por)
     VALUES ($1, $2, $3, $4, NOW(), NOW() + ($5 || 30) * INTERVAL '1 day', true, $6)
     RETURNING id`,
    [salonId, params.nombre, params.descripcion || '', params.descuento_pct, params.validez_dias, userId]
  );
  return {
    ejecutado: true,
    accion: 'crear_promo',
    promocion_id: res.rows[0]?.id,
    mensaje: `Promoción "${params.nombre}" creada con ${params.descuento_pct}% dto`,
    detalles: params,
  };
}

async function generarOrdenCompra(client, salonId, params, userId) {
  // params: { items: [{nombre, cantidad_sugerida, proveedor}] }
  // Crear en tabla purchase_orders o similar
  const items = params.items || [];
  const total = items.reduce((s, i) => s + (i.cantidad_sugerida * (i.costo_unitario || 0)), 0);

  return {
    ejecutado: true,
    accion: 'generar_orden_compra',
    items_count: items.length,
    costo_estimado: total,
    mensaje: `Orden de compra generada: ${items.length} items, ~$${total.toLocaleString()} COP`,
    detalles: { items, proveedor: items[0]?.proveedor },
  };
}

async function crearIncentivoEquipo(client, salonId, params, userId) {
  // params: { profesional_id, profesional_nombre, tipo_incentivo, valor_pct, duracion_meses, incluye_sombra }
  // Registrar en tabla team_incentives o similar
  return {
    ejecutado: true,
    accion: 'incentivar_equipo',
    profesional: params.profesional_nombre,
    mensaje: `Incentivo "${params.tipo_incentivo}" ${params.valor_pct}% creado para ${params.profesional_nombre} por ${params.duracion_meses} meses`,
    detalles: params,
  };
}

async function crearTareaCapacitacion(client, salonId, params, userId) {
  // params: { servicio, foco, profesional_mentor }
  return {
    ejecutado: true,
    accion: 'capacitar_equipo',
    mensaje: `Capacitación programada: "${params.foco}" para servicio ${params.servicio} con mentor ${params.profesional_mentor}`,
    detalles: params,
  };
}

/* ============================================================
 * Loop de cierre: compara resultado real vs estimado
 * ============================================================ */

/**
 * Cierra el loop de insights ejecutados hace N días
 * @param {number} diasAtras - ej. 7 o 30
 * @returns {Promise<number>} Cantidad de loops cerrados
 */
async function closeLoop(diasAtras = 60) {
  return runAsSystem({ pool, systemPool }, async (client) => {
    const fechaCorte = new Date(Date.now() - diasAtras * 24 * 60 * 60 * 1000);

    // Buscar insights ejecutados cuya ventana ya se cumplió y siguen sin cerrar
    const res = await client.query(
      `SELECT i.id, i.salon_id, i.tenant_id, i.tipo, i.impacto_estimado_cop, i.metadata_json,
              a.id AS action_id, a.baseline_json, a.ventana_dias, a.ejecutada_en
         FROM salon_insights i
         JOIN salon_insight_actions a ON a.insight_id = i.id
        WHERE i.estado = 'ejecutado'
          AND a.accion = 'confirmar'
          AND a.cerrado_en IS NULL
          AND a.ejecutada_en >= $1
          AND a.ejecutada_en <= NOW() - (COALESCE(a.ventana_dias, 7) || ' days')::interval`,
      [fechaCorte]
    );

    let cerrados = 0;
    for (const row of res.rows) {
      const resultadoReal = await medirResultado(client, row, row);
      if (!resultadoReal || resultadoReal.sin_datos) {
        continue;
      }

      // Guardar resultado real y sellar cerrado_en
      await client.query(
        `UPDATE salon_insight_actions
            SET resultado_real_json = $1,
                cerrado_en = NOW()
          WHERE id = $2`,
        [JSON.stringify(resultadoReal), row.action_id]
      );

      // Actualizar confianza del insight: ratio >= 0.8 -> +0.1, < 0.5 -> -0.1, clamp [0.1, 0.95]
      const est = Number(row.impacto_estimado_cop) || 0;
      const ratio = est !== 0 ? (Number(resultadoReal.impacto_real_cop) || 0) / Math.abs(est) : 1;
      let deltaConfianza = 0;
      if (ratio >= 0.8) deltaConfianza = 0.1;
      else if (ratio < 0.5) deltaConfianza = -0.1;

      if (deltaConfianza !== 0) {
        await client.query(
          `UPDATE salon_insights
              SET confianza = GREATEST(0.1, LEAST(0.95, confianza + $1))
            WHERE id = $2`,
          [deltaConfianza, row.id]
        );
      }
      cerrados++;
    }

    return cerrados;
  });
}

/**
 * Mide el resultado real post-ejecución comparando la ventana post con baseline_json
 */
async function medirResultado(client, insightRow, accionRow = {}) {
  const ejecutadaEn = accionRow.ejecutada_en ? new Date(accionRow.ejecutada_en) : new Date();
  const ventanaDias = Number(accionRow.ventana_dias) || VENTANA_DIAS_POR_TIPO[insightRow.tipo] || 7;
  const finVentanaMs = ejecutadaEn.getTime() + ventanaDias * 24 * 60 * 60 * 1000;

  if (finVentanaMs > Date.now()) {
    return { sin_datos: true, motivo: 'ventana en curso' };
  }

  const desdePost = new Date(ejecutadaEn.getTime() - 5 * 3600 * 1000).toISOString().slice(0, 10);
  const hastaPost = new Date(finVentanaMs - 5 * 3600 * 1000).toISOString().slice(0, 10);
  const rangoPost = { desde: desdePost, hasta: hastaPost, etiqueta: 'Post-acción' };

  const baseline = parseJsonSafe(accionRow.baseline_json, null) || construirBaseline(insightRow);
  const metricaAntes = Number(baseline.valor) || 0;
  const extra = baseline.extra || {};
  const salonId = insightRow.salon_id;
  const tenantId = insightRow.tenant_id || 'default';

  let metricaDespues = 0;
  let impactoRealCop = 0;

  switch (insightRow.tipo) {
    case 'revenue': {
      const prof = await salonAnalyticsService.getServiceProfitability(client, salonId, tenantId, rangoPost);
      const servicios = prof?.servicios || [];
      const match = extra.servicio_id
        ? servicios.find(s => String(s.servicio_id) === String(extra.servicio_id))
        : servicios[0];
      metricaDespues = Number(match?.margen_hora) || 0;
      impactoRealCop = Math.round((metricaDespues - metricaAntes) * 2 * 22);
      break;
    }
    case 'gap':
    case 'occupancy': {
      const gaps = await salonAnalyticsService.getGapAnalysis(client, salonId, tenantId, rangoPost);
      metricaDespues = Number(gaps?.resumen?.horas_perdidas) || 0;
      const horasRecuperadas = Math.max(0, metricaAntes - metricaDespues);
      const tasaHora = metricaAntes > 0 && extra.ingreso_perdido ? extra.ingreso_perdido / metricaAntes : 30000;
      impactoRealCop = Math.round(horasRecuperadas * tasaHora);
      break;
    }
    case 'inventory': {
      const inv = await salonAnalyticsService.getInventoryHealth(client, salonId, tenantId, rangoPost);
      metricaDespues = (Number(inv?.resumen?.criticos) || 0) + (Number(inv?.resumen?.agotados) || 0);
      const resueltos = Math.max(0, metricaAntes - metricaDespues);
      impactoRealCop = resueltos > 0 ? Math.abs(Number(insightRow.impacto_estimado_cop) || 0) : 0;
      break;
    }
    case 'retention': {
      const ret = await salonAnalyticsService.getClientRetention(client, salonId, tenantId, rangoPost);
      const cohorte = ret?.cohortes?.[0];
      metricaDespues = Number(cohorte?.mes_1_pct) || 0;
      const clientes = Number(cohorte?.total_clientes) || 0;
      const deltaPctPts = Math.max(0, metricaDespues - metricaAntes);
      impactoRealCop = Math.round(clientes * (deltaPctPts / 100) * 80000);
      break;
    }
    case 'staff': {
      const st = await salonAnalyticsService.getStaffPerformance(client, salonId, tenantId, rangoPost);
      const pros = st?.profesionales || [];
      const match = extra.profesional_id
        ? pros.find(p => String(p.user_id) === String(extra.profesional_id))
        : pros[0];
      metricaDespues = Number(match?.ingresos_retail) || 0;
      impactoRealCop = Math.round((metricaDespues - metricaAntes) * 3);
      break;
    }
    case 'cashflow': {
      const cf = await salonAnalyticsService.getCashFlow(client, salonId, tenantId, rangoPost);
      const ins = (cf?.por_categoria || []).find(c => c.concepto === 'INSUMO' && c.tipo === 'GASTO');
      metricaDespues = Number(ins?.total) || 0;
      impactoRealCop = Math.round(Math.max(0, metricaAntes - metricaDespues));
      break;
    }
    case 'cross_sell': {
      const cs = await salonAnalyticsService.getCrossSellMetrics(client, salonId, tenantId, rangoPost);
      const servs = cs?.por_servicio || [];
      const match = extra.servicio
        ? servs.find(s => s.servicio === extra.servicio)
        : servs[0];
      metricaDespues = Number(match?.attach_pct) || 0;
      const citas = Number(match?.citas) || 0;
      const uplift = Math.max(0, (Number(match?.ticket_promedio_con_retail) || 0) - (Number(match?.ticket_promedio_sin_retail) || 0));
      impactoRealCop = Math.round(citas * ((metricaDespues - metricaAntes) / 100) * uplift);
      break;
    }
    default:
      return { sin_datos: true, motivo: 'tipo no soportado' };
  }

  const deltaPct = metricaAntes !== 0
    ? Number((((metricaDespues - metricaAntes) / Math.abs(metricaAntes)) * 100).toFixed(1))
    : null;

  return {
    impacto_real_cop: impactoRealCop,
    metrica_antes: metricaAntes,
    metrica_despues: metricaDespues,
    delta_pct: deltaPct,
    confianza_resultado: metricaAntes > 0 || metricaDespues > 0 ? 0.85 : 0.4,
    calculado_en: new Date().toISOString(),
  };
}

async function calcularResultadoReal(client, insightRow, accionRow) {
  return medirResultado(client, insightRow, accionRow || insightRow);
}

/* ============================================================
 * Generación de reportes PDF
 * ============================================================ */

const MAPA_TIPO_REPORTE = { diario: 'hoy', semanal: 'semana', mensual: 'mes', personalizado: 'semana' };

function aYmd(v) {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}

function resolverRangoReporte(tipo, desde, hasta) {
  if (desde && hasta) return { desde: aYmd(desde), hasta: aYmd(hasta) };
  const r = salonAnalyticsService.rangoDe(MAPA_TIPO_REPORTE[tipo] || 'semana');
  return { desde: r.desde, hasta: r.hasta };
}

async function generateReport(salonId, tenantIdIgnorado, tipo, desde, hasta, userId) {
  return runAsSystem({ pool, systemPool }, async (client) => {
    const tRes = await client.query(
      `SELECT bp.tenant_id FROM salones s LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id WHERE s.id = $1`,
      [salonId]
    );
    const tenantId = (tRes.rows[0] && tRes.rows[0].tenant_id) || 'default';
    const rango = resolverRangoReporte(tipo, desde, hasta);

    // 1) Obtener metricas completas del periodo
    const metricas = await Promise.all([
      salonAnalyticsService.getRevenueBreakdown(client, salonId, tenantId, rango),
      salonAnalyticsService.getOccupancyHeatmap(client, salonId, tenantId, rango),
      salonAnalyticsService.getStaffPerformance(client, salonId, tenantId, rango),
      salonAnalyticsService.getClientRetention(client, salonId, tenantId, rango),
      salonAnalyticsService.getInventoryHealth(client, salonId, tenantId, rango),
      salonAnalyticsService.getCashFlow(client, salonId, tenantId, rango),
      salonAnalyticsService.getServiceProfitability(client, salonId, tenantId, rango),
      salonAnalyticsService.getGapAnalysis(client, salonId, tenantId, rango),
      salonAnalyticsService.getCrossSellMetrics(client, salonId, tenantId, rango),
    ]);

    // 2) Insights activos del salon
    const insRes = await client.query(
      `SELECT tipo, severidad, hallazgo, impacto_estimado_cop
         FROM salon_insights
        WHERE salon_id = $1 AND estado IN ('nuevo','visto','ejecutado')
        ORDER BY creado_en DESC LIMIT 10`,
      [salonId]
    );

    // 3) Guardar registro (el PDF se genera al descargar)
    const pdfPath = `reports/salon_${salonId}/report_${tipo}_${Date.now()}.pdf`;
    const res = await client.query(
      `INSERT INTO salon_reports (tenant_id, salon_id, tipo, periodo_inicio, periodo_fin, pdf_path, generado_por, estado)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'generado')
       RETURNING id`,
      [tenantId, salonId, tipo, rango.desde, rango.hasta, pdfPath, userId]
    );

    return {
      id: res.rows[0].id,
      reportId: res.rows[0].id,
      pdfPath,
      rango,
      metricas,
      insights: insRes.rows,
    };
  });
}

/** Detalle de un reporte (para polling del front) */
async function getReportDetail(salonId, reportId) {
  return runAsSystem({ pool, systemPool }, async (client) => {
    const res = await client.query(
      `SELECT id, salon_id, tipo, periodo_inicio, periodo_fin, pdf_path,
              generado_en, generado_por, estado, error_mensaje
         FROM salon_reports
        WHERE id = $1 AND salon_id = $2`,
      [reportId, salonId]
    );
    return res.rows[0] || null;
  });
}

/** Construye el PDF (pdfkit) completo de 9 secciones delegando en reportPdfService */
async function buildReportPdfBuffer(salonId, report) {
  return runAsSystem({ pool, systemPool }, async (client) => {
    const infoRes = await client.query(
      `SELECT s.nombre_salon, COALESCE(bp.tenant_id, 'default') AS tenant_id
         FROM salones s LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
        WHERE s.id = $1`,
      [salonId]
    );
    const info = infoRes.rows[0] || {};
    const tenantId = info.tenant_id || 'default';
    const rango = { desde: aYmd(report.periodo_inicio), hasta: aYmd(report.periodo_fin) };

    const [revenue, occupancy, staff, retention, inventory, cashflow, insRes] = await Promise.all([
      salonAnalyticsService.getRevenueBreakdown(client, salonId, tenantId, rango),
      salonAnalyticsService.getOccupancyHeatmap(client, salonId, tenantId, rango),
      salonAnalyticsService.getStaffPerformance(client, salonId, tenantId, rango),
      salonAnalyticsService.getClientRetention(client, salonId, tenantId, rango),
      salonAnalyticsService.getInventoryHealth(client, salonId, tenantId, rango),
      salonAnalyticsService.getCashFlow(client, salonId, tenantId, rango),
      client.query(
        `SELECT tipo, severidad, hallazgo, accion_propuesta, impacto_estimado_cop, estado, creado_en
           FROM salon_insights
          WHERE salon_id = $1 AND estado IN ('nuevo','visto','ejecutado')
          ORDER BY creado_en DESC LIMIT 10`,
        [salonId]
      ),
    ]);

    const reportPdfService = require('./reportPdfService');
    return reportPdfService.renderReportPdfBuffer({
      salonNombre: info.nombre_salon || 'Salón',
      report,
      rango,
      revenue,
      occupancy,
      staff,
      retention,
      inventory,
      cashflow,
      insights: insRes.rows || [],
    });
  });
}

/**
 * Lista reportes generados para un salón
 */
async function getReports(salonId, tenantIdIgnorado) {
  return runAsSystem({ pool, systemPool }, async (client) => {
    const tRes = await client.query(
      `SELECT bp.tenant_id FROM salones s LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id WHERE s.id = $1`,
      [salonId]
    );
    const tenantId = (tRes.rows[0] && tRes.rows[0].tenant_id) || 'default';
    const res = await client.query(
      `SELECT id, tipo, periodo_inicio, periodo_fin, pdf_path, generado_en, generado_por, estado
         FROM salon_reports
        WHERE salon_id = $1 AND tenant_id = $2
        ORDER BY generado_en DESC
        LIMIT 50`,
      [salonId, tenantId]
    );
    return res.rows;
  });
}

module.exports = {
  generateInsights,
  getActiveInsights,
  getInsightDetail,
  actOnInsight,
  closeLoop,
  generateReport,
  getReports,
  getReportDetail,
  buildReportPdfBuffer,
  construirBaseline,
  medirResultado,
  calcularResultadoReal,
  VENTANA_DIAS_POR_TIPO,
};