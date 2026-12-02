const express = require('express');
const fs = require('fs');
const path = require('path');
const request = require('supertest');

const mockEval = jest.fn();
const mockRedis = {
  isReady: true,
  eval: (...args) => mockEval(...args),
};

jest.mock('../config/redis', () => mockRedis);

const { otpLimiter } = require('../middleware/rateLimiter');

const originalNodeEnv = process.env.NODE_ENV;

function createApp({ userId = 42 } = {}) {
  const app = express();
  app.set('trust proxy', 1);
  app.use((req, _res, next) => {
    if (userId !== null) req.user = { id: userId };
    next();
  });
  app.post('/confirm-otp', otpLimiter, (_req, res) => res.json({ reached: true }));
  return app;
}

describe('F2-05 — rate limit distribuido para rutas OTP', () => {
  beforeEach(() => {
    process.env.NODE_ENV = 'staging';
    mockRedis.isReady = true;
    mockEval.mockReset().mockResolvedValue([1, 1]);
  });

  afterAll(() => {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  });

  test('usa contadores Redis atómicos para IP y usuario con claves que no exponen esos valores', async () => {
    const response = await request(createApp())
      .post('/confirm-otp')
      .set('X-Forwarded-For', '203.0.113.42');

    expect(response.status).toBe(200);
    expect(mockEval).toHaveBeenCalledTimes(1);
    const [script, options] = mockEval.mock.calls[0];
    expect(script).toContain("redis.call('INCR'");
    expect(options.keys).toHaveLength(2);
    expect(options.keys[0]).toMatch(/^beauty:rate:otp:ip:[a-f0-9]{64}$/);
    expect(options.keys[1]).toMatch(/^beauty:rate:otp:user:[a-f0-9]{64}$/);
    expect(options.keys.join(' ')).not.toContain('203.0.113.42');
    expect(options.keys.join(' ')).not.toContain('42');
    expect(options.arguments).toEqual(['600']);
  });

  test.each([
    [[6, 2], 'IP'],
    [[2, 6], 'usuario'],
  ])('rechaza al superar cinco intentos por %s', async (counts) => {
    mockEval.mockResolvedValueOnce(counts);

    const response = await request(createApp()).post('/confirm-otp');

    expect(response.status).toBe(429);
    expect(response.headers['retry-after']).toBe('600');
    expect(response.body.error).toMatch(/Demasiados intentos de código OTP/);
  });

  test('falla cerrado cuando Redis no está listo', async () => {
    mockRedis.isReady = false;

    const response = await request(createApp()).post('/confirm-otp');

    expect(response.status).toBe(503);
    expect(mockEval).not.toHaveBeenCalled();
  });

  test('falla cerrado si Redis rechaza la operación', async () => {
    mockEval.mockRejectedValueOnce(new Error('redis unavailable'));

    const response = await request(createApp()).post('/confirm-otp');

    expect(response.status).toBe(503);
  });

  test('requiere identidad autenticada antes de consumir contadores', async () => {
    const response = await request(createApp({ userId: null })).post('/confirm-otp');

    expect(response.status).toBe(401);
    expect(mockEval).not.toHaveBeenCalled();
  });

  test('cubre también las rutas que consumen autorizaciones de cuenta bancaria y retiro', () => {
    const source = fs.readFileSync(path.resolve(__dirname, '../routes/paymentRoutes.js'), 'utf8');

    expect(source).toMatch(/router\.post\('\/wallet\/bank-account',\s*authMiddleware,\s*otpLimiter,/);
    expect(source).toMatch(/router\.put\('\/wallet\/bank-account',\s*authMiddleware,\s*otpLimiter,/);
    expect(source).toMatch(/router\.post\(\s*'\/wallet\/withdraw',\s*authMiddleware,\s*exigirCapacidad\(CAPACIDADES\.RETIRAR\),\s*otpLimiter,/);
  });

  test('el PIN legado de reserva conserva cuatro cifras con generador criptográfico', () => {
    const source = fs.readFileSync(path.resolve(__dirname, '../controllers/bookingController.js'), 'utf8');

    expect(source).toContain('crypto.randomInt(1000, 10000).toString()');
    expect(source).not.toMatch(/Math\.floor\(1000\s*\+\s*Math\.random\(\)\s*\*\s*9000\)/);
  });
});
