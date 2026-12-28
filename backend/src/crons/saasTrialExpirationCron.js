// backend/src/crons/saasTrialExpirationCron.js
//
// Cron diario de vencimiento de la prueba gratuita (FREE_TRIAL -> FREEMIUM).
// Reutiliza la lógica SQL/auditoría de src/jobs/saasFreeTrialExpirationCron.js
// (misma función que usa `npm run saas:expire-trials`).
//
// Guardias:
//   - DISABLE_BACKGROUND_JOBS=true  -> no programa timers (CI, arneses, E2E).
//   - SAAS_TRIAL_CRON_INITIAL_DELAY_MS (default 15000): primera corrida tras
//     el arranque, para no competir con las migraciones.
//   - SAAS_TRIAL_CRON_INTERVAL_MS (default 24 h).
//   - SAAS_TRIAL_CRON_TENANT_ID (opcional, solo para pruebas manuales).
//
// Los errores se registran en JSON y nunca tumban el proceso.

'use strict';

const { runSaasFreeTrialExpirationCron } = require('../jobs/saasFreeTrialExpirationCron');

let timer = null;

async function ejecutarUnaVez({ env = process.env } = {}) {
  try {
    const resultado = await runSaasFreeTrialExpirationCron({
      tenantId: env.SAAS_TRIAL_CRON_TENANT_ID || null,
    });
    if (resultado && resultado.expired_tenants > 0) {
      console.log(JSON.stringify({ evento: 'saas_trial_expired_cron', ...resultado }));
    }
    return resultado;
  } catch (e) {
    const error = String((e && e.message) || e).slice(0, 200);
    console.error(JSON.stringify({ evento: 'saas_trial_expired_cron_error', error }));
    return { error };
  }
}

function iniciarSaasTrialExpirationCron({ env = process.env } = {}) {
  if (env.DISABLE_BACKGROUND_JOBS === 'true') {
    console.log('ℹ️  Cron de vencimiento de prueba gratuita desactivado (DISABLE_BACKGROUND_JOBS=true).');
    return null;
  }
  if (timer) return timer;

  const initial = Number(env.SAAS_TRIAL_CRON_INITIAL_DELAY_MS || 15000);
  const interval = Number(env.SAAS_TRIAL_CRON_INTERVAL_MS || 24 * 60 * 60 * 1000);

  setTimeout(() => { ejecutarUnaVez({ env }); }, initial);
  timer = setInterval(() => { ejecutarUnaVez({ env }); }, interval);
  if (typeof timer.unref === 'function') timer.unref();

  console.log(`🔄 Cron de vencimiento de prueba gratuita iniciado (cada ${Math.round(interval / 3600000)} h).`);
  return timer;
}

function detenerSaasTrialExpirationCron() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

module.exports = {
  iniciarSaasTrialExpirationCron,
  detenerSaasTrialExpirationCron,
  ejecutarUnaVez,
};
