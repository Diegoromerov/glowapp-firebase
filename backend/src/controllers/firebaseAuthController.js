const jwt = require('jsonwebtoken');
const { pool } = require('../config/db');
const { getJwtSecret, toApiRole } = require('../config/jwt');
const {
  verifyFirebaseIdToken,
  projectIdFromEnv,
  FirebaseTokenRejectedError,
  FirebaseAuthUnavailableError,
} = require('../services/firebaseAuthService');

const audienceForRole = (role) => ({
  CLIENTE: 'client',
  PRESTADOR: 'provider',
  SALON: 'provider',
  ADMIN: 'admin',
}[role] || null);

async function exchangeFirebase(req, res) {
  const idToken = req.body?.idToken;
  if (typeof idToken !== 'string' || idToken.length < 20 || idToken.length > 8192) {
    return res.status(400).json({ error: 'INVALID_REQUEST', message: 'Solicitud de autenticación inválida.' });
  }

  let projectId;
  let firebaseIdentity;
  try {
    projectId = projectIdFromEnv();
    firebaseIdentity = await verifyFirebaseIdToken(idToken);
  } catch (error) {
    if (error instanceof FirebaseTokenRejectedError || error?.code === 'FIREBASE_TOKEN_REJECTED') {
      return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'No se pudo iniciar sesión.' });
    }
    if (error instanceof FirebaseAuthUnavailableError || error?.code === 'FIREBASE_AUTH_UNAVAILABLE') {
      return res.status(503).json({ error: 'AUTH_UNAVAILABLE', message: 'Autenticación no disponible temporalmente.' });
    }
    console.error('[auth/firebase] token verification failed');
    return res.status(503).json({ error: 'AUTH_UNAVAILABLE', message: 'Autenticación no disponible temporalmente.' });
  }

  if (!firebaseIdentity.email || !firebaseIdentity.emailVerified) {
    return res.status(403).json({ error: 'EMAIL_NOT_VERIFIED', message: 'Verifica tu correo para continuar.' });
  }

  let user;
  try {
    const result = await pool.query(
      `SELECT user_id, email, rol, tenant_id, onboarding_completo
         FROM public.app_resolve_firebase_identity($1, $2, $3, $4)`,
      [projectId, firebaseIdentity.uid, firebaseIdentity.email, firebaseIdentity.emailVerified],
    );
    user = result?.rows?.[0];
  } catch (error) {
    // Keep identity/provider data out of API logs; expose no DB or account details.
    console.error('[auth/firebase] identity resolution failed', error?.code || 'DB_ERROR');
    return res.status(503).json({ error: 'AUTH_UNAVAILABLE', message: 'Autenticación no disponible temporalmente.' });
  }

  if (!user) {
    // No linking or account creation by matching email. This response does not
    // reveal whether an account exists in PostgreSQL.
    return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'No se pudo iniciar sesión.' });
  }

  const audience = audienceForRole(user.rol);
  const role = toApiRole(user.rol);
  if (!audience || !role || !Number.isSafeInteger(Number(user.user_id))) {
    return res.status(403).json({ error: 'ACCOUNT_NOT_ELIGIBLE', message: 'La cuenta no puede iniciar sesión.' });
  }

  try {
    const apiToken = jwt.sign(
      { id: Number(user.user_id), email: user.email, role, rol: user.rol, audience },
      getJwtSecret(),
      { expiresIn: '7d', audience },
    );
    return res.status(200).json({
      success: true,
      token: apiToken,
      user: {
        id: String(user.user_id),
        email: user.email,
        role,
        onboarding_completo: Boolean(user.onboarding_completo),
      },
    });
  } catch (error) {
    console.error('[auth/firebase] API session issuance failed');
    return res.status(503).json({ error: 'AUTH_UNAVAILABLE', message: 'Autenticación no disponible temporalmente.' });
  }
}

module.exports = { exchangeFirebase, audienceForRole };
