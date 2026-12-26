// backend/src/middleware/rateLimiter.js
const rateLimit = require('express-rate-limit');
const crypto = require('crypto');

// 1. Limitador estricto para rutas de Autenticación (Login, Registro, Password Reset)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutos
  max: (process.env.NODE_ENV === 'test') ? 1000 : 10, // 10 intentos por IP en prod/dev, relajado en test
  message: { error: 'Demasiados intentos de autenticación. Intente de nuevo en 15 minutos.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Limitador local para OTP; solo se usa en development cuando no hay Redis.
const otpMemoryLimiter = rateLimit({
  windowMs: 10 * 60 * 1000, // 10 minutos
  max: (process.env.NODE_ENV === 'test') ? 1000 : 5, // 5 intentos por IP
  message: { error: 'Demasiados intentos de código OTP. Intente de nuevo en 10 minutos.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// En staging/producción el límite debe compartirse entre réplicas. Se cuentan
// IP y usuario autenticado en una sola operación Lua; Redis ausente/fallido
// cierra la ruta para que escalar el API no amplíe la ventana de fuerza bruta.
const otpLimiter = (req, res, next) => {
  if (process.env.NODE_ENV === 'test') return next();

  const redisClient = require('../config/redis');
  if (!redisClient || !redisClient.isReady || typeof redisClient.eval !== 'function') {
    if (process.env.NODE_ENV === 'development') return otpMemoryLimiter(req, res, next);
    return res.status(503).json({ error: 'La verificación OTP no está disponible temporalmente.' });
  }

  const windowSeconds = 10 * 60;
  const limit = 5;
  const hash = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');
  const ip = String(req.ip || req.socket?.remoteAddress || 'unknown');
  const userId = req.user?.id;
  if (userId === undefined || userId === null) {
    return res.status(401).json({ error: 'Debes iniciar sesión para solicitar o confirmar un OTP.' });
  }

  const ipKey = `beauty:rate:otp:ip:${hash(ip)}`;
  const userKey = `beauty:rate:otp:user:${hash(userId)}`;
  const script = `
    local ipCount = redis.call('INCR', KEYS[1])
    if ipCount == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
    local userCount = redis.call('INCR', KEYS[2])
    if userCount == 1 then redis.call('EXPIRE', KEYS[2], ARGV[1]) end
    return { ipCount, userCount }
  `;

  redisClient.eval(script, {
    keys: [ipKey, userKey],
    arguments: [String(windowSeconds)],
  }).then((counts) => {
    const ipCount = Number(counts?.[0]);
    const userCount = Number(counts?.[1]);
    if (!Number.isFinite(ipCount) || !Number.isFinite(userCount)) {
      return res.status(503).json({ error: 'La verificación OTP no está disponible temporalmente.' });
    }
    if (ipCount > limit || userCount > limit) {
      return res
        .set('Retry-After', String(windowSeconds))
        .status(429)
        .json({ error: 'Demasiados intentos de código OTP. Intenta de nuevo en 10 minutos.' });
    }
    return next();
  }).catch((error) => {
    console.error('❌ No se pudo verificar el límite OTP:', error.message);
    return res.status(503).json({ error: 'La verificación OTP no está disponible temporalmente.' });
  });
};

// Password reset must share its counters across API replicas. The standard
// express-rate-limit MemoryStore is process-local and is not a security bound
// when Railway runs more than one replica. A single Lua script increments both
// fixed-window counters atomically in Redis; Redis failure closes the route.
const passwordResetLimiter = (req, res, next) => {
  const redisClient = require('../config/redis');
  if (!redisClient || !redisClient.isReady || typeof redisClient.eval !== 'function') {
    return res.status(503).json({ error: 'Servicio de recuperación temporalmente no disponible.' });
  }

  const windowSeconds = 10 * 60;
  const ipLimit = 5;
  const accountLimit = 5;
  const email = String(req.body?.email || '').trim().toLowerCase();
  const ip = String(req.ip || req.socket?.remoteAddress || 'unknown');
  const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
  const ipKey = `beauty:rate:password-reset:ip:${hash(ip)}`;
  const accountKey = `beauty:rate:password-reset:account:${hash(email || 'missing-email')}`;
  const script = `
    local ipCount = redis.call('INCR', KEYS[1])
    if ipCount == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
    local accountCount = redis.call('INCR', KEYS[2])
    if accountCount == 1 then redis.call('EXPIRE', KEYS[2], ARGV[1]) end
    return { ipCount, accountCount }
  `;

  redisClient.eval(script, {
    keys: [ipKey, accountKey],
    arguments: [String(windowSeconds)],
  }).then((counts) => {
    const ipCount = Number(counts?.[0]);
    const accountCount = Number(counts?.[1]);
    if (!Number.isFinite(ipCount) || !Number.isFinite(accountCount)) {
      return res.status(503).json({ error: 'Servicio de recuperación temporalmente no disponible.' });
    }
    if (ipCount > ipLimit || accountCount > accountLimit) {
      return res
        .set('Retry-After', String(windowSeconds))
        .status(429)
        .json({ error: 'Demasiadas solicitudes de recuperación. Inténtalo más tarde.' });
    }
    return next();
  }).catch((error) => {
    console.error('❌ No se pudo verificar el límite de recuperación:', error.message);
    return res.status(503).json({ error: 'Servicio de recuperación temporalmente no disponible.' });
  });
};

// 3. Limitador para Pagos y Creación de Reservas
const paymentLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutos
  max: (process.env.NODE_ENV === 'test') ? 1000 : 20, // 20 transacciones por IP
  message: { error: 'Demasiadas solicitudes de pago/reserva. Intente de nuevo más tarde.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// 4. Helper dinámico para rate limit por usuario (ej: Chat)
const rateLimitByUser = (options = {}) => {
  return rateLimit({
    windowMs: options.windowMs || 15 * 60 * 1000,
    max: (process.env.NODE_ENV === 'test') ? 1000 : (options.max || 100),
    message: { error: options.message || 'Demasiados mensajes de chat. Por favor intente más tarde.' },
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false, default: false },
    keyGenerator: (req) => (req.user && req.user.id ? String(req.user.id) : req.ip),
  });
};

// 5. Helper por IP arbitrario
const rateLimitByIP = (options = {}) => {
  return rateLimit({
    windowMs: options.windowMs || 15 * 60 * 1000,
    max: (process.env.NODE_ENV === 'test' && process.env.TEST_RATE_LIMIT !== 'true') ? 1000 : (options.limit || options.max || 100),
    message: { error: 'Demasiadas solicitudes desde esta IP.' },
    standardHeaders: true,
    legacyHeaders: false,
  });
};

// 6. Limitador DEDICADO por IP para Login de Administradores (máx 5 en 15 min)
const adminLoginIpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: (process.env.NODE_ENV === 'test' && process.env.TEST_RATE_LIMIT !== 'true') ? 1000 : 5,
  message: { error: 'Demasiados intentos de acceso administrativo desde esta dirección IP. Intente de nuevo en 15 minutos.' },
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false, default: false },
});

// 7. Limitador DEDICADO por Cuenta (Email) para Login de Administradores (máx 5 en 15 min por email)
const adminLoginAccountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: (process.env.NODE_ENV === 'test' && process.env.TEST_RATE_LIMIT !== 'true') ? 1000 : 5,
  message: { error: 'Demasiados intentos de acceso fallidos para esta cuenta. Intente de nuevo en 15 minutos.' },
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false, default: false },
  keyGenerator: (req) => {
    const email = req.body && req.body.email ? String(req.body.email).toLowerCase().trim() : '';
    return email ? `admin_account_${email}` : (req.ip || '127.0.0.1');
  }
});

const TIER_LIMITS = {
  free: { requests: 30, windowMs: 60000 },
  premium: { requests: 100, windowMs: 60000 },
  anonymous: { requests: 10, windowMs: 60000 },
};

const GLOBAL_IP_LIMIT = { requests: 200, windowMs: 60000 };

const getTierLimit = (tier) => TIER_LIMITS[tier] || TIER_LIMITS.free;

const checkRateLimit = async (userId, tier = 'free') => {
  const limitConfig = getTierLimit(tier);
  return { allowed: true, remaining: limitConfig.requests, resetAt: new Date(Date.now() + limitConfig.windowMs), total: 0 };
};

const resetRateLimit = async (userId, tier = 'all') => {};

const redisClient = require('../config/redis');

const isRedisAvailable = () => redisClient && (redisClient.isOpen || redisClient.isReady);

const getRedisClient = async () => {
  if (redisClient && (redisClient.isOpen || redisClient.isReady)) {
    return redisClient;
  }
  return null;
};

module.exports = {
  authLimiter,
  otpLimiter,
  passwordResetLimiter,
  paymentLimiter,
  adminLoginIpLimiter,
  adminLoginAccountLimiter,
  rateLimitByUser,
  rateLimitByIP,
  TIER_LIMITS,
  GLOBAL_IP_LIMIT,
  getTierLimit,
  checkRateLimit,
  resetRateLimit,
  isRedisAvailable,
  getRedisClient,
};
