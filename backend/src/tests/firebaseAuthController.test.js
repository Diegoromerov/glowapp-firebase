const mockQuery = jest.fn();
const mockVerify = jest.fn();

jest.mock('../config/db', () => ({ pool: { query: (...args) => mockQuery(...args) } }));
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

const { exchangeFirebase } = require('../controllers/firebaseAuthController');

function response() {
  const res = { statusCode: 200, body: null };
  res.status = jest.fn((status) => { res.statusCode = status; return res; });
  res.json = jest.fn((body) => { res.body = body; return res; });
  return res;
}

describe('Firebase exchange to canonical PostgreSQL identity', () => {
  beforeEach(() => { mockQuery.mockReset(); mockVerify.mockReset(); });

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
});
