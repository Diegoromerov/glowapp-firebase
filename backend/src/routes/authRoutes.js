const { wrapRouterAsync } = require('../utils/expressAsync');
const express = require('express');
const router = express.Router();
const { pool } = require('../config/db');
const { register, login, logout, forgotPassword, resetPassword, oauth, onboarding, acceptBiometricsConsent, saveFcmToken, getReferralInfo, deleteAccount, changePassword, selectRole, switchContext, switchPersonalContext } = require('../controllers/authController');
const { googleSignIn, facebookSignIn } = require('../controllers/oauthController');
const { exchangeFirebase, registerFirebaseClient } = require('../controllers/firebaseAuthController');
const { solicitarCodigo, confirmarCodigo } = require('../controllers/emailVerificationController');
const { authMiddleware } = require('../middleware/auth');
const { authLimiter, passwordResetLimiter } = require('../middleware/rateLimiter');

router.post('/register', authLimiter, register);
router.post('/login', authLimiter, login);
router.get('/session', authMiddleware, async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT id, email, rol, onboarding_completo FROM usuarios WHERE id = $1',
      [req.user.id]
    );
    if (!rows.length) return res.status(404).json({ success: false, error: 'Usuario no encontrado' });
    res.json({ success: true, user: rows[0] });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Error al obtener sesión' });
  }
});
router.post('/logout', authMiddleware, logout);
router.post('/forgot-password', passwordResetLimiter, forgotPassword);
router.post('/reset-password', passwordResetLimiter, resetPassword);
router.post('/oauth', authLimiter, oauth);
router.post('/google', authLimiter, googleSignIn);
router.post('/facebook', authLimiter, facebookSignIn);
router.post('/firebase/exchange', authLimiter, exchangeFirebase);
router.post('/firebase/register', authLimiter, registerFirebaseClient);
router.post('/select-role', authMiddleware, selectRole);
router.post('/context/switch', authMiddleware, switchContext);
// Fase 5 · D5.3: volver al contexto personal (independiente) desde la esfera "Salón".
router.post('/context/personal', authMiddleware, switchPersonalContext);
router.patch('/onboarding', authMiddleware, onboarding);
router.patch('/biometrics/consent', authMiddleware, acceptBiometricsConsent);
router.post('/fcm-token', authMiddleware, saveFcmToken);
router.post('/email-verification/request', authMiddleware, solicitarCodigo);
router.post('/email-verification/confirm', authMiddleware, confirmarCodigo);
router.get('/referral-info', authMiddleware, getReferralInfo);
router.delete('/delete-account', authMiddleware, deleteAccount);
router.patch('/change-password', authMiddleware, changePassword);

wrapRouterAsync(router);
module.exports = router;
