'use strict';

// El webhook aprobado debe sincronizar también salones.plan_saas (no solo
// business_profiles.saas_plan), para que las pantallas legadas del salón vean
// el plan pagado.

jest.mock('../services/invoiceService', () => ({
  createInvoiceFromSubscription: jest.fn().mockResolvedValue({ id: 'inv-1' }),
}));

const wompiClient = require('../services/wompiClient');
const invoiceService = require('../services/invoiceService');
const { processWebhook } = require('../services/wompiSaasBillingService');

const ENV = {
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
  WOMPI_SAAS_SANDBOX_QA_TENANTS: 'salon-21',
};

let backup;
beforeEach(() => {
  jest.clearAllMocks();
  backup = {};
  for (const k of Object.keys(ENV)) { backup[k] = process.env[k]; process.env[k] = ENV[k]; }
  // El servicio crea su propia instancia (prefijo WOMPI_SAAS_), así que se
  // espía la clase, no la instancia exportada.
  jest.spyOn(wompiClient.WompiClient.prototype, 'verifyEventChecksum').mockReturnValue({ valid: true });
  jest.spyOn(wompiClient.WompiClient.prototype, 'getTransaction').mockResolvedValue(null);
  invoiceService.createInvoiceFromSubscription.mockResolvedValue({ id: 'inv-1' });
});
afterEach(() => {
  jest.restoreAllMocks();
  for (const k of Object.keys(ENV)) {
    if (backup[k] === undefined) delete process.env[k]; else process.env[k] = backup[k];
  }
});

test('webhook APPROVED actualiza business_profiles y salones.plan_saas', async () => {
  const now = new Date();
  const attempt = {
    id: 'att-1', tenant_id: 'salon-21', reference: 'wompi_saas_test_1', amount_in_cents: 7900000,
    status: 'PENDING', plan: 'BASIC', purpose: 'INITIAL',
    period_start: now, period_end: new Date(now.getTime() + 30 * 86400000),
    billing_email: 'qa@example.com', consent_at: now, consent_user_id: 1, consent_ip: null,
    consent_version: 'saas-recurring-v1', payment_source_ciphertext: null,
  };
  const subscription = { id: 'sub-1', tenant_id: 'salon-21', plan: 'BASIC' };
  const queries = [];
  const client = {
    query: jest.fn(async (sql, params) => {
      queries.push([String(sql).replace(/\s+/g, ' ').trim(), params]);
      if (/SELECT \* FROM saas_billing_attempts/.test(sql)) return { rows: [attempt] };
      if (/SELECT id FROM subscriptions/.test(sql)) return { rows: [] };
      if (/INSERT INTO subscriptions/.test(sql)) return { rows: [subscription] };
      return { rows: [] };
    }),
  };
  wompiClient.WompiClient.prototype.getTransaction.mockResolvedValue({
    id: 'tx-1', reference: attempt.reference, amountInCents: 7900000, currency: 'COP',
    status: 'APPROVED', paymentMethodExtra: { brand: 'VISA', last_four: '4242' },
  });

  const event = { event: 'transaction.updated', data: { transaction: { id: 'tx-1', reference: attempt.reference } } };
  const result = await processWebhook(client, event, 'firma');

  expect(result).toEqual({ approved: true, tenantId: 'salon-21' });
  const salonesUpdate = queries.find(([sql]) => /UPDATE salones SET plan_saas=\$1/.test(sql));
  expect(salonesUpdate).toBeTruthy();
  expect(salonesUpdate[1]).toEqual(['BASIC', 'salon-21']);
  expect(invoiceService.createInvoiceFromSubscription).toHaveBeenCalledWith(
    client, subscription,
    expect.objectContaining({ id: 'tx-1', amount_in_cents: 7900000, status: 'APPROVED' }),
    'wompi'
  );
});
