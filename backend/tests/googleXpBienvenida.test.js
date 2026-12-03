/**
 * Alta con Google: cuando la cuenta nace, acredita los 100 XP de bienvenida.
 *
 * Este test existe por un defecto real: el controlador llamaba a
 * `xpBienvenidaService` sin haberlo importado, y la ruta reventaba con
 * «xpBienvenidaService is not defined» justo al crear la cuenta. Ningún test lo
 * vio porque ninguno recorría esa rama con un token válido.
 */
jest.mock('google-auth-library', () => ({
  OAuth2Client: class {
    async verifyIdToken({ idToken }) {
      if (process.env.NODE_ENV !== 'test' && String(idToken).startsWith('test_google_token_')) {
        throw new Error('token sintético inválido fuera del entorno test');
      }
      return {
        getPayload: () => ({
          email: 'nueva@glowapp.test',
          name: 'Nueva',
          sub: 'g-123',
          email_verified: true,
        }),
      };
    }
  },
}));

jest.mock('../src/config/db', () => ({
  pool: { query: jest.fn(), connect: jest.fn() },
  systemPool: { query: jest.fn() },
}));
jest.mock('../src/config/tenantRouting', () => ({
  runAsSystem: (_opt, fn) => fn({ query: (...a) => require('../src/config/db').pool.query(...a) }),
}));
jest.mock('../src/services/referralService', () => ({ atribuirInvitacion: jest.fn() }));
jest.mock('../src/services/xpBienvenidaService', () => ({
  acreditarXpBienvenida: jest.fn().mockResolvedValue({ acreditado: true, puntos: 100 }),
}));

const { pool } = require('../src/config/db');
const xpBienvenidaService = require('../src/services/xpBienvenidaService');
const oauthController = require('../src/controllers/oauthController');

function respuesta() {
  const res = { statusCode: 200, cuerpo: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.cuerpo = b; return res; };
  return res;
}

beforeEach(() => jest.clearAllMocks());

test('la cuenta nueva con Google recibe los 100 XP de bienvenida', async () => {
  // 1) no existe   2) INSERT devuelve la cuenta
  pool.query
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{ id: 42, nombre: 'Nueva', email: 'nueva@glowapp.test', rol: 'CLIENTE' }] })
    .mockResolvedValue({ rows: [] });

  const res = respuesta();
  await oauthController.googleSignIn(
    { body: { idToken: 'token-valido' }, headers: {} },
    res
  );

  expect(xpBienvenidaService.acreditarXpBienvenida).toHaveBeenCalledWith({ userId: 42 });
  expect(res.cuerpo).toMatchObject({ success: true, es_nuevo: true });
});

test('si la cuenta ya existía, no vuelve a dar la bienvenida', async () => {
  pool.query.mockResolvedValue({ rows: [{ id: 7, nombre: 'Vieja', email: 'nueva@glowapp.test', rol: 'CLIENTE' }] });

  const res = respuesta();
  await oauthController.googleSignIn({ body: { idToken: 'token-valido' }, headers: {} }, res);

  expect(xpBienvenidaService.acreditarXpBienvenida).not.toHaveBeenCalled();
  expect(res.cuerpo.es_nuevo).toBe(false);
});

test('Google no emite sesión a una identidad local desactivada', async () => {
  pool.query.mockResolvedValue({ rows: [{
    id: 8,
    nombre: 'Desactivada',
    email: 'nueva@glowapp.test',
    rol: 'CLIENTE',
    auth_provider: 'GOOGLE',
    is_active: false,
  }] });

  const res = respuesta();
  await oauthController.googleSignIn({ body: { idToken: 'token-valido' }, headers: {} }, res);

  expect(res.statusCode).toBe(401);
  expect(res.cuerpo).toEqual({ error: 'No se pudo iniciar sesión.' });
  expect(res.cuerpo).not.toHaveProperty('token');
  expect(pool.query).toHaveBeenCalledTimes(1);
});

test('Google no vincula identidad ni emite sesión si el lookup global encuentra cuenta inactiva', async () => {
  const duplicateEmail = Object.assign(new Error('duplicate email'), { code: '23505' });
  pool.query
    .mockResolvedValueOnce({ rows: [] })
    .mockRejectedValueOnce(duplicateEmail)
    .mockResolvedValueOnce({ rows: [{
      id: 8, nombre: 'Desactivada', email: 'nueva@glowapp.test', rol: 'CLIENTE', is_active: false,
    }] });

  const res = respuesta();
  await oauthController.googleSignIn({ body: { idToken: 'token-valido' }, headers: {} }, res);

  expect(res.statusCode).toBe(401);
  expect(res.cuerpo).toEqual({ error: 'No se pudo iniciar sesión.' });
  expect(pool.query).toHaveBeenCalledTimes(3);
});

test('Facebook no emite sesión a una identidad local desactivada', async () => {
  pool.query.mockResolvedValue({ rows: [{
    id: 9,
    nombre: 'Desactivada',
    email: 'inactive@facebook.com',
    rol: 'CLIENTE',
    auth_provider: 'FACEBOOK',
    is_active: false,
  }] });

  const res = respuesta();
  await oauthController.facebookSignIn({ body: { accessToken: 'test_facebook_token_inactive' } }, res);

  expect(res.statusCode).toBe(401);
  expect(res.cuerpo).toEqual({ error: 'No se pudo iniciar sesión.' });
  expect(res.cuerpo).not.toHaveProperty('token');
  expect(pool.query).toHaveBeenCalledTimes(1);
});

test('Facebook no vincula identidad ni emite sesión si el lookup global encuentra cuenta inactiva', async () => {
  const duplicateEmail = Object.assign(new Error('duplicate email'), { code: '23505' });
  pool.query
    .mockResolvedValueOnce({ rows: [] })
    .mockRejectedValueOnce(duplicateEmail)
    .mockResolvedValueOnce({ rows: [{
      id: 9, nombre: 'Desactivada', email: 'inactive@facebook.com', rol: 'CLIENTE', is_active: false,
    }] });

  const res = respuesta();
  await oauthController.facebookSignIn({ body: { accessToken: 'test_facebook_token_inactive' } }, res);

  expect(res.statusCode).toBe(401);
  expect(res.cuerpo).toEqual({ error: 'No se pudo iniciar sesión.' });
  expect(pool.query).toHaveBeenCalledTimes(3);
});

test('Google no acepta token sintetico en staging aunque ALLOW_MOCK_AUTH este activo', async () => {
  const envOriginal = { ...process.env };
  process.env.NODE_ENV = 'staging';
  process.env.ALLOW_MOCK_AUTH = 'true';
  pool.query.mockClear();

  try {
    const res = respuesta();
    await oauthController.googleSignIn(
      { body: { idToken: 'test_google_token_synthetic' }, headers: {} },
      res,
    );

    expect(res.statusCode).toBe(401);
    expect(res.cuerpo).not.toHaveProperty('token');
    expect(pool.query).not.toHaveBeenCalled();
  } finally {
    process.env = envOriginal;
  }
});
