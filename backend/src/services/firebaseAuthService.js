const admin = require('firebase-admin');

const APP_NAME = 'glowapp-firebase-id-token-auth';
const FIREBASE_ISSUER = (projectId) => `https://securetoken.google.com/${projectId}`;

class FirebaseTokenRejectedError extends Error {
  constructor() {
    super('Firebase ID token rejected');
    this.name = 'FirebaseTokenRejectedError';
    this.code = 'FIREBASE_TOKEN_REJECTED';
  }
}

class FirebaseAuthUnavailableError extends Error {
  constructor() {
    super('Firebase Auth verification unavailable');
    this.name = 'FirebaseAuthUnavailableError';
    this.code = 'FIREBASE_AUTH_UNAVAILABLE';
  }
}

const projectIdFromEnv = (env = process.env) => {
  const projectId = String(env.FIREBASE_PROJECT_ID || '').trim();
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId)) {
    throw new FirebaseAuthUnavailableError();
  }
  return projectId;
};

function parseServiceAccount(raw) {
  if (!raw) throw new FirebaseAuthUnavailableError();
  try {
    let value = JSON.parse(raw);
    if (typeof value === 'string') value = JSON.parse(value);
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        typeof value.project_id !== 'string' || typeof value.client_email !== 'string' ||
        typeof value.private_key !== 'string') {
      throw new Error('invalid service account');
    }
    return value;
  } catch (_) {
    throw new FirebaseAuthUnavailableError();
  }
}

function getFirebaseAuth(env = process.env) {
  const projectId = projectIdFromEnv(env);
  const serviceAccount = parseServiceAccount(env.FIREBASE_SERVICE_ACCOUNT);
  if (serviceAccount.project_id !== projectId) {
    throw new FirebaseAuthUnavailableError();
  }

  let app = admin.apps.find((candidate) => candidate.name === APP_NAME);
  if (!app) {
    try {
      app = admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
        projectId,
      }, APP_NAME);
    } catch (_) {
      throw new FirebaseAuthUnavailableError();
    }
  }
  if (app.options.projectId !== projectId) {
    throw new FirebaseAuthUnavailableError();
  }
  return { auth: admin.auth(app), projectId };
}

const TOKEN_REJECTION_CODES = new Set([
  'auth/argument-error',
  'auth/id-token-expired',
  'auth/id-token-revoked',
  'auth/invalid-id-token',
  'auth/user-disabled',
  'auth/user-not-found',
]);

async function verifyFirebaseIdToken(idToken) {
  if (typeof idToken !== 'string' || idToken.length < 20 || idToken.length > 8192) {
    throw new FirebaseTokenRejectedError();
  }

  const { auth, projectId } = getFirebaseAuth();
  let decoded;
  try {
    // checkRevoked=true also rejects revoked sessions and disabled Firebase users.
    decoded = await auth.verifyIdToken(idToken, true);
  } catch (error) {
    if (TOKEN_REJECTION_CODES.has(error?.code)) throw new FirebaseTokenRejectedError();
    // Do not include token, email or SDK response bodies in logs/errors.
    throw new FirebaseAuthUnavailableError();
  }

  const uid = typeof decoded?.sub === 'string' ? decoded.sub : decoded?.uid;
  if (
    decoded?.aud !== projectId ||
    decoded?.iss !== FIREBASE_ISSUER(projectId) ||
    typeof uid !== 'string' || uid.length === 0 || uid.length > 128 || uid.trim() !== uid
  ) {
    throw new FirebaseTokenRejectedError();
  }

  const email = typeof decoded.email === 'string' ? decoded.email.trim() : '';
  if (email.length > 255) throw new FirebaseTokenRejectedError();

  return {
    uid,
    email: email || null,
    emailVerified: decoded.email_verified === true,
  };
}

async function deleteFirebaseUser(uid) {
  if (typeof uid !== 'string' || uid.length === 0 || uid.length > 128) {
    throw new FirebaseAuthUnavailableError();
  }
  const { auth } = getFirebaseAuth();
  try {
    await auth.deleteUser(uid);
  } catch (error) {
    // Makes account-deletion retries idempotent after an earlier Firebase
    // deletion succeeded but the local transaction failed.
    if (error?.code === 'auth/user-not-found') return { deleted: true, alreadyAbsent: true };
    throw new FirebaseAuthUnavailableError();
  }
  return { deleted: true, alreadyAbsent: false };
}

module.exports = {
  verifyFirebaseIdToken,
  deleteFirebaseUser,
  getFirebaseAuth,
  projectIdFromEnv,
  parseServiceAccount,
  FirebaseTokenRejectedError,
  FirebaseAuthUnavailableError,
};
