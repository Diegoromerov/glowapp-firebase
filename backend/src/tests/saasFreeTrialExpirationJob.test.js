'use strict';

// Regresión: runSaasFreeTrialExpirationCron llamaba a expireCompletedFreeTrials
// sin pool/systemPool y la consulta iba por el pool global, no por el cliente
// de la transacción de sistema. En producción el cron fallaba con
// "Cannot read properties of undefined (reading 'connect')".

const mockClient = { query: jest.fn() };

jest.mock('../config/db', () => ({ pool: { connect: jest.fn() }, systemPool: { connect: jest.fn() } }));
jest.mock('../config/tenantRouting', () => ({
  runAsSystem: jest.fn(),
}));

const { runAsSystem } = require('../config/tenantRouting');
const { runSaasFreeTrialExpirationCron, expireCompletedFreeTrials } = require('../jobs/saasFreeTrialExpirationCron');

describe('saasFreeTrialExpirationCron (job)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // jest.config usa resetMocks: la implementación se re-instala en cada test.
    runAsSystem.mockImplementation((_deps, fn) => fn(mockClient));
    mockClient.query.mockResolvedValue({
      rows: [{ expired_tenants: 2, updated_salons: 3, audit_events: 2 }],
    });
  });

  test('runSaasFreeTrialExpirationCron entrega pool y systemPool a runAsSystem', async () => {
    const r = await runSaasFreeTrialExpirationCron();
    expect(r).toEqual({ success: true, expired_tenants: 2, updated_salons: 3, audit_events: 2 });
    expect(runAsSystem).toHaveBeenCalledWith(
      expect.objectContaining({ pool: expect.anything(), systemPool: expect.anything() }),
      expect.any(Function)
    );
    expect(mockClient.query).toHaveBeenCalledTimes(1);
  });

  test('expireCompletedFreeTrials({ tenantId }) usa por defecto los pools del módulo y el cliente de la transacción', async () => {
    const r = await expireCompletedFreeTrials({ tenantId: 'salon-21' });
    expect(r).toEqual({ expired_tenants: 2, updated_salons: 3, audit_events: 2 });
    expect(mockClient.query).toHaveBeenCalledTimes(1);
    // El SQL debe recibir el tenant como parámetro, no interpolado.
    const params = mockClient.query.mock.calls[0][1];
    expect(params).toEqual(['salon-21']);
  });

  test('rechaza tenantId inválido antes de abrir la transacción', async () => {
    await expect(expireCompletedFreeTrials({ tenantId: 'mal id!' })).rejects.toThrow(TypeError);
    expect(runAsSystem).not.toHaveBeenCalled();
  });
});
