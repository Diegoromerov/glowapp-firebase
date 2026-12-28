'use strict';

// Verificación de correo por OTP para cuentas LOCAL (registro por correo).
// Endpoints: POST /api/auth/email-verification/request y /confirm

const mockClient = { query: jest.fn() };

jest.mock('../config/db', () => ({ pool: { connect: jest.fn() } }));
jest.mock('../config/tenantRouting', () => ({
  runAsSystem: jest.fn((_deps, fn) => fn(mockClient)),
}));
jest.mock('../config/redis', () => ({
  isReady: true, eval: jest.fn(), del: jest.fn(),
}));
jest.mock('../services/email.service', () => ({
  sendEmailVerificationOtp: jest.fn(),
}));

const redisClient = require('../config/redis');
const tenantRouting = require('../config/tenantRouting');
const emailService = require('../services/email.service');
const { solicitarCodigo, confirmarCodigo } = require('../controllers/emailVerificationController');

function response() {
  const res = { statusCode: 200, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  return res;
}

function usuario(emailVerificado = false) {
  return { id: 152, nombre: 'Adrian Romero', email: 'diegomar@example.com', email_verificado: emailVerificado };
}

describe('email verification OTP', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // jest.config usa resetMocks: la implementación se reinstala en cada test.
    tenantRouting.runAsSystem.mockImplementation((_deps, fn) => fn(mockClient));
    redisClient.isReady = true;
    mockClient.query.mockResolvedValue({ rows: [usuario(false)] });
    emailService.sendEmailVerificationOtp.mockResolvedValue({ success: true, provider: 'brevo' });
  });

  test('request: envía código de 6 dígitos y guarda OTP con TTL', async () => {
    redisClient.eval.mockResolvedValueOnce(1).mockResolvedValueOnce(1); // cooldown, store
    const res = response();
    await solicitarCodigo({ user: { id: 152 } }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(emailService.sendEmailVerificationOtp).toHaveBeenCalledWith(expect.objectContaining({
      to: 'diegomar@example.com',
      otp: expect.stringMatching(/^\d{6}$/),
    }));
    const storeCall = redisClient.eval.mock.calls[1][1];
    expect(storeCall.arguments[1]).toBe('600');
  });

  test('request: ya verificado no manda correo', async () => {
    mockClient.query.mockResolvedValue({ rows: [usuario(true)] });
    const res = response();
    await solicitarCodigo({ user: { id: 152 } }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.alreadyVerified).toBe(true);
    expect(redisClient.eval).not.toHaveBeenCalled();
  });

  test('request: respeta el enfriamiento de 60 s', async () => {
    redisClient.eval.mockResolvedValueOnce(0);
    const res = response();
    await solicitarCodigo({ user: { id: 152 } }, res);
    expect(res.statusCode).toBe(429);
    expect(res.body.error).toBe('EMAIL_VERIFICATION_COOLDOWN');
    expect(emailService.sendEmailVerificationOtp).not.toHaveBeenCalled();
  });

  test('request: si falla el envío devuelve 503 y borra el OTP', async () => {
    redisClient.eval.mockResolvedValueOnce(1).mockResolvedValueOnce(1);
    emailService.sendEmailVerificationOtp.mockRejectedValue(new Error('brevo caído'));
    const res = response();
    await solicitarCodigo({ user: { id: 152 } }, res);
    expect(res.statusCode).toBe(503);
    expect(res.body.error).toBe('EMAIL_DELIVERY_FAILED');
    expect(redisClient.del).toHaveBeenCalled();
  });

  test.each([
    [1, 200, null],
    [0, 400, 'EMAIL_VERIFICATION_INVALID'],
    [-1, 400, 'EMAIL_VERIFICATION_EXPIRED'],
    [-2, 429, 'EMAIL_VERIFICATION_TOO_MANY'],
  ])('confirm: resultado redis %s → %s', async (redisResult, status, code) => {
    redisClient.eval.mockResolvedValue(redisResult);
    const res = response();
    await confirmarCodigo({ user: { id: 152 }, body: { codigo: '123456' } }, res);
    expect(res.statusCode).toBe(status);
    if (code) expect(res.body.error).toBe(code);
    if (redisResult === 1) {
      expect(res.body.email_verificado).toBe(true);
      const update = mockClient.query.mock.calls.find(([sql]) => /UPDATE usuarios SET email_verificado = TRUE/.test(sql));
      expect(update).toBeTruthy();
    }
  });

  test('confirm: formato inválido no toca Redis', async () => {
    const res = response();
    await confirmarCodigo({ user: { id: 152 }, body: { codigo: 'abc' } }, res);
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toBe('EMAIL_VERIFICATION_INVALID_FORMAT');
    expect(redisClient.eval).not.toHaveBeenCalled();
  });

  test('request/confirm: sin Redis disponible devuelve 503', async () => {
    redisClient.isReady = false;
    const r1 = response();
    await solicitarCodigo({ user: { id: 152 } }, r1);
    expect(r1.statusCode).toBe(503);
    const r2 = response();
    await confirmarCodigo({ user: { id: 152 }, body: { codigo: '123456' } }, r2);
    expect(r2.statusCode).toBe(503);
  });
});
