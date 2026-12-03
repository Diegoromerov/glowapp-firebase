/**
 * Tarea 11 / Subfase 2.1: una cuenta inactiva no debe aceptar JWT ya emitidos.
 * Simula dos sesiones distintas y la respuesta vacía de app_usuario_identidad,
 * que es el contrato SQL aplicado por la migración 210.
 * No usa usuarios, tokens ni base de datos remotos.
 */
const mockPool = {
  query: jest.fn().mockResolvedValue({ rows: [] }),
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

  beforeAll(() => {
    process.env.JWT_SECRET = 'qa-only-inactive-session-test-secret';
  });

  afterAll(() => {
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  });

  test('rechaza dos JWT distintos cuando la identidad inactiva ya no existe en app_usuario_identidad', async () => {
    const sessionA = jwt.sign({ id: 991001, email: 'synthetic-a@example.invalid', sid: 'session-a' }, process.env.JWT_SECRET);
    const sessionB = jwt.sign({ id: 991001, email: 'synthetic-a@example.invalid', sid: 'session-b' }, process.env.JWT_SECRET);
    expect(sessionA).not.toBe(sessionB);

    const results = [];
    for (const token of [sessionA, sessionB]) {
      const req = { header: (name) => name === 'Authorization' ? `Bearer ${token}` : undefined };
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
      const next = jest.fn();

      await authMiddleware(req, res, next);
      results.push({ status: res.status, json: res.json, next });
    }

    for (const result of results) {
      expect(result.status).toHaveBeenCalledWith(401);
      expect(result.json).toHaveBeenCalledWith({ error: 'Usuario no encontrado en el sistema.' });
      expect(result.next).not.toHaveBeenCalled();
    }
    expect(mockPool.query).toHaveBeenCalledTimes(2);
    expect(mockPool.query).toHaveBeenNthCalledWith(1, expect.stringContaining('app_usuario_identidad'), [991001]);
    expect(mockPool.query).toHaveBeenNthCalledWith(2, expect.stringContaining('app_usuario_identidad'), [991001]);
  });
});
