/**
 * Tarea 11 / Subfase 2.1: una cuenta inactiva no debe aceptar JWT ya emitidos.
 * Simula dos sesiones distintas y la respuesta vacía de app_usuario_identidad,
 * que es el contrato SQL aplicado por la migración 210.
 * No usa usuarios, tokens ni base de datos remotos.
 */
const mockPool = {
  query: jest.fn(),
  connect: jest.fn(),
  on: jest.fn(),
};

jest.mock('../config/db', () => ({ pool: mockPool }));
jest.mock('../config/redis', () => ({
  isReady: true,
  get: jest.fn().mockResolvedValue(null),
}));

const jwt = require('jsonwebtoken');
const { authMiddleware } = require('../middleware/auth');

describe('Tarea 11 — rechazo de dos sesiones para usuario inactivo', () => {
  const originalSecret = process.env.JWT_SECRET;
  const originalTenantMode = process.env.TENANT_TRANSACTION_PER_REQUEST;

  beforeAll(() => {
    process.env.JWT_SECRET = 'qa-only-inactive-session-test-secret-32chars';
    process.env.TENANT_TRANSACTION_PER_REQUEST = 'false';
  });

  afterAll(() => {
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
    if (originalTenantMode === undefined) delete process.env.TENANT_TRANSACTION_PER_REQUEST;
    else process.env.TENANT_TRANSACTION_PER_REQUEST = originalTenantMode;
  });

  beforeEach(() => {
    mockPool.query.mockClear();
  });

  test('dos sesiones validas se rechazan ambas tras inactivar la identidad', async () => {
    const sessionA = jwt.sign({ id: 991001, email: 'synthetic-a@example.invalid', sid: 'session-a' }, process.env.JWT_SECRET);
    const sessionB = jwt.sign({ id: 991001, email: 'synthetic-a@example.invalid', sid: 'session-b' }, process.env.JWT_SECRET);
    expect(sessionA).not.toBe(sessionB);

    const authenticate = async (token) => {
      const req = { header: (name) => name === 'Authorization' ? `Bearer ${token}` : undefined };
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
      const next = jest.fn();

      await authMiddleware(req, res, next);
      return { status: res.status, json: res.json, next };
    };

    // Ambos JWT fueron emitidos mientras el usuario estaba activo y autorizaban.
    mockPool.query
      .mockResolvedValueOnce({ rows: [{ rol: 'CLIENTE', tenant_id: null }] })
      .mockResolvedValueOnce({ rows: [{ rol: 'CLIENTE', tenant_id: null }] });
    const beforeDeactivation = await Promise.all([authenticate(sessionA), authenticate(sessionB)]);
    for (const result of beforeDeactivation) expect(result.next).toHaveBeenCalledTimes(1);

    // Simula el resultado de app_usuario_identidad luego de is_active = false
    // (la condición SQL real se verifica en la migración 210 y su guard de arranque).
    mockPool.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    const afterDeactivation = await Promise.all([authenticate(sessionA), authenticate(sessionB)]);

    for (const result of afterDeactivation) {
      expect(result.status).toHaveBeenCalledWith(401);
      expect(result.json).toHaveBeenCalledWith({ error: 'Usuario no encontrado en el sistema.' });
      expect(result.next).not.toHaveBeenCalled();
    }
    expect(mockPool.query).toHaveBeenCalledTimes(4);
    expect(mockPool.query).toHaveBeenNthCalledWith(1, expect.stringContaining('app_usuario_identidad'), [991001]);
    expect(mockPool.query).toHaveBeenNthCalledWith(2, expect.stringContaining('app_usuario_identidad'), [991001]);
    expect(mockPool.query).toHaveBeenNthCalledWith(3, expect.stringContaining('app_usuario_identidad'), [991001]);
    expect(mockPool.query).toHaveBeenNthCalledWith(4, expect.stringContaining('app_usuario_identidad'), [991001]);
  });
});
