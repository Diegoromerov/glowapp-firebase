'use strict';

// backend/src/jobs/insightTimers.js
// Timers para jobs de Business Intelligence (insights automatizados)
// Se ejecutan dentro del proceso principal del backend (patrón loyaltyCron, backgroundWorkerService)

const {
  insightDailyJob,
  insightWeeklyJob,
  insightMonthlyJob,
  loopClosureJob,
  cleanupExpiredInsightsJob,
} = require('./insightCron');

let timers = [];

/**
 * Inicia los 5 timers de insights (check cada 5 min, ejecuta en horario CO)
 * Horarios en UTC (Colombia = UTC-5):
 * - Daily: 06:00 CO = 11:00 UTC
 * - Weekly: Lunes 07:00 CO = 12:00 UTC
 * - Monthly: Día 1 08:00 CO = 13:00 UTC
 * - Loop 7d: 03:00 CO = 08:00 UTC
 * - Loop 30d: Día 1 03:00 CO = 08:00 UTC
 * - Cleanup: 02:00 CO = 07:00 UTC
 */
function startInsightTimers() {
  if (process.env.NODE_ENV === 'test') {
    console.log('[INSIGHT-TIMERS] Test mode: timers no iniciados');
    return;
  }

  const checkInterval = 5 * 60 * 1000; // 5 min

  // Daily 06:00 CO = 11:00 UTC
  timers.push(setInterval(() => {
    const now = new Date();
    if (now.getUTCHours() === 11 && now.getUTCMinutes() < 5) {
      console.log('[INSIGHT-TIMERS] Ejecutando daily job...');
      insightDailyJob().catch(e => console.error('[DAILY] Error:', e));
    }
  }, checkInterval));

  // Weekly Lunes 07:00 CO = 12:00 UTC
  timers.push(setInterval(() => {
    const now = new Date();
    if (now.getUTCDay() === 1 && now.getUTCHours() === 12 && now.getUTCMinutes() < 5) {
      console.log('[INSIGHT-TIMERS] Ejecutando weekly job...');
      insightWeeklyJob().catch(e => console.error('[WEEKLY] Error:', e));
    }
  }, checkInterval));

  // Monthly Día 1 08:00 CO = 13:00 UTC
  timers.push(setInterval(() => {
    const now = new Date();
    if (now.getUTCDate() === 1 && now.getUTCHours() === 13 && now.getUTCMinutes() < 5) {
      console.log('[INSIGHT-TIMERS] Ejecutando monthly job...');
      insightMonthlyJob().catch(e => console.error('[MONTHLY] Error:', e));
    }
  }, checkInterval));

  // Loop Closure 7d - Daily 03:00 CO = 08:00 UTC
  timers.push(setInterval(() => {
    const now = new Date();
    if (now.getUTCHours() === 8 && now.getUTCMinutes() < 5) {
      console.log('[INSIGHT-TIMERS] Ejecutando loop closure 7d...');
      loopClosureJob(7).catch(e => console.error('[LOOP-7] Error:', e));
    }
  }, checkInterval));

  // Loop Closure 30d - Día 1 03:00 CO = 08:00 UTC
  timers.push(setInterval(() => {
    const now = new Date();
    if (now.getUTCDate() === 1 && now.getUTCHours() === 8 && now.getUTCMinutes() < 5) {
      console.log('[INSIGHT-TIMERS] Ejecutando loop closure 30d...');
      loopClosureJob(30).catch(e => console.error('[LOOP-30] Error:', e));
    }
  }, checkInterval));

  // Cleanup Daily 02:00 CO = 07:00 UTC
  timers.push(setInterval(() => {
    const now = new Date();
    if (now.getUTCHours() === 7 && now.getUTCMinutes() < 5) {
      console.log('[INSIGHT-TIMERS] Ejecutando cleanup...');
      cleanupExpiredInsightsJob().catch(e => console.error('[CLEANUP] Error:', e));
    }
  }, checkInterval));

  console.log('[INSIGHT-TIMERS] 5 jobs programados (check cada 5 min, horarios UTC)');
}

/**
 * Detiene todos los timers (para graceful shutdown)
 */
function stopInsightTimers() {
  timers.forEach(clearInterval);
  timers = [];
  console.log('[INSIGHT-TIMERS] Timers detenidos');
}

module.exports = { startInsightTimers, stopInsightTimers };