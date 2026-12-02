const mockQuery = jest.fn();
const mockVerify = jest.fn();
const mockXpWelcome = jest.fn();
const mockReferral = jest.fn();

jest.mock('../config/db', () => ({ pool: { query: (...args) => mockQuery(...args) } }));
jest.mock('../config/tenantRouting', () => ({
  runAsSystem: (_deps, callback) => callback({ query: (...args) => mockQuery(...args) }),
}));
jest.mock('../utils/hashSenal', () => ({
  huellasDePeticion: () => ({ ipHash: 'hashed-ip', deviceHash: 'hashed-device' }),
}));
jest.mock('../services/xpBienvenidaService', () => ({
  acreditarXpBienvenida: (...args) => mockXpWelcome(...args),
}));
jest.mock('../services/referralService', () => ({
  atribuirInvitacion: (...args) => mockReferral(...args),
}));
jest.mock('../services/firebaseAuthService', () => ({
  verifyFirebaseIdToken: (...args) => mockVerify(...args),
  projectIdFromEnv: () => 'glowapp-qa-audit',
  FirebaseTokenRejectedError: class FirebaseTokenRejectedError extends Error {
    constructor() { super('rejected'); this.code = 'FIREBASE_TOKEN_REJECTED'; }
  },
  FirebaseAuthUnavailableError: class FirebaseAuthUnavailableError extends Error {
    constructor() { super('unavailable'); this.code = 'FIREBASE_AUTH_UNAVAILABLE'; }
  },
}));

const { exchangeFirebase, registerFirebaseClient } = require('../controllers/firebaseAuthController');

function response() {
  const res = { statusCode: 200, body: null };
  res.status = jest.fn((status) => { res.statusCode = status; return res; });
  res.json = jest.fn((body) => { res.body = body; return res; });
  return res;
}

describe('Firebase exchange to canonical PostgreSQL identity', () => {
  beforeEach(() => {
    mockQuery.mockReset();
    mockVerify.mockReset();
    mockXpWelcome.mockReset();
    mockReferral.mockReset();
  });

  test('rejects invalid Firebase token before querying PostgreSQL', async () => {
    mockVerify.mockRejectedValue(Object.assign(new Error('bad token'), { code: 'FIREBASE_TOKEN_REJECTED' }));
    const res = response();
    await exchangeFirebase({ body: { idToken: 'a'.repeat(32) } }, res);
    expect(res.statusCode).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('rejects unverified email without attempting identity resolution', async () => {
    mockVerify.mockResolvedValue({ uid: 'uid-qa', email: 'qa@example.invalid', emailVerified: false });
    const res = response();
    await exchangeFirebase({ body: { idToken: 'a'.repeat(32) } }, res);
    expect(res.statusCode).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('issues the existing API JWT identity for an explicitly linked active user', async () => {
    mockVerify.mockResolvedValue({ uid: 'uid-qa', email: 'qa@example.invalid', emailVerified: true });
    mockQuery.mockResolvedValue({ rows: [{
      user_id: 42, email: 'canonical@example.invalid', rol: 'CLIENTE', tenant_id: 7,
      onboarding_completo: true,
    }] });
    const res = response();
    await exchangeFirebase({ body: { idToken: 'a'.repeat(32) } }, res);

    expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining('app_resolve_firebase_identity'), [
      'glowapp-qa-audit', 'uid-qa', 'qa@example.invalid', true,
    ]);
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      user: { id: '42', email: 'canonical@example.invalid', role: 'client', onboarding_completo: true },
    });
    expect(res.body.token).toEqual(expect.any(String));
    expect(JSON.parse(Buffer.from(res.body.token.split('.')[1], 'base64url').toString()))
      .toMatchObject({ id: 42, rol: 'CLIENTE', audience: 'client' });
    expect(mockXpWelcome).toHaveBeenCalledWith({ userId: 42 });
  });

  test('unlinked UID is rejected and never linked by matching email', async () => {
    mockVerify.mockResolvedValue({ uid: 'new-uid', email: 'existing@example.invalid', emailVerified: true });
    mockQuery.mockResolvedValue({ rows: [] });
    const res = response();
    await exchangeFirebase({ body: { idToken: 'a'.repeat(32) } }, res);
    expect(res.statusCode).toBe(401);
    expect(res.body.error).toBe('INVALID_CREDENTIALS');
    expect(mockQuery.mock.calls[0][0]).not.toMatch(/lower\s*\(?.*email|WHERE\s+.*email/i);
  });

  test('does not issue an API token when PostgreSQL resolution fails', async () => {
    mockVerify.mockResolvedValue({ uid: 'uid-qa', email: 'qa@example.invalid', emailVerified: true });
    mockQuery.mockRejectedValue(Object.assign(new Error('database failure'), { code: '08006' }));
    const res = response();
    await exchangeFirebase({ body: { idToken: 'a'.repeat(32) } }, res);
    expect(res.statusCode).toBe(503);
    expect(res.body.token).toBeUndefined();
  });

  test('registers an unverified Firebase UID without storing a password or linking by email', async () => {
    mockVerify.mockResolvedValue({ uid: 'new-uid', email: 'new@example.invalid', emailVerified: false });
    mockQuery.mockResolvedValue({ rows: [{
      user_id: 81, email: 'new@example.invalid', rol: 'CLIENTE', tenant_id: 7,
      onboarding_completo: true, created: true,
    }] });
    const res = response();
    await registerFirebaseClient({
      body: {
        idToken: 'a'.repeat(32), full_name: 'QA User', phone: '3001234567',
        acepta_terminos: true, version_terminos: '2026-11-29', ref: 'GLOW1234',
      },
      ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' },
    }, res);

    expect(res.statusCode).toBe(201);
    expect(res.body).toMatchObject({ created: true, email_verified: false, user: { id: '81', role: 'client' } });
    expect(mockQuery.mock.calls[0][0]).toContain('app_register_firebase_client');
    expect(mockQuery.mock.calls[0][1]).toEqual([
      'glowapp-qa-audit', 'new-uid', 'new@example.invalid', false,
      'QA User', '3001234567', '2026-11-29', '127.0.0.1', 'hashed-ip', 'hashed-device',
    ]);
    expect(mockXpWelcome).not.toHaveBeenCalled();
    expect(mockReferral).not.toHaveBeenCalled();
  });

  test('grants welcome rewards only after Firebase verifies the email', async () => {
    mockVerify.mockResolvedValue({ uid: 'verified-uid', email: 'verified@example.invalid', emailVerified: true });
    mockQuery.mockResolvedValue({ rows: [{
      user_id: 82, email: 'verified@example.invalid', rol: 'CLIENTE', tenant_id: 7,
      onboarding_completo: true, created: false,
    }] });
    const res = response();
    await registerFirebaseClient({ body: {
      idToken: 'a'.repeat(32), full_name: 'QA User', acepta_terminos: true, ref: 'GLOW1234',
    } }, res);
    expect(res.statusCode).toBe(200);
    expect(mockXpWelcome).toHaveBeenCalledWith({ userId: 82 });
    expect(mockReferral).toHaveBeenCalledWith({ nuevoUsuarioId: 82, codigo: 'GLOW1234' });
  });

  test('registration rejects missing terms before creating a Firebase mapping', async () => {
    const res = response();
    await registerFirebaseClient({ body: { idToken: 'a'.repeat(32), full_name: 'QA User' } }, res);
    expect(res.statusCode).toBe(400);
    expect(mockVerify).not.toHaveBeenCalled();
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('registration conflict is generic and never links an existing email', async () => {
    mockVerify.mockResolvedValue({ uid: 'new-uid', email: 'existing@example.invalid', emailVerified: false });
    mockQuery.mockResolvedValue({ rows: [] });
    const res = response();
    await registerFirebaseClient({ body: {
      idToken: 'a'.repeat(32), full_name: 'QA User', acepta_terminos: true,
    } }, res);
    expect(res.statusCode).toBe(409);
    expect(res.body.error).toBe('ACCOUNT_CONFLICT');
    expect(mockReferral).not.toHaveBeenCalled();
  });
});
