'use strict';

// backend/src/jobs/insightCron.js
// Jobs programados para Business Intelligence
// Ejecutar con: node src/jobs/insightCron.js [jobName]
// O configurar en pg_cron / cron externo

const { pool, systemPool } = require('../config/db');
const { runAsSystem } = require('../config/tenantRouting');
const insightOrchestrator = require('../services/insightOrchestrator');
const salonAnalyticsService = require('../services/salonAnalyticsService');
const { pushNotificationService } = require('../services/pushNotificationService');
const { whatsappOutboxService } = require('../services/whatsappOutboxService');

/**
 * Job diario - 06:00 CO
 * Genera insights operativos (caja, agenda, stock) y notifica push
 */
async function insightDailyJob() {
  console.log('[DAILY] Iniciando job diario de insights...');
  const inicio = Date.now();

  try {
    // Obtener todos los salones con AURA_BUSINESS activo
    const salonesRes = await pool.query(
      `SELECT s.id, s.business_profile_id, bp.tenant_id
         FROM salones s
         JOIN business_profiles bp ON bp.id = s.business_profile_id
        WHERE 'AURA_BUSINESS' = ANY(bp.entitlements)
          AND s.estado = 'ACTIVO'`
    );

    let procesados = 0, insightsGenerados = 0, notificacionesEnviadas = 0;

    for (const salon of salonesRes.rows) {
      try {
        const { id: salonId, tenant_id: tenantId } = salon;

        // Generar insights para "hoy" (operacional)
        const insights = await insightOrchestrator.generateInsights(salonId, tenantId, 'dia');
        insightsGenerados += insights.length;

        // Filtrar solo críticos y atención para notificar
        const urgentes = insights.filter(i => ['critica', 'atencion'].includes(i.severidad));

        if (urgentes.length > 0) {
          // Enviar push a dueño/admin
          const notif = await pushNotificationService.enviarATodosDelSalon(salonId, {
            titulo: '⚡ Aura detectó oportunidades hoy',
            cuerpo: `${urgentes.length} insight${urgentes.length > 1 ? 's' : ''} ${urgentes.some(i => i.severidad === 'critica') ? 'crítico(s)' : 'de atención'} requieren tu acción`,
            data: { tipo: 'insights_diarios', salonId, count: urgentes.length },
            accion: 'abrir_inteligencia',
          });
          if (notif.enviados > 0) notificacionesEnviadas += notif.enviados;

          // WhatsApp si tienen plantilla aprobada
          try {
            await whatsappOutboxService.encolarPlantilla(salonId, 'insights_diarios', {
              count: urgentes.length,
              top_hallazgo: urgentes[0]?.hallazgo?.substring(0, 80),
            });
          } catch (waErr) {
            console.warn(`[DAILY] WhatsApp falló para salon ${salonId}:`, waErr.message);
          }
        }

        procesados++;
      } catch (err) {
        console.error(`[DAILY] Error en salon ${salon.id}:`, err.message);
      }
    }

    const duracion = ((Date.now() - inicio) / 1000).toFixed(1);
    console.log(`[DAILY] Completado en ${duracion}s: ${procesados} salones, ${insightsGenerados} insights, ${notificacionesEnviadas} notificaciones`);

    return { procesados, insightsGenerados, notificacionesEnviadas, duracion };
  } catch (err) {
    console.error('[DAILY] Error fatal:', err);
    throw err;
  }
}

/**
 * Job semanal - Lunes 07:00 CO
 * Genera reporte semanal PDF y envía por WhatsApp/Email al dueño
 */
async function insightWeeklyJob() {
  console.log('[WEEKLY] Iniciando job semanal de reportes...');
  const inicio = Date.now();

  try {
    const salonesRes = await pool.query(
      `SELECT s.id, s.business_profile_id, bp.tenant_id, bp.nombre as salon_nombre,
              u.email as duenio_email, u.nombre as duenio_nombre, u.telefono as duenio_telefono
         FROM salones s
         JOIN business_profiles bp ON bp.id = s.business_profile_id
         JOIN memberships m ON m.business_profile_id = bp.id AND m.sub_rol = 'DUENO' AND m.status = 'ACTIVE'
         JOIN usuarios u ON u.id = m.user_id
        WHERE 'AURA_BUSINESS' = ANY(bp.entitlements)
          AND s.estado = 'ACTIVO'`
    );

    let procesados = 0, reportesGenerados = 0, whatsappsEnviados = 0, emailsEnviados = 0;

    for (const salon of salonesRes.rows) {
      try {
        const { id: salonId, tenant_id: tenantId, salon_nombre, duenio_email, duenio_nombre, duenio_telefono } = salon;

        // Generar reporte semanal (últimos 7 días)
        const hasta = new Date();
        const desde = new Date(hasta.getTime() - 7 * 24 * 60 * 60 * 1000);

        const report = await insightOrchestrator.generateReport(
          salonId, tenantId, 'semanal',
          desde.toISOString().split('T')[0],
          hasta.toISOString().split('T')[0],
          // Usuario sistema para generación automática
          0
        );

        reportesGenerados++;

        // Enviar WhatsApp al dueño
        if (duenio_telefono) {
          try {
            await whatsappOutboxService.encolarPlantilla(salonId, 'reporte_semanal', {
              salon_nombre,
              duenio_nombre,
              periodo: `${desde.toLocaleDateString('es-CO')} - ${hasta.toLocaleDateString('es-CO')}`,
              report_id: report.reportId,
            });
            whatsappsEnviados++;
          } catch (waErr) {
            console.warn(`[WEEKLY] WhatsApp falló para salon ${salonId}:`, waErr.message);
          }
        }

        // Enviar Email con link de descarga
        if (duenio_email) {
          try {
            await enviarEmailReporte(duenio_email, duenio_nombre, salon_nombre, report, desde, hasta);
            emailsEnviados++;
          } catch (emailErr) {
            console.warn(`[WEEKLY] Email falló para salon ${salonId}:`, emailErr.message);
          }
        }

        procesados++;
      } catch (err) {
        console.error(`[WEEKLY] Error en salon ${salon.id}:`, err.message);
      }
    }

    const duracion = ((Date.now() - inicio) / 1000).toFixed(1);
    console.log(`[WEEKLY] Completado en ${duracion}s: ${procesados} salones, ${reportesGenerados} reportes, ${whatsappsEnviados} WA, ${emailsEnviados} emails`);

    return { procesados, reportesGenerados, whatsappsEnviados, emailsEnviados, duracion };
  } catch (err) {
    console.error('[WEEKLY] Error fatal:', err);
    throw err;
  }
}

/**
 * Job mensual - Día 1 08:00 CO
 * Reporte mensual + benchmarks sectoriales (placeholder)
 */
async function insightMonthlyJob() {
  console.log('[MONTHLY] Iniciando job mensual...');
  const inicio = Date.now();

  try {
    const salonesRes = await pool.query(
      `SELECT s.id, s.business_profile_id, bp.tenant_id, bp.nombre as salon_nombre,
              u.email as duenio_email, u.nombre as duenio_nombre, u.telefono as duenio_telefono
         FROM salones s
         JOIN business_profiles bp ON bp.id = s.business_profile_id
         JOIN memberships m ON m.business_profile_id = bp.id AND m.sub_rol = 'DUENO' AND m.status = 'ACTIVE'
         JOIN usuarios u ON u.id = m.user_id
        WHERE 'AURA_BUSINESS' = ANY(bp.entitlements)
          AND s.estado = 'ACTIVO'`
    );

    let procesados = 0;

    for (const salon of salonesRes.rows) {
      try {
        const { id: salonId, tenant_id: tenantId } = salon;

        // Primer día del mes anterior
        const ahora = new Date();
        const mesPasado = new Date(ahora.getFullYear(), ahora.getMonth() - 1, 1);
        const finMesPasado = new Date(ahora.getFullYear(), ahora.getMonth(), 0);

        const report = await insightOrchestrator.generateReport(
          salonId, tenantId, 'mensual',
          mesPasado.toISOString().split('T')[0],
          finMesPasado.toISOString().split('T')[0],
          0
        );

        procesados++;
        console.log(`[MONTHLY] Reporte mensual generado para salon ${salonId}: ${report.reportId}`);
      } catch (err) {
        console.error(`[MONTHLY] Error en salon ${salon.id}:`, err.message);
      }
    }

    const duracion = ((Date.now() - inicio) / 1000).toFixed(1);
    console.log(`[MONTHLY] Completado en ${duracion}s: ${procesados} salones`);

    return { procesados, duracion };
  } catch (err) {
    console.error('[MONTHLY] Error fatal:', err);
    throw err;
  }
}

/**
 * Job de cierre de loop - Diario 03:00 CO
 * Compara resultados reales vs estimados de insights ejecutados hace 7/30 días
 */
async function loopClosureJob(diasAtras = 7) {
  console.log(`[LOOP] Cerrando loops de ${diasAtras} días...`);
  const inicio = Date.now();

  try {
    const cerrados = await insightOrchestrator.closeLoop(diasAtras);

    const duracion = ((Date.now() - inicio) / 1000).toFixed(1);
    console.log(`[LOOP] Completado en ${duracion}s: ${cerrados} loops cerrados`);

    return { cerrados, duracion };
  } catch (err) {
    console.error('[LOOP] Error fatal:', err);
    throw err;
  }
}

/**
 * Job de limpieza - Insights expirados
 */
async function cleanupExpiredInsightsJob() {
  console.log('[CLEANUP] Limpiando insights expirados...');
  const inicio = Date.now();

  try {
    const res = await pool.query(
      `UPDATE salon_insights
          SET estado = 'expirado'
        WHERE expira_en < NOW()
          AND estado IN ('nuevo', 'visto', 'programado')`
    );

    const duracion = ((Date.now() - inicio) / 1000).toFixed(1);
    console.log(`[CLEANUP] Completado en ${duracion}s: ${res.rowCount} insights marcados como expirados`);

    return { expirados: res.rowCount, duracion };
  } catch (err) {
    console.error('[CLEANUP] Error fatal:', err);
    throw err;
  }
}

/**
 * Envía email con reporte (placeholder - implementar con emailService real)
 */
async function enviarEmailReporte(email, nombre, salonNombre, report, desde, hasta) {
  // TODO: Implementar con emailService real
  console.log(`[EMAIL] Reporte enviado a ${email} para ${salonNombre} (reportId: ${report.reportId})`);
  return true;
}

/**
 * CLI entry point
 */
async function main() {
  const jobName = process.argv[2];

  const jobs = {
    daily: insightDailyJob,
    weekly: insightWeeklyJob,
    monthly: insightMonthlyJob,
    loop: () => loopClosureJob(7),
    loop30: () => loopClosureJob(30),
    cleanup: cleanupExpiredInsightsJob,
  };

  if (!jobName || !jobs[jobName]) {
    console.log('Uso: node src/jobs/insightCron.js [daily|weekly|monthly|loop|loop30|cleanup]');
    console.log('Jobs disponibles:');
    Object.keys(jobs).forEach(k => console.log(`  - ${k}`));
    process.exit(1);
  }

  console.log(`=== Iniciando job: ${jobName} ===`);
  try {
    await jobs[jobName]();
    console.log(`=== Job ${jobName} completado exitosamente ===`);
    process.exit(0);
  } catch (err) {
    console.error(`=== Job ${jobName} FALLÓ ===`);
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  insightDailyJob,
  insightWeeklyJob,
  insightMonthlyJob,
  loopClosureJob,
  cleanupExpiredInsightsJob,
};