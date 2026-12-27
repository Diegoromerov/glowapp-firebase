// backend/src/services/whatsappCrypto.js
//
// Cifrado AES-256-GCM para tokens de cuentas WhatsApp dedicadas
// (whatsapp_accounts.access_token_enc). La clave va en
// WHATSAPP_TOKEN_KEY (base64 de 32 bytes o hex de 64).
// Formato del texto cifrado: base64(iv).base64(tag).base64(ciphertext).

'use strict';

const crypto = require('crypto');

function leerClave(clave) {
  const raw = String(clave ?? process.env.WHATSAPP_TOKEN_KEY ?? '').trim();
  if (!raw) return null;
  try {
    const buf = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
    return buf.length === 32 ? buf : null;
  } catch (_) {
    return null;
  }
}

/**
 * Cifra un secreto. Lanza si WHATSAPP_TOKEN_KEY no es válida: fallar cerrado
 * es mejor que guardar un token en claro.
 * @returns {string} iv.tag.ciphertext en base64
 */
function encryptSecret(texto, clave) {
  const key = leerClave(clave);
  if (!key) throw new Error('WHATSAPP_TOKEN_KEY no configurada o inválida (32 bytes base64/hex).');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const textoCifrado = Buffer.concat([cipher.update(String(texto ?? ''), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString('base64'), tag.toString('base64'), textoCifrado.toString('base64')].join('.');
}

/**
 * Descifra un secreto. Devuelve null si la clave no existe o el dato está
 * alterado (nunca lanza hacia el llamador normal).
 */
function decryptSecret(cifrado, clave) {
  const key = leerClave(clave);
  if (!key || typeof cifrado !== 'string') return null;
  const partes = cifrado.split('.');
  if (partes.length !== 3) return null;
  try {
    const iv = Buffer.from(partes[0], 'base64');
    const tag = Buffer.from(partes[1], 'base64');
    const data = Buffer.from(partes[2], 'base64');
    if (iv.length !== 12 || tag.length !== 16) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch (_) {
    return null;
  }
}

/** Genera una clave nueva en base64 (para WHATSAPP_TOKEN_KEY). */
function generarClave() {
  return crypto.randomBytes(32).toString('base64');
}

module.exports = { encryptSecret, decryptSecret, generarClave };
