// Códigos OTP por correo para verificar la cuenta (usuarios LOCAL).
// El registro por correo no dejaba forma de verificar el email y los usuarios
// quedaban bloqueados con 403 EMAIL_NOT_VERIFIED en compras y reservas.
// Reutiliza el patrón de OTP de "recuperar contraseña" (Redis + email.service).

'use strict';

const crypto = require('crypto');
const { pool } = require('../config/db');
const tenantRouting = require('../config/tenantRouting');
const redisClient = require('../config/redis');
const emailService = require('../services/email.service');

const OTP_TTL_SECONDS = 600;      // 10 minutos
const COOLDOWN_SECONDS = 60;      // puede pedir otro código tras 1 min
const MAX_ATTEMPTS = 5;

const otpKey = (userId) => `beauty:email_verify:otp:${userId}`;
const attemptsKey = (userId) => `beauty:email_verify:attempts:${userId}`;
const cooldownKey = (userId) => `beauty:email_verify:cooldown:${userId}`;

async function cargarUsuario(userId) {
  const res = await tenantRouting.runAsSystem({ pool }, (client) => client.query(
    `SELECT id, nombre, email, email_verificado
       FROM usuarios
      WHERE id = $1`,
    [userId]
  ));
  return (res.rows || [])[0] || null;
}

async function solicitarCodigo(req, res) {
  try {
    if (!req.user?.id) return res.status(401).json({ error: 'UNAUTHORIZED' });
    const usuario = await cargarUsuario(req.user.id);
    if (!usuario) return res.status(401).json({ error: 'USER_NOT_FOUND' });
    if (usuario.email_verificado === true) {
      return res.json({ success: true, alreadyVerified: true, message: 'Tu correo ya está verificado.' });
    }
    if (!redisClient || !redisClient.isReady) {
      return res.status(503).json({ error: 'VERIFICATION_UNAVAILABLE', message: 'El servicio de verificación no está disponible temporalmente.' });
    }

    // Enfriamiento corto para que no se pueda bombardear el correo del usuario.
    const cooldown = await redisClient.eval(
      `if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
       redis.call('SET', KEYS[1], '1', 'EX', ARGV[1])
       return 1`,
      { keys: [cooldownKey(usuario.id)], arguments: [String(COOLDOWN_SECONDS)] }
    );
    if (Number(cooldown) !== 1) {
      return res.status(429).json({
        error: 'EMAIL_VERIFICATION_COOLDOWN',
        message: `Espera ${COOLDOWN_SECONDS} segundos antes de pedir otro código.`,
      });
    }

    const otp = crypto.randomInt(100000, 1000000).toString();
    const stored = await redisClient.eval(
      `redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
       redis.call('DEL', KEYS[2])
       return 1`,
      { keys: [otpKey(usuario.id), attemptsKey(usuario.id)], arguments: [otp, String(OTP_TTL_SECONDS)] }
    );
    if (Number(stored) !== 1) throw new Error('Redis no confirmó el código');

    try {
      await emailService.sendEmailVerificationOtp({
        to: usuario.email,
        otp,
        userName: usuario.nombre,
      });
    } catch (emailErr) {
      console.error('❌ Error enviando código de verificación:', emailErr.message);
      try { await redisClient.del(otpKey(usuario.id)); } catch (_) {}
      try { await redisClient.del(cooldownKey(usuario.id)); } catch (_) {}
      return res.status(503).json({
        error: 'EMAIL_DELIVERY_FAILED',
        message: 'No pudimos enviar el correo de verificación. Intenta de nuevo.',
      });
    }

    const body = {
      success: true,
      message: 'Te enviamos un código de 6 dígitos a tu correo. Vence en 10 minutos.',
    };
    if (process.env.EXPOSE_DEV_OTP === 'true'
      && (process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test')) {
      body.otp = otp;
    }
    return res.json(body);
  } catch (error) {
    console.error('❌ ERROR solicitar verificación de correo:', error.message);
    return res.status(500).json({ error: 'EMAIL_VERIFICATION_ERROR', message: 'No pudimos enviar el código de verificación.' });
  }
}

async function confirmarCodigo(req, res) {
  try {
    if (!req.user?.id) return res.status(401).json({ error: 'UNAUTHORIZED' });
    const codigo = String(req.body?.codigo ?? '').trim();
    if (!/^\d{6}$/.test(codigo)) {
      return res.status(400).json({ error: 'EMAIL_VERIFICATION_INVALID_FORMAT', message: 'Escribe el código de 6 dígitos que llegó a tu correo.' });
    }
    const usuario = await cargarUsuario(req.user.id);
    if (!usuario) return res.status(401).json({ error: 'USER_NOT_FOUND' });
    if (usuario.email_verificado === true) {
      return res.json({ success: true, email_verificado: true, alreadyVerified: true, message: 'Tu correo ya está verificado.' });
    }
    if (!redisClient || !redisClient.isReady) {
      return res.status(503).json({ error: 'VERIFICATION_UNAVAILABLE', message: 'El servicio de verificación no está disponible temporalmente.' });
    }

    // Compara y consume en una sola operación atómica; cuenta intentos fallidos.
    const result = await redisClient.eval(
      `local attempts = tonumber(redis.call('GET', KEYS[2]) or '0')
       if attempts >= tonumber(ARGV[2]) then return -2 end
       local stored = redis.call('GET', KEYS[1])
       if not stored then return -1 end
       if stored == ARGV[1] then
         redis.call('DEL', KEYS[1])
         redis.call('DEL', KEYS[2])
         return 1
       end
       redis.call('INCR', KEYS[2])
       if redis.call('TTL', KEYS[2]) < 0 then redis.call('EXPIRE', KEYS[2], ARGV[3]) end
       return 0`,
      { keys: [otpKey(usuario.id), attemptsKey(usuario.id)], arguments: [codigo, String(MAX_ATTEMPTS), String(OTP_TTL_SECONDS)] }
    );

    const code = Number(result);
    if (code === 1) {
      await tenantRouting.runAsSystem({ pool }, (client) => client.query(
        'UPDATE usuarios SET email_verificado = TRUE WHERE id = $1 AND email_verificado = FALSE',
        [usuario.id]
      ));
      return res.json({
        success: true,
        email_verificado: true,
        message: '¡Correo verificado! Ya puedes comprar y reservar.',
      });
    }
    if (code === -2) {
      return res.status(429).json({
        error: 'EMAIL_VERIFICATION_TOO_MANY',
        message: 'Demasiados intentos fallidos. Pide un código nuevo.',
      });
    }
    if (code === -1) {
      return res.status(400).json({
        error: 'EMAIL_VERIFICATION_EXPIRED',
        message: 'El código venció o ya se usó. Pide uno nuevo.',
      });
    }
    return res.status(400).json({
      error: 'EMAIL_VERIFICATION_INVALID',
      message: 'Código incorrecto. Revísalo e intenta de nuevo.',
    });
  } catch (error) {
    console.error('❌ ERROR confirmar verificación de correo:', error.message);
    return res.status(503).json({ error: 'VERIFICATION_UNAVAILABLE', message: 'No pudimos verificar el código en este momento.' });
  }
}

module.exports = { solicitarCodigo, confirmarCodigo, OTP_TTL_SECONDS, COOLDOWN_SECONDS, MAX_ATTEMPTS };
