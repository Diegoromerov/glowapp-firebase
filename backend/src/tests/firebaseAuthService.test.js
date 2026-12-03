jest.mock('firebase-admin', () => {
  const app = { name: 'glowapp-firebase-id-token-auth', options: { projectId: 'glowapp-qa-audit' } };
  const auth = { verifyIdToken: jest.fn() };
  return {
    apps: [],
    credential: { cert: jest.fn((account) => ({ account })) },
    initializeApp: jest.fn(() => app),
    auth: jest.fn(() => auth),
    __app: app,
    __auth: auth,
  };
});

const admin = require('firebase-admin');
const service = require('../services/firebaseAuthService');

describe('Firebase ID token verification for QA project', () => {
  const account = JSON.stringify({
    project_id: 'glowapp-qa-audit',
    client_email: 'firebase-adminsdk@example.iam.gserviceaccount.com',
    private_key: 'not-a-real-key-used-only-by-mock',
  });

  beforeEach(() => {
    admin.apps.length = 0;
    admin.initializeApp.mockClear();
    admin.initializeApp.mockImplementation(() => admin.__app);
    admin.auth.mockImplementation(() => admin.__auth);
    admin.credential.cert.mockImplementation((value) => ({ account: value }));
    admin.__auth.verifyIdToken.mockReset();
    process.env.FIREBASE_PROJECT_ID = 'glowapp-qa-audit';
    process.env.FIREBASE_SERVICE_ACCOUNT = account;
  });

  test('verifies signature/revocation and returns only trusted identity claims', async () => {
    admin.__auth.verifyIdToken.mockResolvedValue({
      aud: 'glowapp-qa-audit',
      iss: 'https://securetoken.google.com/glowapp-qa-audit',
      sub: 'qa-uid-123',
      email: 'qa@example.invalid',
      email_verified: true,
      role: 'ADMIN',
      tenant_id: 99,
    });

    await expect(service.verifyFirebaseIdToken('a'.repeat(32))).resolves.toEqual({
      uid: 'qa-uid-123', email: 'qa@example.invalid', emailVerified: true,
    });
    expect(admin.__auth.verifyIdToken).toHaveBeenCalledWith('a'.repeat(32), true);
  });

  test('rejects a token whose audience or issuer is another Firebase project', async () => {
    admin.__auth.verifyIdToken.mockResolvedValue({
      aud: 'glowapp-client',
      iss: 'https://securetoken.google.com/glowapp-client',
      sub: 'attacker-uid',
    });
    await expect(service.verifyFirebaseIdToken('a'.repeat(32)))
      .rejects.toMatchObject({ code: 'FIREBASE_TOKEN_REJECTED' });
  });

  test('rejects revoked Firebase tokens', async () => {
    admin.__auth.verifyIdToken.mockRejectedValue(Object.assign(new Error('revoked'), {
      code: 'auth/id-token-revoked',
    }));
    await expect(service.verifyFirebaseIdToken('a'.repeat(32)))
      .rejects.toMatchObject({ code: 'FIREBASE_TOKEN_REJECTED' });
  });

  test('fails closed on missing or mismatched server credentials', async () => {
    expect(() => service.getFirebaseAuth({ FIREBASE_PROJECT_ID: 'glowapp-qa-audit' }))
      .toThrow(expect.objectContaining({ code: 'FIREBASE_AUTH_UNAVAILABLE' }));
    expect(() => service.getFirebaseAuth({
      FIREBASE_PROJECT_ID: 'glowapp-qa-audit',
      FIREBASE_SERVICE_ACCOUNT: JSON.stringify({
        project_id: 'glowapp-client', client_email: 'qa@example.invalid', private_key: 'x',
      }),
    })).toThrow(expect.objectContaining({ code: 'FIREBASE_AUTH_UNAVAILABLE' }));
  });
});
