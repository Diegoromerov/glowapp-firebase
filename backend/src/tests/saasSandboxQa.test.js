'use strict';

// Modo QA de sandbox EN PRODUCCIÓN (WOMPI_SAAS_SANDBOX_QA): debe quedar
// acotado a los tenants listados en WOMPI_SAAS_SANDBOX_QA_TENANTS y nunca
// activar el checkout global ni el worker de renovaciones.

const service = require('../services/wompiSaasBillingService');

const KEYS = {
  NODE_ENV: 'production',
  WOMPI_SAAS_BASE_URL: 'https://sandbox.wompi.co/v1',
  WOMPI_SAAS_PUBLIC_KEY: 'pub_test_qa',
  WOMPI_SAAS_PRIVATE_KEY: 'prv_test_qa',
  WOMPI_SAAS_INTEGRITY_SECRET: 'test_integrity_qa',
  WOMPI_SAAS_EVENTS_SECRET: 'test_events_qa',
  WOMPI_SAAS_ENCRYPTION_KEY: 'x'.repeat(32),
  WOMPI_SAAS_BILLING_ENABLED: 'true',
  WOMPI_SAAS_COF_ENABLED: 'true',
  WOMPI_SAAS_SANDBOX_QA: 'true',
  WOMPI_SAAS_SANDBOX_QA_TENANTS: 'salon-21, salon-22',
};

const ENV_KEYS = [...Object.keys(KEYS), 'WOMPI_SAAS_SANDBOX_ENABLED'];
let backup;

function applyEnv(overrides = {}) {
  for (const k of ENV_KEYS) delete process.env[k];
  Object.assign(process.env, KEYS, overrides);
}

describe('Wompi SaaS — modo QA sandbox en producción', () => {
  beforeEach(() => {
    backup = {};
    for (const k of ENV_KEYS) backup[k] = process.env[k];
  });

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (backup[k] === undefined) delete process.env[k];
      else process.env[k] = backup[k];
    }
  });

  test('checkout global sigue apagado en producción con llaves sandbox', () => {
    applyEnv();
    expect(service.isCheckoutAvailable()).toBe(false);
    expect(service.isRenewalWorkerEnabled()).toBe(false);
  });

  test('solo los tenants listados tienen checkout disponible', () => {
    applyEnv();
    expect(service.isCheckoutAvailableForTenant('salon-21')).toBe(true);
    expect(service.isCheckoutAvailableForTenant('salon-22')).toBe(true);
    expect(service.isCheckoutAvailableForTenant('salon-99')).toBe(false);
    expect(service.isCheckoutAvailableForTenant(null)).toBe(false);
    expect(service.isSandboxQaAllowedForTenant('salon-21')).toBe(true);
  });

  test('sin WOMPI_SAAS_SANDBOX_QA=true nadie tiene checkout', () => {
    applyEnv({ WOMPI_SAAS_SANDBOX_QA: 'false' });
    expect(service.isCheckoutAvailableForTenant('salon-21')).toBe(false);
  });

  test('con llaves live no aplica el modo QA (lo gobierna isCheckoutAvailable)', () => {
    applyEnv({
      WOMPI_SAAS_BASE_URL: 'https://production.wompi.co/v1',
      WOMPI_SAAS_PUBLIC_KEY: 'pub_prod_qa',
      WOMPI_SAAS_PRIVATE_KEY: 'prv_prod_qa',
      WOMPI_SAAS_INTEGRITY_SECRET: 'prod_integrity_qa',
      WOMPI_SAAS_EVENTS_SECRET: 'prod_events_qa',
    });
    expect(service.isSandboxQaAllowedForTenant('salon-21')).toBe(false);
    // Sin LIVE_* sigue apagado:
    expect(service.isCheckoutAvailable()).toBe(false);
  });

  test('startCheckout pasa la puerta para salon-21 pero rechaza a un salon no listado', async () => {
    applyEnv();
    const client = { query: jest.fn() };
    // Con tenant QA: assertBillingEnabled pasa y falla por las aceptaciones (400).
    await expect(service.startCheckout(client, {
      tenantId: 'salon-21', userId: 1, userEmail: 'qa@example.com', plan: 'BASIC',
      paymentToken: 'tok_test', acceptRecurring: false, acceptTerms: false, acceptPersonalData: false,
    })).rejects.toMatchObject({ status: 400 });
    // Con tenant normal: sigue bloqueado con 503.
    await expect(service.startCheckout(client, {
      tenantId: 'salon-99', userId: 1, userEmail: 'qa@example.com', plan: 'BASIC',
      paymentToken: 'tok_test', acceptRecurring: true, acceptTerms: true, acceptPersonalData: true,
    })).rejects.toMatchObject({ status: 503 });
  });
});
