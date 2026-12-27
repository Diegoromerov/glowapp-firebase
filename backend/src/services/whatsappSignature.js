// backend/src/services/whatsappSignature.js
//
// Firma y verificación del webhook de WhatsApp Cloud API (Meta):
//   · GET  /api/webhooks/whatsapp  → verificación con hub.verify_token.
//   · POST /api/webhooks/whatsapp  → X-Hub-Signature-256 = "sha256=<hmac>" del
//     cuerpo EXACTO recibido, con META_WHATSAPP_APP_SECRET.
// También utilidades para enmascarar teléfonos en logs.

'use strict';

const crypto = require('crypto');

const timingSafeEqualHex = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

/**
 * Verifica el header X-Hub-Signature-256 contra el cuerpo crudo.
 * @param {Buffer|string|object} rawBody cuerpo crudo (Buffer/string) o, si no
 *   está disponible, el objeto JSON (se serializa: puede fallar si Meta manda
 *   espacios/orden distintos; por eso el webhook guarda rawBody).
 * @param {string} signatureHeader valor de X-Hub-Signature-256 ("sha256=...").
 * @param {string} appSecret META_WHATSAPP_APP_SECRET.
 */
function verifySignature(rawBody, signatureHeader, appSecret) {
  if (!appSecret || typeof signatureHeader !== 'string') return false;
  const prefijo = 'sha256=';
  if (!signatureHeader.startsWith(prefijo)) return false;
  const recibida = signatureHeader.slice(prefijo.length).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(recibida)) return false;
  let cuerpo;
  if (Buffer.isBuffer(rawBody)) cuerpo = rawBody;
  else if (typeof rawBody === 'string') cuerpo = Buffer.from(rawBody, 'utf8');
  else cuerpo = Buffer.from(JSON.stringify(rawBody ?? {}), 'utf8');
  const esperada = crypto.createHmac('sha256', appSecret).update(cuerpo).digest('hex');
  return timingSafeEqualHex(esperada, recibida);
}

/**
 * Verificación GET del webhook de Meta.
 * @returns {string|null} hub.challenge si es válida; null si no.
 */
function verifyChallenge(query, verifyToken) {
  const q = query || {};
  const mode = q['hub.mode'];
  const token = q['hub.verify_token'];
  const challenge = q['hub.challenge'];
  if (!verifyToken || mode !== 'subscribe' || token !== verifyToken) return null;
  if (typeof challenge !== 'string' || !/^[0-9A-Za-z_-]{1,200}$/.test(challenge)) return null;
  return challenge;
}

/** Enmascara un teléfono para logs: "+573001234567" → "+573***4567". */
function maskPhone(phone) {
  const p = String(phone || '').replace(/[^\d+]/g, '');
  if (!p) return '';
  if (p.length <= 6) return `${p.slice(0, 2)}***`;
  return `${p.slice(0, 4)}***${p.slice(-4)}`;
}

module.exports = { verifySignature, verifyChallenge, maskPhone };
