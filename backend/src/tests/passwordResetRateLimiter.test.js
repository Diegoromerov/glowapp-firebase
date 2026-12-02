const express = require('express');
const request = require('supertest');

const mockEval = jest.fn();
const mockRedis = {
  isReady: true,
  eval: (...args) => mockEval(...args),
};

jest.mock('../config/redis', () => mockRedis);

const { passwordResetLimiter } = require('../middleware/rateLimiter');

function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  app.post('/forgot-password', passwordResetLimiter, (_req, res) => res.json({ success: true }));
  return app;
}

describe('F2-05 — rate limit distribuido de recuperación OTP', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRedis.isReady = true;
    mockEval.mockResolvedValue([1, 1]);
  });

  test('incrementa en Redis contadores compartidos por IP y correo sin guardar PII en las claves', async () => {
    const response = await request(createApp())
      .post('/forgot-password')
      .send({ email: ' Cliente@GlowApp.com ' });

    expect(response.status).toBe(200);
    expect(mockEval).toHaveBeenCalledTimes(1);
    const [script, options] = mockEval.mock.calls[0];
    expect(script).toContain("redis.call('INCR'");
    expect(options.keys).toHaveLength(2);
    expect(options.keys[0]).toMatch(/^beauty:rate:password-reset:ip:[a-f0-9]{64}$/);
    expect(options.keys[1]).toMatch(/^beauty:rate:password-reset:account:[a-f0-9]{64}$/);
    expect(options.keys.join(' ')).not.toContain('cliente@glowapp.com');
    expect(options.arguments).toEqual(['600']);
  });

  test('bloquea cuando excede el contador por IP o por correo', async () => {
    mockEval.mockResolvedValueOnce([6, 2]);

    const response = await request(createApp()).post('/forgot-password').send({ email: 'cliente@glowapp.com' });

    expect(response.status).toBe(429);
    expect(response.headers['retry-after']).toBe('600');
    expect(response.body.error).toBe('Demasiadas solicitudes de recuperación. Inténtalo más tarde.');
  });

  test('falla cerrado si Redis no está disponible', async () => {
    mockRedis.isReady = false;

    const response = await request(createApp()).post('/forgot-password').send({ email: 'cliente@glowapp.com' });

    expect(response.status).toBe(503);
    expect(mockEval).not.toHaveBeenCalled();
  });

  test('comparte la clave de cuenta entre IP distintas y normaliza mayúsculas', async () => {
    const app = createApp();
    await request(app).post('/forgot-password').set('X-Forwarded-For', '203.0.113.10').send({ email: 'Cliente@GlowApp.com' });
    await request(app).post('/forgot-password').set('X-Forwarded-For', '203.0.113.20').send({ email: ' cliente@glowapp.com ' });

    const firstKeys = mockEval.mock.calls[0][1].keys;
    const secondKeys = mockEval.mock.calls[1][1].keys;
    expect(firstKeys[0]).not.toBe(secondKeys[0]);
    expect(firstKeys[1]).toBe(secondKeys[1]);
  });
});
