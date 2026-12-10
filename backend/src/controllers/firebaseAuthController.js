const jwt = require('jsonwebtoken');
const { z } = require('zod');
const { pool } = require('../config/db');
const { getJwtSecret, toApiRole } = require('../config/jwt');
const tenantRouting = require('../config/tenantRouting');
const { huellasDePeticion } = require('../utils/hashSenal');
const xpBienvenidaService = require('../services/xpBienvenidaService');
const { atribuirInvitacion } = require('../services/referralService');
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

const firebaseRegistrationSchema = z.object({
  idToken: z.string().min(20).max(8192),
  full_name: z.string().trim().min(1).max(100),
  phone: z.string().trim().max(20).optional().nullable(),
  acepta_terminos: z.literal(true),
  version_terminos: z.string().trim().min(1).max(40).optional(),
  ref: z.string().trim().max(20).optional().nullable(),
});

async function registerFirebaseClient(req, res) {
  const parsed = firebaseRegistrationSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'INVALID_REQUEST', message: 'Revisa los datos y acepta los términos para continuar.' });
  }

  let projectId;
  let firebaseIdentity;
  try {
    projectId = projectIdFromEnv();
    firebaseIdentity = await verifyFirebaseIdToken(parsed.data.idToken);
  } catch (error) {
    if (error instanceof FirebaseTokenRejectedError || error?.code === 'FIREBASE_TOKEN_REJECTED') {
      return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'No se pudo completar el registro.' });
    }
    if (error instanceof FirebaseAuthUnavailableError || error?.code === 'FIREBASE_AUTH_UNAVAILABLE') {
      return res.status(503).json({ error: 'AUTH_UNAVAILABLE', message: 'Autenticación no disponible temporalmente.' });
    }
    console.error('[auth/firebase] registration token verification failed');
    return res.status(503).json({ error: 'AUTH_UNAVAILABLE', message: 'Autenticación no disponible temporalmente.' });
  }

  // The signed Firebase token supplies the address. A client-provided email,
  // role, tenant, or business id is never accepted as identity authority.
  if (!firebaseIdentity.email) {
    return res.status(400).json({ error: 'INVALID_REQUEST', message: 'La cuenta Firebase no tiene un correo asociado.' });
  }

  const requestFingerprints = huellasDePeticion(req);
  const termsIp = req.ip || req.socket?.remoteAddress || null;
  const termsVersion = parsed.data.version_terminos || '2026-11-29';
  let account;
  try {
    const result = await tenantRouting.runAsSystem({ pool }, (client) => client.query(
      `SELECT user_id, email, rol, tenant_id, onboarding_completo, created
         FROM public.app_register_firebase_client(
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10
         )`,
      [
        projectId,
        firebaseIdentity.uid,
        firebaseIdentity.email,
        firebaseIdentity.emailVerified,
        parsed.data.full_name,
        parsed.data.phone || null,
        termsVersion,
        termsIp,
        requestFingerprints.ipHash || null,
        requestFingerprints.deviceHash || null,
      ],
    ));
    account = result?.rows?.[0];
  } catch (error) {
    if (error?.code === '23505') {
      return res.status(409).json({ error: 'ACCOUNT_CONFLICT', message: 'No se pudo completar el registro con esos datos.' });
    }
    console.error('[auth/firebase] registration persistence failed', error?.code || 'DB_ERROR');
    return res.status(503).json({ error: 'AUTH_UNAVAILABLE', message: 'No se pudo completar el registro temporalmente.' });
  }

  if (!account) {
    // Existing business accounts are not linked by matching email. This is a
    // generic conflict and does not disclose whether the address exists.
    return res.status(409).json({ error: 'ACCOUNT_CONFLICT', message: 'No se pudo completar el registro con esos datos.' });
  }

  // Do not grant signup rewards for unverified addresses. The client retries
  // this idempotent registration after verification; exchange also repairs XP
  // for users who return through login instead of the pending screen.
  if (firebaseIdentity.emailVerified) {
    await xpBienvenidaService.acreditarXpBienvenida({ userId: account.user_id });
  }
  if (firebaseIdentity.emailVerified && parsed.data.ref) {
    try {
      await atribuirInvitacion({ nuevoUsuarioId: account.user_id, codigo: parsed.data.ref });
    } catch (error) {
      console.warn('[auth/firebase] referral attribution did not complete');
    }
  }

  return res.status(account.created ? 201 : 200).json({
    success: true,
    created: Boolean(account.created),
    email_verified: firebaseIdentity.emailVerified,
    user: {
      id: String(account.user_id),
      email: account.email,
      role: toApiRole(account.rol),
    },
  });
}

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

  // Award welcome XP only after Firebase has confirmed the email. The service
  // makes retries safe, so interrupted exchanges cannot duplicate the reward.
  await xpBienvenidaService.acreditarXpBienvenida({ userId: user.user_id });

  const audience = audienceForRole(user.rol);
  const role = toApiRole(user.rol);
  if (!audience || !role || !Number.isSafeInteger(Number(user.user_id))) {
    return res.status(403).json({ error: 'ACCOUNT_NOT_ELIGIBLE', message: 'La cuenta no puede iniciar sesión.' });
  }

  try {
    const apiToken = jwt.sign(
      { id: Number(user.user_id), email: user.email, role, rol: user.rol, audience, email_verificado: firebaseIdentity.emailVerified },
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

module.exports = { exchangeFirebase, registerFirebaseClient, audienceForRole };
