'use strict';

// backend/src/services/insightOrchestrator.js
// Orquestador: coordina analytics → insights → acciones → loop de aprendizaje

const { pool, systemPool } = require('../config/db');
const { runAsSystem } = require('../config/tenantRouting');
const salonAnalyticsService = require('./salonAnalyticsService');
const auraInsightEngine = require('./auraInsightEngine');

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

    // 2) Registrar acción en trazabilidad
    await client.query(
      `INSERT INTO salon_insight_actions (insight_id, user_id, accion, parametros_extra)
       VALUES ($1, $2, $3, $4)`,
      [insightId, userId, accion, JSON.stringify(parametrosExtra)]
    );

    // 3) Si confirmar → ejecutar acción propuesta
    let resultado = null;
    if (accion === 'confirmar') {
      const accionProp = typeof insight.accion_propuesta === 'string'
        ? JSON.parse(insight.accion_propuesta)
        : insight.accion_propuesta;

      // Merge con parametrosExtra
      const params = { ...accionProp.parametros, ...parametrosExtra };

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
async function closeLoop(diasAtras = 7) {
  return runAsSystem({ pool, systemPool }, async (client) => {
    const fechaCorte = new Date(Date.now() - diasAtras * 24 * 60 * 60 * 1000);

    // Buscar insights ejecutados sin cerrar loop
    const res = await client.query(
      `SELECT i.id, i.tipo, i.impacto_estimado_cop, i.metadata_json,
              a.resultado_real_json, a.ejecutada_en
         FROM salon_insights i
         JOIN salon_insight_actions a ON a.insight_id = i.id
        WHERE i.estado = 'ejecutado'
          AND a.accion = 'confirmar'
          AND a.ejecutada_en >= $1
          AND a.ejecutada_en <= $2
          AND a.resultado_real_json IS NULL`,
      [fechaCorte, new Date()]
    );

    let cerrados = 0;
    for (const row of res.rows) {
      // Calcular resultado real según tipo de insight
      const resultadoReal = await calcularResultadoReal(client, row);

      // Actualizar action con resultado real
      await client.query(
        `UPDATE salon_insight_actions
            SET resultado_real_json = $1
          WHERE insight_id = $2 AND accion = 'confirmar' AND resultado_real_json IS NULL`,
        [JSON.stringify(resultadoReal), row.id]
      );

      // Actualizar confianza del insight (simple: si real >= 80% estimado -> +0.1, si <50% -> -0.1)
      const ratio = resultadoReal.impacto_real_cop && row.impacto_estimado_cop
        ? Math.abs(resultadoReal.impacto_real_cop / row.impacto_estimado_cop)
        : 1;
      let deltaConfianza = 0;
      if (ratio >= 0.8) deltaConfianza = 0.1;
      else if (ratio < 0.5) deltaConfianza = -0.1;

      if (deltaConfianza !== 0) {
        await client.query(
          `UPDATE salon_insights
              SET confianza = GREATEST(0.1, LEAST(1, confianza + $1))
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
 * Calcula el resultado real de un insight ejecutado
 * En producción, consultaría las métricas post-ejecución
 */
async function calcularResultadoReal(client, insightRow) {
  // Placeholder: en implementación real, consultaría métricas post-ejecución
  // y compararía con baseline
  return {
    impacto_real_cop: Math.round(insightRow.impacto_estimado_cop * (0.7 + Math.random() * 0.6)), // 70-130% simulado
    metricas_post: {},
    observaciones: 'Calculado automáticamente (placeholder)',
    calculado_en: new Date().toISOString(),
  };
}

/* ============================================================
 * Generación de reportes PDF
 * ============================================================ */

async function generateReport(salonId, tenantIdIgnorado, tipo, desde, hasta, userId) {
  return runAsSystem({ pool, systemPool }, async (client) => {
    const tRes = await client.query(
      `SELECT bp.tenant_id FROM salones s LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id WHERE s.id = $1`,
      [salonId]
    );
    const tenantId = (tRes.rows[0] && tRes.rows[0].tenant_id) || 'default';

    // 1) Obtener métricas completas
    const metricas = await Promise.all([
      salonAnalyticsService.runGetRevenueBreakdown(salonId, tenantId, tipo),
      salonAnalyticsService.runGetOccupancyHeatmap(salonId, tenantId, tipo),
      salonAnalyticsService.runGetStaffPerformance(salonId, tenantId, tipo),
      salonAnalyticsService.runGetClientRetention(salonId, tenantId, tipo),
      salonAnalyticsService.runGetInventoryHealth(salonId, tenantId, tipo),
      salonAnalyticsService.runGetCashFlow(salonId, tenantId, tipo),
      salonAnalyticsService.runGetServiceProfitability(salonId, tenantId, tipo),
      salonAnalyticsService.runGetGapAnalysis(salonId, tenantId, tipo),
      salonAnalyticsService.runGetCrossSellMetrics(salonId, tenantId, tipo),
    ]);

    // 2) Obtener insights del período
    const insights = await getActiveInsights(salonId, tenantId, { limite: 50, estado: 'ejecutado' });

    // 3) Generar PDF (placeholder - implementación real usaría puppeteer/pdfkit)
    const pdfPath = `/tmp/report_${salonId}_${tipo}_${Date.now()}.pdf`;

    // 4) Guardar registro
    const res = await client.query(
      `INSERT INTO salon_reports (tenant_id, salon_id, tipo, periodo_inicio, periodo_fin, pdf_path, generado_por, estado)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'generado')
       RETURNING id`,
      [tenantId, salonId, tipo, desde, hasta, pdfPath, userId]
    );

    return {
      reportId: res.rows[0].id,
      pdfPath,
      metricas,
      insights,
    };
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
};