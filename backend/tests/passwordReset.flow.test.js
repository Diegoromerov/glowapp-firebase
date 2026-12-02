const express = require('express');
const request = require('supertest');

const mockClientQuery = jest.fn();
const mockRunAsSystem = jest.fn(async (_deps, fn) => {
  const result = await fn({ query: mockClientQuery });
  return result === undefined ? { rows: [{ id: 41, nombre: 'Cliente Prueba' }] } : result;
});
const mockEval = jest.fn();
const mockDel = jest.fn();
const mockSendOtpEmail = jest.fn();
let mockOtp = null;

jest.mock('../src/config/db', () => ({ pool: { query: jest.fn(), connect: jest.fn() } }));
jest.mock('../src/config/tenantRouting', () => ({ runAsSystem: (...args) => mockRunAsSystem(...args) }));
jest.mock('../src/config/redis', () => ({
  isReady: true,
  isOpen: true,
  eval: (...args) => mockEval(...args),
  del: (...args) => mockDel(...args),
}));
jest.mock('../src/services/email.service', () => ({ sendOtpEmail: (...args) => mockSendOtpEmail(...args) }));
jest.mock('../src/services/consentService', () => ({}));
jest.mock('../src/models', () => ({ Membership: {}, BusinessProfile: {} }));

const authController = require('../src/controllers/authController');

function createApp() {
  const app = express();
  app.use(express.json());
  app.post('/forgot-password', authController.forgotPassword);
  app.post('/reset-password', authController.resetPassword);
  return app;
}

describe('password reset OTP flow', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockOtp = '123456';
    mockEval.mockImplementation(async (script, options) => {
      if (script.includes('STORE_PASSWORD_RESET_OTP')) {
        mockOtp = options.arguments[0];
        return 1;
      }
      if (script.includes('CONSUME_PASSWORD_RESET_OTP') && mockOtp === options.arguments[0]) {
        mockOtp = null;
        return 1;
      }
      return 0;
    });
    mockRunAsSystem.mockImplementation(async (_deps, fn) => {
      const result = await fn({ query: mockClientQuery });
      return result === undefined ? { rows: [{ id: 41, nombre: 'Cliente Prueba' }] } : result;
    });
    mockClientQuery.mockImplementation(async (sql) => {
      if (/SELECT id, nombre FROM usuarios/i.test(sql)) {
        return { rows: [{ id: 41, nombre: 'Cliente Prueba' }] };
      }
      if (/UPDATE usuarios SET password_hash/i.test(sql)) {
        return { rows: [{ id: 41 }], rowCount: 1 };
      }
      return { rows: [] };
    });
    mockDel.mockImplementation(async () => { mockOtp = null; return 1; });
    mockSendOtpEmail.mockResolvedValue({ success: true, provider: 'brevo' });
  });

  test('solicita OTP con respuesta neutra y no revela el código por defecto', async () => {
    const res = await request(createApp()).post('/forgot-password').send({ email: ' Cliente@GlowApp.com ' });
    // Keep test diagnostics clear when an async mocked dependency rejects.

    expect(res.status).toBe(200);
    expect(mockRunAsSystem).toHaveBeenCalledTimes(1);
    expect(mockEval).toHaveBeenCalledWith(
      expect.stringContaining('STORE_PASSWORD_RESET_OTP'),
      { keys: ['beauty:otp:cliente@glowapp.com', 'beauty:otp:cliente@glowapp.com:lock'], arguments: [expect.stringMatching(/^\d{6}$/), '600'] }
    );
    expect(mockSendOtpEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'cliente@glowapp.com',
      userName: 'Cliente Prueba',
      otp: expect.stringMatching(/^\d{6}$/),
    }));
    expect(res.body.success).toBe(true);
    expect(res.body.message).toBe('Si el correo está registrado, recibirás un código OTP de recuperación.');
    expect(res.body).not.toHaveProperty('otp');
  });

  test('una dirección inexistente recibe la misma respuesta que una cuenta válida', async () => {
    mockClientQuery.mockResolvedValueOnce({ rows: [] });
    const unknown = await request(createApp()).post('/forgot-password').send({ email: 'desconocido@glowapp.com' });
    const existing = await request(createApp()).post('/forgot-password').send({ email: 'cliente@glowapp.com' });

    expect(unknown.status).toBe(existing.status);
    expect(unknown.body).toEqual(existing.body);
    expect(mockEval).toHaveBeenCalledTimes(1);
    expect(mockSendOtpEmail).toHaveBeenCalledTimes(1);
  });

  test('no revela cuenta existente cuando Redis no puede guardar el OTP', async () => {
    mockEval.mockResolvedValueOnce(null);

    const res = await request(createApp()).post('/forgot-password').send({ email: 'cliente@glowapp.com' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      message: 'Si el correo está registrado, recibirás un código OTP de recuperación.',
    });
    expect(mockSendOtpEmail).not.toHaveBeenCalled();
  });

  test('elimina el OTP y mantiene respuesta neutra si falla el proveedor de correo', async () => {
    mockSendOtpEmail.mockRejectedValue(new Error('Brevo no disponible'));

    const res = await request(createApp()).post('/forgot-password').send({ email: 'cliente@glowapp.com' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      message: 'Si el correo está registrado, recibirás un código OTP de recuperación.',
    });
    expect(mockDel).toHaveBeenCalledWith('beauty:otp:cliente@glowapp.com');
  });

  test('restablece contraseña con OTP válido mediante el rol del sistema y consume el OTP atómicamente', async () => {
    const res = await request(createApp()).post('/reset-password').send({
      email: 'cliente@glowapp.com',
      otp: '123456',
      new_password: 'nueva-clave-segura',
    });

    expect(res.status).toBe(200);
    expect(mockRunAsSystem).toHaveBeenCalledTimes(1);
    expect(mockClientQuery).toHaveBeenCalledWith(
      expect.stringMatching(/UPDATE usuarios SET password_hash.*RETURNING id/i),
      [expect.stringMatching(/^\$2[aby]\$/), 'cliente@glowapp.com']
    );
    expect(mockEval).toHaveBeenCalledWith(
      expect.stringContaining('CONSUME_PASSWORD_RESET_OTP'),
      { keys: ['beauty:otp:cliente@glowapp.com'], arguments: ['123456'] }
    );
    expect(mockOtp).toBeNull();
    expect(res.body.success).toBe(true);
  });

  test('no acepta un OTP incorrecto ni toca la contraseña', async () => {
    mockOtp = '999999';

    const res = await request(createApp()).post('/reset-password').send({
      email: 'cliente@glowapp.com', otp: '123456', new_password: 'nueva-clave-segura',
    });

    expect(res.status).toBe(400);
    expect(mockRunAsSystem).not.toHaveBeenCalled();
  });

  test('solo una solicitud concurrente puede consumir el mismo OTP', async () => {
    const app = createApp();
    const payload = {
      email: 'cliente@glowapp.com', otp: '123456', new_password: 'nueva-clave-segura',
    };

    const responses = await Promise.all([
      request(app).post('/reset-password').send(payload),
      request(app).post('/reset-password').send(payload),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([200, 400]);
    expect(mockRunAsSystem).toHaveBeenCalledTimes(1);
  });

  test('si la base de datos falla tras consumir el OTP, el mismo código no puede reutilizarse', async () => {
    mockClientQuery.mockRejectedValueOnce(new Error('base no disponible'));
    const payload = {
      email: 'cliente@glowapp.com', otp: '123456', new_password: 'nueva-clave-segura',
    };

    const failedReset = await request(createApp()).post('/reset-password').send(payload);
    const replay = await request(createApp()).post('/reset-password').send(payload);

    expect(failedReset.status).toBe(500);
    expect(mockOtp).toBeNull();
    expect(replay.status).toBe(400);
    expect(mockRunAsSystem).toHaveBeenCalledTimes(1);
  });
});
