// backend/src/routes/whatsappWebhook.js
//
// Webhook público de WhatsApp Cloud API (Meta):
//   GET  /api/webhooks/whatsapp → verificación (hub.verify_token).
//   POST /api/webhooks/whatsapp → eventos firmados con X-Hub-Signature-256
//        (HMAC SHA-256 del cuerpo crudo). Responde 200 inmediato y procesa
//        en segundo plano (Meta reintenta si tarda >5 s).

'use strict';

const express = require('express');
const { verifySignature, verifyChallenge } = require('../services/whatsappSignature');
const { procesarEventos } = require('../services/whatsappInboundService');

function crearWhatsappWebhookRouter({ env = process.env, procesar = procesarEventos, logger = console } = {}) {
  const router = express.Router();

  router.get('/', (req, res) => {
    const challenge = verifyChallenge(req.query, env.META_WHATSAPP_VERIFY_TOKEN);
    if (!challenge) {
      return res.status(403).type('text/plain').send('Forbidden');
    }
    return res.status(200).type('text/plain').send(challenge);
  });

  router.post('/', (req, res) => {
    const secreto = env.META_WHATSAPP_APP_SECRET;
    const raw = req.rawBody || Buffer.from(JSON.stringify(req.body || {}), 'utf8');
    if (!verifySignature(raw, req.headers['x-hub-signature-256'], secreto)) {
      logger.warn(JSON.stringify({ evento: 'wa_webhook', motivo: 'firma_invalida' }));
      return res.status(401).json({ error: 'Firma inválida.' });
    }
    res.status(200).json({ received: true });
    setImmediate(() => {
      Promise.resolve()
        .then(() => procesar(req.body || {}, { logger }))
        .then((r) => {
          if (r && (r.inbound || r.estados || r.duplicados)) {
            logger.log(JSON.stringify({ evento: 'wa_webhook', ...r }));
          }
        })
        .catch((e) =>
          logger.error(
            JSON.stringify({ evento: 'wa_webhook_error', detalle: String(e.message || e).slice(0, 160) })
          )
        );
    });
  });

  return router;
}

const router = crearWhatsappWebhookRouter();
module.exports = router;
module.exports.crearWhatsappWebhookRouter = crearWhatsappWebhookRouter;
