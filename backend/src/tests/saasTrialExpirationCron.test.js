'use strict';

jest.mock('../jobs/saasFreeTrialExpirationCron', () => ({
  runSaasFreeTrialExpirationCron: jest.fn().mockResolvedValue({
    success: true, expired_tenants: 0, updated_salons: 0, audit_events: 0,
  }),
}));

const job = require('../jobs/saasFreeTrialExpirationCron');
const {
  iniciarSaasTrialExpirationCron,
  detenerSaasTrialExpirationCron,
  ejecutarUnaVez,
} = require('../crons/saasTrialExpirationCron');

const flush = async () => {
  // Con timers falsos (Jest moderno también falsifica setImmediate) se drena
  // solo la cola de microtareas.
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

describe('saasTrialExpirationCron', () => {
  const envOriginal = { ...process.env };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    delete process.env.DISABLE_BACKGROUND_JOBS;
    delete process.env.SAAS_TRIAL_CRON_INITIAL_DELAY_MS;
    delete process.env.SAAS_TRIAL_CRON_INTERVAL_MS;
  });

  afterEach(() => {
    detenerSaasTrialExpirationCron();
    jest.useRealTimers();
    process.env = { ...envOriginal };
  });

  test('no programa nada si DISABLE_BACKGROUND_JOBS=true', () => {
    process.env.DISABLE_BACKGROUND_JOBS = 'true';
    const t = iniciarSaasTrialExpirationCron({ env: process.env });
    expect(t).toBeNull();
    expect(job.runSaasFreeTrialExpirationCron).not.toHaveBeenCalled();
  });

  test('ejecuta tras el retardo inicial y repite cada 24 h', async () => {
    process.env.SAAS_TRIAL_CRON_INITIAL_DELAY_MS = '1000';
    const t = iniciarSaasTrialExpirationCron({ env: process.env });
    expect(t).not.toBeNull();
    expect(job.runSaasFreeTrialExpirationCron).toHaveBeenCalledTimes(0);

    jest.advanceTimersByTime(1000);
    await flush();
    await Promise.resolve();
    expect(job.runSaasFreeTrialExpirationCron).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(24 * 60 * 60 * 1000);
    await flush();
    await Promise.resolve();
    expect(job.runSaasFreeTrialExpirationCron).toHaveBeenCalledTimes(2);
  });

  test('un error del job se registra y no tumba el proceso', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    job.runSaasFreeTrialExpirationCron.mockRejectedValueOnce(new Error('BD caída'));
    const r = await ejecutarUnaVez({ env: process.env });
    expect(r).toEqual({ error: 'BD caída' });
    expect(console.error).toHaveBeenCalled();
    console.error.mockRestore();
  });

  test('un error del job no se propaga al iniciar el timer', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    job.runSaasFreeTrialExpirationCron.mockRejectedValueOnce(new Error('boom'));
    process.env.SAAS_TRIAL_CRON_INITIAL_DELAY_MS = '10';
    iniciarSaasTrialExpirationCron({ env: process.env });
    jest.advanceTimersByTime(10);
    await flush();
    await Promise.resolve();
    expect(job.runSaasFreeTrialExpirationCron).toHaveBeenCalledTimes(1);
    console.error.mockRestore();
  });
});
