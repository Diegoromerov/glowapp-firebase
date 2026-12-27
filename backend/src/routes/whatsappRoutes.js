// backend/src/routes/whatsappRoutes.js
// Rutas del salón para WhatsApp (F0): consultar estado y guardar preferencias.
// El interruptor de emergencia es FEATURE_FLAGS {"whatsapp_salon": false}.

'use strict';

const express = require('express');
const router = express.Router();
const { requireFlag } = require('./configRoutes');
const { authMiddleware } = require('../middleware/auth');
const { requireSalonRole, SUB_ROLES } = require('../middleware/ownerGuard');
const whatsappSalonController = require('../controllers/whatsappSalonController');

const ROLES_CONFIG = [SUB_ROLES.DUENO, SUB_ROLES.ADMINISTRADOR];

router.get(
  '/:salonId/whatsapp',
  requireFlag('whatsapp_salon'),
  authMiddleware,
  requireSalonRole(...ROLES_CONFIG),
  whatsappSalonController.getConfig
);

router.put(
  '/:salonId/whatsapp/config',
  requireFlag('whatsapp_salon'),
  authMiddleware,
  requireSalonRole(...ROLES_CONFIG),
  whatsappSalonController.putConfig
);

module.exports = router;
