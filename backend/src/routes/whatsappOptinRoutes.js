// backend/src/routes/whatsappOptinRoutes.js
// Consentimiento de WhatsApp del cliente autenticado (F1).
// Montado en /api/whatsapp.

'use strict';

const express = require('express');
const router = express.Router();
const { authMiddleware } = require('../middleware/auth');
const ctrl = require('../controllers/whatsappOptinController');

router.get('/optin', authMiddleware, ctrl.getOptin);
router.post('/optin', authMiddleware, ctrl.postOptin);
router.delete('/optin', authMiddleware, ctrl.deleteOptin);

module.exports = router;
