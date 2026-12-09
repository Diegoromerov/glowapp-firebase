// backend/src/middleware/requireEmailVerified.js
// Fase 4: Middleware para exigir email verificado en endpoints transaccionales

/**
 * Middleware que verifica que el usuario tenga el email verificado.
 * Debe usarse DESPUÉS de authMiddleware (que pone req.user).
 * 
 * Uso:
 *   router.post('/bookings', authMiddleware, requireEmailVerified, bookingController.createBooking);
 *   router.post('/payments', authMiddleware, requireEmailVerified, paymentController.processPayment);
 * 
 * Fase 2-3: No se aplica (email verification opcional)
 * Fase 4+: Se aplica a rutas de reserva, pago, propina, tienda
 */

const requireEmailVerified = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ 
      error: 'UNAUTHORIZED', 
      message: 'Se requiere autenticación.' 
    });
  }

  // Fase 4: email_verificado obligatorio para transacciones
  // En Fase 2-3 este middleware NO se monta, por lo que no bloquea
  if (req.user.email_verificado !== true) {
    return res.status(403).json({
      error: 'EMAIL_NOT_VERIFIED',
      message: 'Debes verificar tu correo electrónico antes de realizar esta operación.',
      code: 'EMAIL_VERIFICATION_REQUIRED',
      action: 'VERIFY_EMAIL'
    });
  }

  next();
};

module.exports = { requireEmailVerified };