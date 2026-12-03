const mockPoolQuery = jest.fn();
jest.mock('../config/db', () => ({
  pool: { query: (...args) => mockPoolQuery(...args) },
}));

const { login, oauth } = require('../controllers/authController');

const response = () => {
  const res = { statusCode: 200, body: null };
  res.status = jest.fn((status) => {
    res.statusCode = status;
    return res;
  });
  res.json = jest.fn((body) => {
    res.body = body;
    return res;
  });
  return res;
};

describe('F2-10/F2-12 — demo policy and inactive-account login', () => {
  beforeEach(() => mockPoolQuery.mockReset());

  test('staging no permite bypass de contraseña para dominio demo ni SEED_PASSWORD', async () => {
    const original = {
      nodeEnv: process.env.NODE_ENV,
      allowDemo: process.env.ALLOW_DEMO_AUTH,
      seedPassword: process.env.SEED_PASSWORD,
    };
    process.env.NODE_ENV = 'staging';
    process.env.ALLOW_DEMO_AUTH = 'true';
    process.env.SEED_PASSWORD = 'qa-shared-seed-password';

    try {
      mockPoolQuery.mockResolvedValueOnce({ rows: [{
        id: 7022,
        nombre: 'QA demo account',
        email: 'qa@beautyapp.com',
        password_hash: 'not-a-valid-password-hash',
        rol: 'CLIENTE',
        onboarding_completo: true,
        is_active: true,
      }] });
      const res = response();
      await login({
        body: { email: 'qa@beautyapp.com', password: 'qa-shared-seed-password' },
        ip: '127.0.0.1',
      }, res);

      expect(res.statusCode).toBe(401);
      expect(res.body).toEqual({ error: 'Credenciales inválidas' });
    } finally {
      if (original.nodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = original.nodeEnv;
      if (original.allowDemo === undefined) delete process.env.ALLOW_DEMO_AUTH;
      else process.env.ALLOW_DEMO_AUTH = original.allowDemo;
      if (original.seedPassword === undefined) delete process.env.SEED_PASSWORD;
      else process.env.SEED_PASSWORD = original.seedPassword;
    }
  });

  test('an unknown email and a disabled account have the same public response', async () => {
    const req = (email) => ({
      body: { email, password: 'qa-invalid-password' },
      ip: '127.0.0.1',
    });

    mockPoolQuery.mockResolvedValueOnce({ rows: [] });
    const unknownResponse = response();
    await login(req('unknown@qa.invalid'), unknownResponse);

    mockPoolQuery.mockResolvedValueOnce({
      rows: [{
        id: 7021,
        nombre: 'QA disabled account',
        email: 'disabled@qa.invalid',
        password_hash: 'not-used-for-inactive-user',
        rol: 'CLIENTE',
        onboarding_completo: true,
        is_active: false,
      }],
    });
    const disabledResponse = response();
    await login(req('disabled@qa.invalid'), disabledResponse);

    expect(disabledResponse.statusCode).toBe(unknownResponse.statusCode);
    expect(disabledResponse.body).toEqual(unknownResponse.body);
    expect(disabledResponse).toMatchObject({ statusCode: 401 });
    expect(disabledResponse.body).toEqual({ error: 'Credenciales inválidas' });
  });

  test('staging deshabilita OAuth sintetico aunque ALLOW_MOCK_AUTH este activo', async () => {
    const original = {
      nodeEnv: process.env.NODE_ENV,
      allowMock: process.env.ALLOW_MOCK_AUTH,
    };
    process.env.NODE_ENV = 'staging';
    process.env.ALLOW_MOCK_AUTH = 'true';

    try {
      const res = response();
      await oauth({ body: {
        email: 'fake@qa.invalid',
        nombre: 'Fake QA',
        auth_provider: 'GOOGLE',
        provider_id: 'synthetic-google-id',
      } }, res);

      expect(res.statusCode).toBe(403);
      expect(mockPoolQuery).not.toHaveBeenCalled();
    } finally {
      if (original.nodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = original.nodeEnv;
      if (original.allowMock === undefined) delete process.env.ALLOW_MOCK_AUTH;
      else process.env.ALLOW_MOCK_AUTH = original.allowMock;
    }
  });
});
