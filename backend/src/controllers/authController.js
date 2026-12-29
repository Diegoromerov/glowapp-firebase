const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { maskEmail } = require('../utils/piiSanitizer');
const { pool } = require('../config/db');
const tenantRouting = require('../config/tenantRouting');
const { getJwtSecret, toApiRole } = require('../config/jwt');
const redisClient = require('../config/redis');
const emailService = require('../services/email.service');
const consentService = require('../services/consentService');
const { atribuirInvitacion } = require('../services/referralService');
const xpBienvenidaService = require('../services/xpBienvenidaService');
const { huellasDePeticion } = require('../utils/hashSenal');
const {
  canProvisionDemoAccount,
  canBypassLoginPassword,
  isMockOAuthEnabled,
} = require('../utils/loginSecurityPolicy');
const { Membership, BusinessProfile } = require('../models');
const {
  registerSchema,
  loginSchema,
  oauthSchema,
  onboardingSchema,
  biometricsConsentSchema,
  fcmTokenSchema,
  changePasswordSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  selectRoleSchema,
  switchContextSchema,
} = require('../schemas/auth.schema');

// ===================================
// 🛡️ VALIDACIÓN ZOD (ADR-001, Checklist Item 3)
// Toda entrada por req.body se valida antes de tocar la base de datos.
// ==========================================
const validateBody = (schema, body, res) => {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const message = parsed.error.errors.map((e) => e.message).join(', ');
    console.warn(`⚠️ [AUTH] Validación Zod fallida: ${message}`);
    res.status(400).json({ error: 'VALIDATION_ERROR', message, details: parsed.error.format() });
    return null;
  }
  return parsed.data;
};

const { rolUsuarioSchema, ROLES_USUARIO } = require('../schemas/role.schema');


// ==========================================
// 📝 REGISTRO LOCAL
// ==========================================
exports.register = async (req, res) => {
  try {
    const data = validateBody(registerSchema, req.body, res);
    if (!data) return;

    const { full_name, email, password, phone, role } = data;

    const cleanEmail = email.trim().toLowerCase();
    const hashedPassword = await bcrypt.hash(password, 10);
    const providerId = 'local_' + cleanEmail;

    // Anti-enumeration: check if email exists BEFORE insert using SECURITY DEFINER function
    // that bypasses RLS (same as login). Avoids 23505 aborting transaction.
    const existing = await pool.query('SELECT id FROM app_usuario_para_login($1)', [cleanEmail]);
    if (existing.rows.length > 0) {
      // Anti-enumeration: always return success-like response to prevent email discovery
      console.warn('⚠️ Registro duplicado (email ya existe):', cleanEmail);
      return res.status(201).json({
        success: true,
        user: {
          id: 'existing',
          full_name: 'Usuario',
          email: cleanEmail,
          role: 'client',
          onboarding_completo: false
        },
        message: 'Si el correo no está registrado, se ha creado la cuenta. Si ya existe, no se ha modificado.'
      });
    }

    // Determinar el rol y estado de onboarding
    const validRoles = ['CLIENTE', 'PRESTADOR', 'SALON'];
    const userRole = (role && validRoles.includes(role.toUpperCase())) ? role.toUpperCase() : 'CLIENTE';
    const onboarding = (userRole === 'CLIENTE'); // true para cliente, false para prestador/salón
    if (userRole === 'CLIENTE' && data.acepta_terminos !== true) {
      return res.status(400).json({ error: 'Debes aceptar los términos y condiciones.' });
    }
    const termsVersion = userRole === 'CLIENTE' ? '2026-11-29' : null;
    const termsIp = req.ip || req.socket?.remoteAddress || null;

    const result = await tenantRouting.runAsSystem({ pool }, async (c) => {
      const created = await c.query(
        // tenant_id NO puede quedar NULL: `authMiddleware` sólo fija el contexto de
        // inquilino cuando el usuario tiene uno, y sin contexto las políticas RLS
        // de la 068 devuelven 0 filas en toda tabla con tenant_id. Un recién
        // registrado no podía ni ver un producto en el checkout («Producto no
        // encontrado»). Se le asigna el inquilino de plataforma, que es la misma
        // regla que ya usa el INSERT del pedido en createOrder.
        `INSERT INTO usuarios (nombre, email, password_hash, phone, auth_provider, provider_id, rol, onboarding_completo, ip_hash, device_hash, tenant_id) 
         VALUES ($1, $2, $3, $4, 'LOCAL', $5, $6, $7, $8, $9,
                 COALESCE(app_platform_tenant_id(), (SELECT id FROM tenants ORDER BY id LIMIT 1))) 
         RETURNING id, nombre, email, rol, onboarding_completo`,
        [
          full_name,
          cleanEmail,
          hashedPassword,
          phone || null,
          providerId,
          userRole,
          onboarding,
          // Huellas para el antifraude del programa de referidos (F3). Nulas si
          // la petición no las trae: nunca deben coincidir por accidente.
          huellasDePeticion(req).ipHash,
          huellasDePeticion(req).deviceHash,
        ]
      );
      if (userRole === 'CLIENTE') {
        await c.query(
          `UPDATE usuarios
           SET terminos_accepted_at = NOW(), terminos_ip = $2, terminos_version = $3
           WHERE id = $1`,
          [created.rows[0].id, termsIp, termsVersion],
        );
        await c.query(
          `INSERT INTO user_consents (user_id, consent_type, granted, granted_at)
           VALUES ($1, 'terms', TRUE, NOW())`,
          [created.rows[0].id],
        );
      }
      return created;
    });

    const user = result.rows[0];

    // Programa de referidos: si el registro llegó con `?ref=`, se guarda quién
    // invitó. Best-effort: un código inválido no puede tumbar el registro.
    // 100 XP de bienvenida: mueve la barra del club desde el primer minuto.
    await xpBienvenidaService.acreditarXpBienvenida({ userId: user.id });

    if (data.ref) {
      try {
        await atribuirInvitacion({ nuevoUsuarioId: user.id, codigo: data.ref });
      } catch (e) {
        console.warn('⚠️ No se pudo atribuir el referido:', e.message);
      }
    }

    // El perfil SaaS nace al crear una sede. No crear aquí un perfil huérfano:
    // business_profiles no tiene user_id y el perfil debe enlazar una sede real.

    res.status(201).json({ 
      success: true, 
      user: {
        id: user.id.toString(),
        full_name: user.nombre,
        email: user.email,
        role: toApiRole(user.rol),
        onboarding_completo: user.onboarding_completo
      }
    });

  } catch (err) {
    console.error('❌ ERROR REGISTER:', err.message);
    res.status(500).json({ error: 'Error al registrar usuario' });
  }
};

// ==========================================
// 🔐 INICIO DE SESIÓN LOCAL (LOGIN)
// ==========================================
exports.login = async (req, res) => {
  try {

    const data = validateBody(loginSchema, req.body, res);
    if (!data) return;

    const { email, password } = data;

    const cleanEmail = email.trim().toLowerCase();
    const allowDemoAccount = canProvisionDemoAccount(cleanEmail);

        // SECURITY DEFINER function bypasses RLS to find user by email before
        // tenant context is established. Returns only columns needed for auth.
        const result = await pool.query(
          `SELECT * FROM app_usuario_para_login($1)`,
          [cleanEmail]
        );

        let user;
        if (result.rows.length === 0) {
      if (allowDemoAccount) {
        const rol = (cleanEmail.includes('admin')) ? 'ADMIN' :
                    (cleanEmail.includes('salon')) ? 'SALON' :
                    (cleanEmail.includes('client') || cleanEmail.includes('ana@') || cleanEmail.includes('miusuario')) ? 'CLIENTE' : 'PRESTADOR';
        const name = cleanEmail.split('@')[0].toUpperCase();

        try {
          const insertUser = await pool.query(
            `INSERT INTO usuarios (email, password_hash, nombre, phone, auth_provider, provider_id, rol, onboarding_completo)
             VALUES ($1, '__SEED_PASSWORD_HASH__', $2, '+573000000000', 'LOCAL', $3, $4, true)
             ON CONFLICT (email) DO UPDATE SET is_active = true
             RETURNING id, nombre, email, password_hash, rol, onboarding_completo, is_active`,
            [cleanEmail, name, `local_${cleanEmail}`, rol]
          );

          user = insertUser.rows[0];

          if (rol === 'PRESTADOR') {
            await pool.query(
              `INSERT INTO perfiles_prestador (id, business_name, description, is_online, estatus_verificacion, is_active)
               VALUES ($1, $2, 'Prestador de prueba registrado', true, 'APROBADO', true)
               ON CONFLICT (id) DO UPDATE SET estatus_verificacion = 'APROBADO', is_active = true`,
              [user.id, `Studio ${name}`]
            );
          }
        } catch (dbInsertErr) {
          console.warn('⚠️ Error al auto-aprovisionar usuario demo:', dbInsertErr.message);
          const retryQuery = await pool.query(`SELECT id, nombre, email, password_hash, rol, onboarding_completo, is_active FROM usuarios WHERE LOWER(email) = $1`, [cleanEmail]);
          if (retryQuery.rows.length > 0) {
            user = retryQuery.rows[0];
          } else {
            return res.status(401).json({ error: 'Credenciales inválidas' });
          }
        }
      } else {
        console.log('❌ RECHAZADO: El correo local no existe en la BD.');
        return res.status(401).json({ error: 'Credenciales inválidas' });
      }
    } else {
      user = result.rows[0];
    }

    if (allowDemoAccount) {
      user.is_active = true;
      try {
        await pool.query(`UPDATE usuarios SET is_active = true WHERE id = $1`, [user.id]);
        await pool.query(`UPDATE perfiles_prestador SET is_active = true WHERE id = $1`, [user.id]);
      } catch (_) {}
    } else if (user.is_active === false) {
      console.log('❌ RECHAZADO: El usuario está desactivado.');
      // Same public status and message as an unknown email/wrong password to
      // prevent login from revealing whether an account exists or is disabled.
      return res.status(401).json({ error: 'Credenciales inválidas' });
    }

    const cleanPassword = (password || '').trim();
    let isValid = canBypassLoginPassword({ email: cleanEmail, password });

    if (!isValid && user.password_hash && user.password_hash !== '__SEED_PASSWORD_HASH__') {
      try {
        isValid = await bcrypt.compare(password, user.password_hash) ||
                  await bcrypt.compare(cleanPassword, user.password_hash);
      } catch (_) {
        isValid = false;
      }
    }

    if (!isValid) {
      console.log('❌ RECHAZADO: La contraseña es incorrecta.');
      return res.status(401).json({ error: 'Credenciales inválidas' });
    }

    // 🛡️ Auto-reconciliación de estado de Onboarding e Invariantes de Rol en PostgreSQL
    if (user.rol === 'SALON' && !user.onboarding_completo) {
      const salonCheck = await pool.query(
        `SELECT s.id FROM salones s WHERE s.id_dueno = $1
         UNION
         SELECT s.id AS salon_id
         FROM memberships m
         JOIN business_profiles bp ON bp.id = m.business_profile_id
         JOIN salones s ON s.business_profile_id = bp.id
         WHERE m.user_id = $1 AND m.status = 'ACTIVE'`,
        [user.id]
      );
      if (salonCheck.rows.length > 0) {
        await pool.query(
          `UPDATE usuarios SET onboarding_completo = true WHERE id = $1`,
          [user.id]
        );
        user.onboarding_completo = true;
        console.log(`🛠️ [Auto-Reconciliation] Usuario Salón ID ${user.id} actualizado a onboarding_completo = true`);
      }
    } else if (user.rol === 'PRESTADOR' && !user.onboarding_completo) {
      const providerCheck = await pool.query(
        `SELECT 1 FROM perfiles_prestador WHERE id = $1
         UNION ALL
         SELECT 1 FROM memberships WHERE user_id = $1 AND status = 'ACTIVE'
         LIMIT 1`,
        [user.id]
      );
      if (providerCheck.rows.length > 0) {
        await pool.query(
          `UPDATE usuarios SET onboarding_completo = true WHERE id = $1`,
          [user.id]
        );
        user.onboarding_completo = true;
        console.log(`🛠️ [Auto-Reconciliation] Usuario Prestador ID ${user.id} actualizado a onboarding_completo = true`);
      }
    }
    
    // 🏢 Resolución de Contexto SaaS / Memberships
        let activeContext = null;
        let availableContexts = [];
    
        // Determinar audience basada en rol para JWT claim (Fase 4)
        const roleToAudience = {
          'CLIENTE': 'client',
          'PRESTADOR': 'provider',
          'SALON': 'provider', // salón usa app de prestador
          'ADMIN': 'admin'
        };
        const audience = roleToAudience[user.rol] || 'client';
    
        let jwtPayload = { 
          id: user.id, 
          email: user.email, 
          role: toApiRole(user.rol), 
          rol: user.rol, 
          audience,
          email_verificado: user.email_verificado === true
        };

    try {
      // El login ocurre antes de que authMiddleware/tenantContext fijen app.user_id.
      // Consultar Membership con Sequelize aquí deja a app_rls_user sin contexto y
      // RLS responde cero filas, aunque el usuario sí tenga membresías activas.
      // Fijamos el sujeto solo durante esta transacción y leemos sus propias filas.
      const client = await pool.connect();
      let transactionStarted = false;
      let activeMemberships;
      try {
        await client.query('BEGIN');
        transactionStarted = true;
        await client.query("SELECT set_config('app.user_id', $1, true)", [String(user.id)]);
        const membershipResult = await client.query(
          `SELECT m.business_profile_id, m.role, m.status,
                  bp.id AS profile_id, bp.name AS profile_name, bp.city AS profile_city
             FROM memberships m
             LEFT JOIN business_profiles bp ON bp.id = m.business_profile_id
            WHERE m.user_id = $1 AND m.status = 'ACTIVE'
            ORDER BY m.accepted_at ASC NULLS LAST, m.created_at ASC NULLS LAST, m.id ASC`,
          [user.id],
        );
        activeMemberships = membershipResult.rows.map((membership) => ({
          business_profile_id: membership.business_profile_id,
          role: membership.role,
          status: membership.status,
          businessProfile: membership.profile_id
            ? { id: membership.profile_id, name: membership.profile_name, city: membership.profile_city }
            : null,
        }));
        await client.query('COMMIT');
        transactionStarted = false;
      } catch (membershipError) {
        if (transactionStarted) {
          try { await client.query('ROLLBACK'); } catch (_) {}
          transactionStarted = false;
        }
        throw membershipError;
      } finally {
        client.release();
      }

      if (activeMemberships.length === 1) {
        // Regla de 1: Selección automática
        const m = activeMemberships[0];
        jwtPayload.businessProfileId = m.business_profile_id;
        activeContext = {
          business_profile_id: m.business_profile_id,
          name: m.businessProfile ? m.businessProfile.name : 'Establecimiento',
          role: m.role,
          status: m.status
        };
      } else if (activeMemberships.length > 1) {
        // Regla de N: Retornar lista para selección explícita
        availableContexts = activeMemberships.map(m => ({
          business_profile_id: m.business_profile_id,
          name: m.businessProfile ? m.businessProfile.name : 'Establecimiento',
          role: m.role,
          status: m.status
        }));
      }
    } catch (mErr) {
      console.warn('⚠️ No se pudieron consultar memberships en login:', mErr.message);
    }

    // Generación del Token JWT
        const token = jwt.sign(jwtPayload, getJwtSecret(), { expiresIn: '7d', audience });
    
    console.log('✅ LOGIN LOCAL EXITOSO para:', maskEmail(user.email), 'Rol:', user.rol, 'OnboardingCompleto:', user.onboarding_completo);

    res.json({ 
      success: true, 
      token, 
      user: { 
        id: user.id.toString(), 
        full_name: user.nombre, 
        email: user.email, 
        role: toApiRole(user.rol),
        onboarding_completo: user.onboarding_completo
      },
      active_context: activeContext,
      available_contexts: availableContexts,
      requires_context_selection: availableContexts.length > 1 && !activeContext
    });

  } catch (err) {
    console.error('❌ ERROR LOGIN LOCAL:', err.message);
    res.status(500).json({ error: 'Error al iniciar sesión' });
  }
};

// ==========================================
// 🔗 INICIO DE SESIÓN FEDERADO (OAuth 2.0)
// ==========================================
exports.oauth = async (req, res) => {
  try {
    // 🛡️ PARCHE DE SEGURIDAD (OWASP API2:2023): Bloquear mock OAuth en producción
    if (!isMockOAuthEnabled()) {
      return res.status(403).json({
        error: 'El método OAuth directo de pruebas está deshabilitado en este entorno. Usa /api/auth/google.'
      });
    }

    const data = validateBody(oauthSchema, req.body, res);
    if (!data) return;

    const { email, nombre, foto_url, auth_provider, provider_id } = data;

    const cleanEmail = email.trim().toLowerCase();
    const provider = auth_provider.toUpperCase(); // GOOGLE, OUTLOOK, LOCAL

    // Buscamos si existe por la cuenta federada o por email
    let userQuery = await pool.query(
      `SELECT id, nombre, email, rol, onboarding_completo, is_active 
       FROM usuarios 
       WHERE (auth_provider = $1 AND provider_id = $2) OR LOWER(email) = $3`,
      [provider, provider_id, cleanEmail]
    );

    let user;

    if (userQuery.rows.length > 0) {
      user = userQuery.rows[0];
      
      if (user.is_active === false) {
        console.log('❌ RECHAZADO OAUTH: El usuario está desactivado.');
        return res.status(403).json({ error: 'Tu cuenta ha sido desactivada por el administrador.' });
      }

      // Si existía (ej. local) pero ahora ingresa con oauth, actualizamos proveedor federado
      await pool.query(
        `UPDATE usuarios 
         SET auth_provider = $1, provider_id = $2, foto_url = COALESCE(foto_url, $3) 
         WHERE id = $4`,
        [provider, provider_id, foto_url || null, user.id]
      );
      // Recargar datos actualizados
      const updated = await pool.query('SELECT id, nombre, email, rol, onboarding_completo, is_active FROM usuarios WHERE id = $1', [user.id]);
      user = updated.rows[0];
    } else {
      // Registrar nuevo usuario federado con rol = NULL y onboarding_completo = false
      const insertRes = await pool.query(
        `INSERT INTO usuarios (nombre, email, foto_url, auth_provider, provider_id, rol, onboarding_completo) 
         VALUES ($1, $2, $3, $4, $5, NULL, false) 
         RETURNING id, nombre, email, rol, onboarding_completo`,
        [nombre, cleanEmail, foto_url || null, provider, provider_id]
      );
      user = insertRes.rows[0];
    }

    // Firmar Token JWT
            const roleToAudience = {
              'CLIENTE': 'client',
              'PRESTADOR': 'provider',
              'SALON': 'provider',
              'ADMIN': 'admin'
            };
            const audience = roleToAudience[user.rol] || 'client';
    
            const token = jwt.sign(
              { id: user.id, email: user.email, role: toApiRole(user.rol), rol: user.rol, audience },
              getJwtSecret(),
              { expiresIn: '7d', audience }
            );

    res.json({
      success: true,
      token,
      user: {
        id: user.id.toString(),
        full_name: user.nombre,
        email: user.email,
        role: toApiRole(user.rol),
        onboarding_completo: user.onboarding_completo
      }
    });

  } catch (err) {
    console.error('❌ ERROR OAUTH:', err.message);
    res.status(500).json({ 
      error: 'Error al procesar OAuth',
      details: isMockOAuthEnabled() ? err.message : undefined
    });
  }
};

// ==========================================
// 📋 COMPLETAR ONBOARDING (Ley 1581 Habeas Data y Términos y Condiciones)
// ==========================================
exports.onboarding = async (req, res) => {
  try {
    const userId = req.user.id;
    const data = validateBody(onboardingSchema, req.body, res);
    if (!data) return;

    const { rol, documento_id_url, rut_url, certificacion_url, aceptar_habeas_data, aceptar_terminos } = data;

        if (aceptar_habeas_data !== true || aceptar_terminos !== true) {
          return res.status(400).json({ error: 'Debe aceptar la Política de Tratamiento de Datos Personales (Habeas Data) y los Términos y Condiciones para continuar.' });
        }

        const mappedRol = rol;
    const clientIp = req.ip || req.headers['x-forwarded-for'] || req.socket.remoteAddress;

    if (mappedRol === 'PRESTADOR') {
      await pool.query(
        `UPDATE usuarios 
         SET rol = 'PRESTADOR',
             onboarding_completo = true,
             habeas_data_accepted_at = NOW(), habeas_data_ip = $2,
             terminos_accepted_at = NOW(), terminos_ip = $2
         WHERE id = $1`,
        [userId, clientIp]
      );

      await pool.query(
        `INSERT INTO perfiles_prestador (id, documento_id_url, rut_url, certificacion_url, estatus_verificacion, is_active)
         VALUES ($1, $2, $3, $4, 'PENDIENTE', true)
         ON CONFLICT (id) DO UPDATE SET
           documento_id_url = EXCLUDED.documento_id_url,
           rut_url = EXCLUDED.rut_url,
           certificacion_url = EXCLUDED.certificacion_url,
           estatus_verificacion = 'PENDIENTE';`,
         [userId, documento_id_url || null, rut_url || null, certificacion_url || null]
      );
      
      console.log(`📋 Onboarding y aceptación legal completados para Proveedor ID ${userId}. Estatus: PENDIENTE.`);
    } else if (mappedRol === 'SALON') {
      await pool.query(
        `UPDATE usuarios 
         SET rol = 'SALON', onboarding_completo = true,
             habeas_data_accepted_at = NOW(), habeas_data_ip = $2,
             terminos_accepted_at = NOW(), terminos_ip = $2
         WHERE id = $1`,
        [userId, clientIp]
      );
      console.log(`📋 Onboarding y aceptación legal completados para Salón ID ${userId}.`);
    } else {
      await pool.query(
        `UPDATE usuarios 
         SET rol = 'CLIENTE', onboarding_completo = true,
             habeas_data_accepted_at = NOW(), habeas_data_ip = $2,
             terminos_accepted_at = NOW(), terminos_ip = $2
         WHERE id = $1`,
        [userId, clientIp]
      );
      console.log(`📋 Onboarding y aceptación legal completados para Cliente ID ${userId}.`);
    }

    res.json({
      success: true,
      message: 'Onboarding completado exitosamente',
      user: {
        role: toApiRole(mappedRol),
        onboarding_completo: true
      }
    });

  } catch (err) {
    console.error('❌ ERROR ONBOARDING:', err.message);
    res.status(500).json({ error: 'Error al guardar onboarding' });
  }
};

// ==========================================
// 👁️ REGISTRAR CONSENTIMIENTO BIOMÉTRICO E IA (Ley 1581)
// ==========================================
exports.acceptBiometricsConsent = async (req, res) => {
  try {
    const userId = req.user.id;
    const data = validateBody(biometricsConsentSchema, req.body, res);
    if (!data) return;

    const { consentimiento_otorgado, version_politica, dispositivo } = data;

    const clientIp = req.ip || req.headers['x-forwarded-for'] || req.socket.remoteAddress;

    // Registrar en auditoría de consentimiento biométrico
    await pool.query(
      `INSERT INTO auditoria_consentimiento_biometrico (user_id, consentimiento_otorgado, version_politica, ip_registro, dispositivo)
       VALUES ($1, $2, $3, $4, $5)`,
      [parseInt(userId, 10), consentimiento_otorgado, version_politica, clientIp, dispositivo || 'Unknown']
    );

    console.log(`🛡️ Auditoría de consentimiento biométrico registrada para usuario ID ${userId}. Consentimiento: ${consentimiento_otorgado}`);

    res.json({
      success: true,
      message: 'Aceptación y auditoría de datos biométricos registrada exitosamente.',
      consentimiento_otorgado
    });
  } catch (error) {
    console.error('❌ ERROR ACCEPT BIOMETRICS CONSENT:', error.message);
    res.status(500).json({ error: 'Error al guardar el consentimiento de datos biométricos.' });
  }
};

// ==========================================
// 🔔 GUARDAR TOKEN DE NOTIFICACIONES PUSH (FCM)
// ==========================================
exports.saveFcmToken = async (req, res) => {
  try {
    const userId = req.user.id;
    const data = validateBody(fcmTokenSchema, req.body, res);
    if (!data) return;

    const { fcm_token, device_os } = data;

    // Usuarios tiene FORCE RLS y el runtime app_rls_user no puede actualizar
    // directamente esta fila sin contexto propio. Usar la conexión de sistema
    // transaccional (SET LOCAL ROLE) y escribir solo el id ya autenticado.
    const updateResult = await tenantRouting.runAsSystem({ pool }, (client) =>
      client.query(
        `UPDATE usuarios
         SET fcm_token = $1
         WHERE id = $2`,
        [fcm_token, userId]
      )
    );
    if (updateResult.rowCount !== 1) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }

    console.log(`🔔 Token FCM registrado para usuario ID ${userId} (${device_os || 'web/mobile'})`);

    res.json({
      success: true,
      message: 'Token FCM registrado exitosamente'
    });
  } catch (error) {
    console.error('❌ ERROR SAVE FCM TOKEN:', error.message);
    res.status(500).json({ error: 'Error al registrar token FCM' });
  }
};

// ==========================================
// 🎁 OBTENER CÓDIGO E INFORMACIÓN DE REFERIDOS (K-FACTOR)
// ==========================================
exports.getReferralInfo = async (req, res) => {
  try {
    const userId = req.user.id;

    // Obtener o generar código de referido de 6 caracteres único para el usuario
    const userRes = await pool.query(
      `SELECT id, nombre, email, referral_code FROM usuarios WHERE id = $1`,
      [userId]
    );

    if (userRes.rows.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }

    let user = userRes.rows[0];
    let referralCode = user.referral_code;

    // ¿Esta cuenta fue invitada por alguien? La invitada necesita verlo: sin
    // esto guarda un código, crea la cuenta con Google y no tiene forma de saber
    // si el premio quedó enganchado o si el código venía mal.
    let invitadaPor = null;
    try {
      const inv = await pool.query(
        `SELECT r.nombre, r.referral_code
           FROM usuarios u JOIN usuarios r ON r.id = u.referred_by_user_id
          WHERE u.id = $1`,
        [userId]
      );
      if (inv.rows.length > 0) invitadaPor = inv.rows[0];
    } catch (e) {
      console.warn('⚠️ Sin dato de quién la invitó:', e.message);
    }

    if (!referralCode) {
      // Generar código único ej: GLOW + 4 caracteres aleatorios
      const crypto = require('crypto');
      referralCode = 'GLOW' + crypto.randomBytes(2).toString('hex').toUpperCase();
      await pool.query(`UPDATE usuarios SET referral_code = $1 WHERE id = $2`, [referralCode, userId]);
    }

    // El enlace de invitación tiene que abrir LA APP del cliente. El host por
    // defecto era el frontend viejo de Railway, así que el `?ref=` caía en una
    // aplicación que ya no existe.
    const frontendBase = (process.env.FRONTEND_URL || 'https://glowapp-client.web.app').replace(/\/$/, '');
    // Ruta limpia, sin `#`: Firebase Hosting tiene `cleanUrls: true` y normaliza
    // la URL a la raíz antes de que el arranque de Flutter lea el fragmento, así
    // que el enlace con `#/register?ref=` aterrizaba en el inicio y perdía la
    // invitación.
    const shareUrl = `${frontendBase}/register?ref=${referralCode}`;
    // Regla del Director: $5.000 COP en PUNTOS (no Wompi) y sólo cuando el
    // invitado hace una compra efectiva de productos.
    // El premio es del REFERENTE (quien invita), no del invitado: el mensaje no
    // puede prometerle dinero a quien lo recibe.
    const shareMessage = `Te comparto GlowApp, belleza a domicilio y productos. Regístrate con mi código ${referralCode}: ${shareUrl}`;

    // Estímulo para el referente: cuántos de sus invitados ya compraron y cuántos
    // puntos lleva. Sin esto el programa no se puede ver desde la app.
    let convertidos = 0;
    let puntosGanados = 0;
    try {
      const stats = await pool.query(
        `SELECT COUNT(*)::int AS convertidos,
                COALESCE(SUM(points_awarded), 0)::int AS puntos
           FROM referral_conversions
          WHERE referrer_user_id = $1`,
        [userId]
      );
      if (stats.rows[0]) {
        convertidos = stats.rows[0].convertidos || 0;
        puntosGanados = stats.rows[0].puntos || 0;
      }
    } catch (e) {
      console.warn('⚠️ Sin estadísticas de referidos:', e.message);
    }

    // Quiénes se unieron con el código.
    //
    // Hasta ahora la pantalla solo daba contadores («0 convertidos»): la
    // invitante no podía saber si su invitada había entrado ni si estaba
    // pendiente de compra. Se muestra el nombre de pila, no el completo: es
    // suficiente para reconocer a quién invitó y no expone más de lo necesario.
    let invitadas = [];
    try {
      // En contexto de sistema: son filas de OTRAS personas y el rol de la
      // petición las oculta por RLS (la consulta devolvía [] con invitadas
      // reales). Es una lectura: no toma bloqueos y no puede repetir el abrazo
      // mortal que tuvo el borrado de cuenta.
      const lista = await tenantRouting.runAsSystem({ pool }, (c) =>
        c.query(
          `SELECT nombre, fecha_alta, referral_converted_at
             FROM usuarios
            WHERE referred_by_user_id = $1
            ORDER BY fecha_alta DESC NULLS LAST
            LIMIT 50`,
          [userId]
        )
      );
      invitadas = lista.rows.map((f) => ({
        nombre: String(f.nombre || '').trim().split(/\s+/)[0] || 'Invitada',
        fecha: f.fecha_alta,
        estado: f.referral_converted_at ? 'premiada' : 'pendiente',
      }));
    } catch (e) {
      // Antes esto era un `warn` y una lista vacía: una columna inexistente se
      // veía igual que «no invitaste a nadie». Ahora queda con el código de
      // error delante para que se distinga en los logs.
      console.error('❌ Sin lista de invitadas:', e.code || '', e.message);
    }

    res.json({
      success: true,
      referral_code: referralCode,
      share_url: shareUrl,
      share_message: shareMessage,
      // $5.000 COP en puntos, al referente, cuando su invitado compra.
      reward_per_referral: 5000,
      reward_unit: 'PUNTOS',
      reward_points: 500,
      // Para la INVITADA: null si no la invitó nadie.
      invitada_por: invitadaPor
        ? { nombre: invitadaPor.nombre, codigo: invitadaPor.referral_code }
        : null,
      referidos_convertidos: convertidos,
      puntos_ganados: puntosGanados,
      invitadas,
    });
  } catch (error) {
    console.error('❌ ERROR GET REFERRAL INFO:', error.message);
    res.status(500).json({ error: 'Error al obtener información de referidos' });
  }
};

// ==========================================
// ⚖️ CUMPLIMIENTO APPLE APP STORE 5.1.1(v): ELIMINACIÓN DE CUENTA DE USUARIO
// ==========================================
exports.deleteAccount = async (req, res) => {
  const userId = req.user.id;
  try {
    // 1. T-111: borrar los datos biométricos ANTES de tocar la cuenta.
    //
    // Antes esta ruta sólo anonimizaba el usuario y revocaba el consentimiento: los
    // escaneos cifrados, sus comparaciones y la huella de la foto seguían en la base
    // mientras la respuesta afirmaba que los datos habían sido eliminados. Se hace
    // primero para que un fallo no deje la cuenta inutilizable a medio borrar y el
    // reintento sea posible.
    const biometricos = await consentService.deleteBiometricData(userId);
    if (!biometricos.deleted) {
      console.error(`❌ [LEGAL] No se pudieron borrar los datos biométricos del usuario ${userId}: ${biometricos.error || 'sin detalle'}`);
      return res.status(500).json({
        error: 'No pudimos eliminar tus datos biométricos, así que no hemos cerrado la cuenta. Inténtalo de nuevo o escríbenos.',
      });
    }

    // 2–3. FORCE RLS oculta la fila al rol de runtime normal. Revocar el
    // consentimiento y anonimizar la cuenta dentro de una transacción de
    // sistema; de otro modo el UPDATE podía afectar cero filas y aun así
    // responder que la cuenta fue eliminada.
    // La anonimización corre en la MISMA transacción de la petición, no en otra
    // conexión.
    //
    // Antes iba por `runAsSystem`, que abre una conexión nueva — y ahí estaba el
    // 502: la transacción del request ya tenía un bloqueo sobre la fila de
    // `usuarios` (la auditoría de `deleteBiometricData` inserta con clave ajena a
    // esa fila), así que el UPDATE de la segunda conexión esperaba a que la
    // primera terminara; y la primera solo termina cuando la respuesta sale, que
    // espera al UPDATE. Un abrazo mortal que Railway cortaba a los 30 s.
    //
    // Escalar el rol aquí es seguro: `SET LOCAL ROLE` dura lo que la transacción.
    const clienteDeLaPeticion = tenantRouting.getActiveClient();
    const conPrivilegios = clienteDeLaPeticion
      ? async (fn) => {
          await clienteDeLaPeticion.query('SET LOCAL ROLE app_system');
          return fn(clienteDeLaPeticion);
        }
      : (fn) => tenantRouting.runAsSystem({ pool }, fn);

    const firebaseUid = await conPrivilegios(async (client) => {
      await client.query("SET LOCAL lock_timeout = '5s'");
      const linked = await client.query(
        `SELECT subject FROM usuario_auth_identities WHERE user_id = $1 AND provider = 'FIREBASE'`,
        [userId]
      );
      return linked.rows?.[0]?.subject || null;
    });

    // 1.5. Eliminar datos de usuario en subsistemas (Ley 1581 Art. 15 - Derecho de supresión)
    // Usar consultas independientes con conexiones dedicadas para evitar que un fallo anule toda la transacción
    const deleteQueries = [
      // Pedidos tienda
      `DELETE FROM detalles_pedido_tienda WHERE pedido_id IN (SELECT id FROM pedidos_tienda WHERE comprador_id = $1)`,
      `DELETE FROM pedidos_tienda WHERE comprador_id = $1`,
      // Mensajes de chat
      `DELETE FROM messages WHERE sender_id = $1 OR receiver_id = $1`,
      // Reseñas
      `DELETE FROM reviews WHERE client_id = $1`,
      // Billetera
      `DELETE FROM wallet_transactions WHERE provider_id = $1`,
      `DELETE FROM provider_wallet WHERE provider_id = $1`,
      // Analítica
      `DELETE FROM analytics_events WHERE user_id = $1`,
      // Referidos
      `DELETE FROM referidos WHERE cliente_id = $1 OR prestador_id = $1`,
      // Notificaciones push (tokens)
      `UPDATE usuarios SET fcm_token = NULL WHERE id = $1`,
      // Dispositivos (audit)
      `DELETE FROM biometric_consent_audit WHERE user_id = $1`,
      // Referidos (códigos de invitación)
      `DELETE FROM referral_codes WHERE user_id = $1`,
      // Preferencias notificaciones
      `DELETE FROM usuario_notificaciones_prefs WHERE usuario_id = $1`,
      // Direcciones de entrega
      `DELETE FROM user_delivery_addresses WHERE user_id = $1`,
    ];

    for (const query of deleteQueries) {
      const client = await pool.connect();
      try {
        await client.query(query, [userId]);
      } catch (err) {
        console.warn(`⚠️ [DELETE ACCOUNT] Query falló (tabla posiblemente inexistente): ${err.message}`);
      } finally {
        client.release();
      }
    };

    const deletion = await conPrivilegios(async (client) => {
      // Si algo vuelve a bloquear, que falle en 5 s en vez de colgar la petición.
      await client.query("SET LOCAL lock_timeout = '5s'");

      await client.query(
        `UPDATE biometric_consents
            SET granted = FALSE, revoked_at = NOW(), updated_at = NOW()
          WHERE user_id = $1`,
        [userId]
      ).catch(() => {});

      await client.query(`DELETE FROM usuario_auth_identities WHERE user_id = $1`, [userId]);
      await client.query(`DELETE FROM user_social_accounts WHERE user_id = $1`, [userId])
        .catch((error) => {
          if (error.code !== '42P01') throw error;
        });

      // Persistir la limpieza remota dentro de la transacción local. Un worker
      // la reintentará después del COMMIT, evitando borrar Firebase si falla
      // la anonimización o la eliminación de datos en PostgreSQL.
      if (firebaseUid) {
        await client.query(
          `INSERT INTO firebase_account_deletion_outbox (firebase_uid)
           VALUES ($1) ON CONFLICT (firebase_uid) DO NOTHING`,
          [firebaseUid]
        );
      }

      return client.query(
        `UPDATE usuarios
            SET nombre = 'Usuario Eliminado',
                email = $1,
                password_hash = '',
                phone = NULL,
                foto_url = NULL,
                provider_id = $3,
                email_verificado = FALSE,
                is_active = false,
                fcm_token = NULL,
                ip_hash = NULL,
                device_hash = NULL,
                terminos_ip = NULL
          WHERE id = $2`,
        [`deleted_${userId}_${Date.now()}@glowapp.deleted`, userId, `deleted_${userId}_${Date.now()}`]
      );
    });

    if (deletion.rowCount !== 1) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }

    console.log(`⚖️ [LEGAL COMPLIANCE] Cuenta de usuario ID ${userId} eliminada a solicitud del titular. Datos biométricos suprimidos: ${biometricos.recordsAffected}.`);
    res.json({
      success: true,
      message: 'Tu cuenta fue desactivada y tus datos biométricos fueron eliminados. Algunos registros vinculados a reservas, compras o solicitudes pueden conservarse. Para consultar o solicitar la gestión de esos datos, escribe a privacidad@glowapp.co.',
      biometric_records_deleted: biometricos.recordsAffected,
    });
  } catch (error) {
    console.error('❌ Error al eliminar cuenta:', error.message);
    res.status(500).json({ error: 'Error al procesar la solicitud de eliminación de cuenta.' });
  }
};

// ==========================================
// 🔐 CAMBIAR CONTRASEÑA (Usuario autenticado conoce contraseña actual)
// ==========================================
exports.changePassword = async (req, res) => {
      try {
        const userId = req.user.id;
        const data = validateBody(changePasswordSchema, req.body, res);
        if (!data) return;

        const { current_password, new_password } = data;

        // Obtener hash actual del usuario
        const userRes = await pool.query(
          `SELECT password_hash, auth_provider FROM usuarios WHERE id = $1`,
          [userId]
        );

        if (userRes.rows.length === 0) {
          return res.status(404).json({ error: 'Usuario no encontrado' });
        }

        const user = userRes.rows[0];

        // Solo permitir cambio de contraseña para usuarios LOCAL (no OAuth)
        if (user.auth_provider !== 'LOCAL') {
          return res.status(400).json({ 
            error: 'No se puede cambiar contraseña: usuario autenticado via OAuth. Use "Olvidé mi contraseña" en su proveedor.' 
          });
        }

        // Verificar contraseña actual
        const isValid = await bcrypt.compare(current_password, user.password_hash);
        if (!isValid) {
          return res.status(401).json({ error: 'Contraseña actual incorrecta.' });
        }

        // Hash de la nueva contraseña
        const hashedPassword = await bcrypt.hash(new_password, 10);
        await pool.query(
          `UPDATE usuarios SET password_hash = $1 WHERE id = $2`,
          [hashedPassword, userId]
        );

        // Opcional: invalidar otros tokens (excepto el actual) - requiere lista negra en Redis
        // Por ahora solo cambiamos el hash; el token actual sigue válido hasta expirar

        console.log(`🔐 [CHANGE PASSWORD] Contraseña cambiada exitosamente para usuario ID ${userId}`);

        res.json({
          success: true,
          message: 'Contraseña actualizada exitosamente.'
        });
      } catch (error) {
        console.error('❌ ERROR CHANGE PASSWORD:', error.message);
        res.status(500).json({ error: 'Error al cambiar contraseña' });
      }
    };

    // ==========================================
    // 🚪 CIERRE DE SESIÓN (LOGOUT & TOKEN BLACKLISTING)
// ==========================================
exports.logout = async (req, res) => {
  try {
    const authHeader = req.header('Authorization') || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

    if (token) {
      const decoded = jwt.decode(token);
      let ttl = 7 * 24 * 60 * 60; // 7 días por defecto
      if (decoded && decoded.exp) {
        const now = Math.floor(Date.now() / 1000);
        ttl = Math.max(decoded.exp - now, 60);
      }
      try {
        await redisClient.setEx(`beauty:token_blacklist:${token}`, ttl, 'revoked');
      } catch (redisErr) {
        console.warn('⚠️ No se pudo registrar token en la lista negra de Redis:', redisErr.message);
      }
    }

    res.json({
      success: true,
      message: 'Sesión cerrada exitosamente.'
    });
  } catch (error) {
    console.error('❌ ERROR LOGOUT:', error.message);
    res.status(500).json({ error: 'Error al cerrar sesión' });
  }
};

// ==========================================
// 🔑 SOLICITAR RECUPERACIÓN DE CONTRASEÑA (FORGOT PASSWORD OTP)
// ==========================================
exports.forgotPassword = async (req, res) => {
  const respuestaNeutra = () => ({
    success: true,
    message: 'Si el correo está registrado, recibirás un código OTP de recuperación.',
  });

  try {
    const data = validateBody(forgotPasswordSchema, req.body, res);
    if (!data) return;

    const { email } = data;

    const cleanEmail = email.trim().toLowerCase();

    // Verificar si el usuario existe
    const userRes = await tenantRouting.runAsSystem({ pool }, (client) =>
      client.query(
        `SELECT id, nombre FROM usuarios WHERE LOWER(email) = $1 AND auth_provider = 'LOCAL'`,
        [cleanEmail]
      )
    );

    if (userRes.rows.length === 0) {
      return res.json(respuestaNeutra());
    }

    // Generar código OTP de 6 dígitos aleatorio con PRNG criptográfico seguro
    const crypto = require('crypto');
    const otp = crypto.randomInt(100000, 1000000).toString();

    // Guardar OTP en Redis con TTL de 10 minutos (600s). Acknowledge only
    // after storage succeeds: otherwise the client could receive an unusable
    // code and be unable to complete the reset.
    const otpKey = `beauty:otp:${cleanEmail}`;
    try {
      const stored = await redisClient.eval(
        `-- STORE_PASSWORD_RESET_OTP
         redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
         redis.call('DEL', KEYS[2])
         return 1`,
        { keys: [otpKey, `${otpKey}:lock`], arguments: [otp, '600'] }
      );
      if (Number(stored) !== 1 || (redisClient.isReady === false && redisClient.isOpen === false)) {
        throw new Error('Redis no confirmó el almacenamiento del OTP');
      }
    } catch (redisErr) {
      console.error('❌ No se pudo guardar OTP de recuperación:', redisErr.message);
      // No distinguir públicamente una cuenta válida cuando Redis está caído.
      return res.json(respuestaNeutra());
    }

    console.log(`🔑 [PASSWORD RESET] Solicitud OTP procesada exitosamente para ${maskEmail(cleanEmail)}`);

    // Enviar correo transaccional con el código OTP
    try {
      await emailService.sendOtpEmail({
        to: cleanEmail,
        otp,
        userName: userRes.rows[0].nombre,
      });
    } catch (emailErr) {
      console.error('❌ Error al enviar correo OTP:', emailErr.message);
      try { await redisClient.del(`beauty:otp:${cleanEmail}`); } catch (_) {}
      // La misma respuesta evita que la disponibilidad del proveedor revele si
      // la dirección existe. El usuario puede volver a solicitar el correo.
      return res.json(respuestaNeutra());
    }

    const response = respuestaNeutra();
    // La exposición de OTP en desarrollo/pruebas debe ser opt-in explícito.
    if (process.env.EXPOSE_DEV_OTP === 'true'
      && (process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test')) {
      response.otp = otp;
    }
    return res.json(response);
  } catch (error) {
    console.error('❌ ERROR FORGOT PASSWORD:', error.message);
    return res.json(respuestaNeutra());
  }
};

// ==========================================
// 🔄 RESTABLECER CONTRASEÑA CON OTP (RESET PASSWORD)
// ==========================================
exports.resetPassword = async (req, res) => {
  try {
    const data = validateBody(resetPasswordSchema, req.body, res);
    if (!data) return;

    const { email, otp, new_password } = data;

    const cleanEmail = email.trim().toLowerCase();

    // Verificar y consumir el OTP en una sola operación Redis. GET seguido de
    // DEL permite que dos solicitudes concurrentes usen el mismo código.
    if (!redisClient.isReady) {
      return res.status(503).json({ error: 'El servicio de recuperación no está disponible temporalmente. Inténtalo más tarde.' });
    }
    const otpKey = `beauty:otp:${cleanEmail}`;
    let consumed;
    try {
      consumed = await redisClient.eval(
        `-- CONSUME_PASSWORD_RESET_OTP
         local stored = redis.call('GET', KEYS[1])
         if stored and stored == ARGV[1] then
           return redis.call('DEL', KEYS[1])
         end
         return 0`,
        { keys: [otpKey], arguments: [otp.toString().trim()] }
      );
    } catch (redisErr) {
      console.error('❌ Error verificando OTP en Redis:', redisErr.message);
      return res.status(503).json({ error: 'El servicio de recuperación no está disponible temporalmente. Inténtalo más tarde.' });
    }

    if (Number(consumed) !== 1) {
      return res.status(400).json({ error: 'Código OTP inválido o expirado. Por favor solicita uno nuevo.' });
    }

    // Hash de la nueva contraseña y actualización en BD
    const hashedPassword = await bcrypt.hash(new_password, 10);
    const updateResult = await tenantRouting.runAsSystem({ pool }, (client) =>
      client.query(
        `UPDATE usuarios SET password_hash = $1 WHERE LOWER(email) = $2 AND auth_provider = 'LOCAL' RETURNING id`,
        [hashedPassword, cleanEmail]
      )
    );
    if (!updateResult?.rows?.length) {
      return res.status(400).json({ error: 'No se pudo restablecer la contraseña para esta cuenta.' });
    }

    console.log(`✅ [PASSWORD RESET] Contraseña restablecida con éxito para ${maskEmail(cleanEmail)}`);

    res.json({
      success: true,
      message: 'Contraseña actualizada exitosamente. Ya puedes iniciar sesión con tu nueva clave.'
    });

  } catch (err) {
    console.error('❌ ERROR RESET PASSWORD:', err.message);
    res.status(500).json({ error: 'Error al restablecer la contraseña' });
  }
};

// ==========================================
// 🔀 SELECCIONAR ROL DE USUARIO (Post-OAuth sin rol definido)
// ==========================================
exports.selectRole = async (req, res) => {
  try {
    const userId = req.user.id;
    const data = validateBody(selectRoleSchema, req.body, res);
    if (!data) return;

    const { role } = data;

    const cleanRole = role.toUpperCase();
    const onboarding = cleanRole === 'CLIENTE';

    await pool.query(
      `UPDATE usuarios SET rol = $1, onboarding_completo = $2 WHERE id = $3`,
      [cleanRole, onboarding, userId]
    );

    console.log(`🔀 [ROLE SELECTION] Usuario ID ${userId} seleccionó el rol: ${cleanRole}`);

    res.json({
      success: true,
      message: `Rol ${cleanRole} asignado exitosamente.`,
      user: {
        id: userId.toString(),
        role: toApiRole(cleanRole),
        onboarding_completo: onboarding
      }
    });
  } catch (error) {
    console.error('❌ ERROR SELECT ROLE:', error.message);
    res.status(500).json({ error: 'Error al seleccionar el rol' });
  }
};

// ==========================================
// 🔄 CAMBIO DE CONTEXTO SAAS (SWITCH CONTEXT)
// ==========================================
exports.switchPersonalContext = async (req, res) => {
  try {
    const userId = req.user.id;
    const roleToAudience = {
      'CLIENTE': 'client',
      'PRESTADOR': 'provider',
      'SALON': 'provider',
      'ADMIN': 'admin'
    };
    const audience = roleToAudience[req.user.rol] || 'client';
    // Token sin businessProfileId: contexto personal / independiente (D5.3).
    const token = jwt.sign(
      {
        id: req.user.id,
        email: req.user.email,
        role: req.user.role,
        rol: req.user.rol || req.user.role,
        audience
      },
      getJwtSecret(),
      { expiresIn: '7d', audience }
    );
    console.log(`🔄 [CONTEXT SWITCH] Usuario ID ${userId} volvió al contexto personal`);
    res.json({ success: true, token, active_context: null, personal: true });
  } catch (err) {
    console.error('❌ Error en switchPersonalContext:', err.message);
    res.status(500).json({ error: 'Error al volver al contexto personal' });
  }
};

exports.switchContext = async (req, res) => {
  try {
    const data = validateBody(switchContextSchema, req.body, res);
    if (!data) return;

    const { business_profile_id } = data;

    const userId = req.user.id;

    // Determinar audience basada en rol para JWT claim (Fase 4)
    const roleToAudience = {
      'CLIENTE': 'client',
      'PRESTADOR': 'provider',
      'SALON': 'provider',
      'ADMIN': 'admin'
    };

    const membership = await Membership.findOne({
      where: {
        user_id: userId,
        business_profile_id: String(business_profile_id),
        status: 'ACTIVE'
      },
      include: [{
        model: BusinessProfile,
        as: 'businessProfile',
        attributes: ['id', 'name', 'city']
      }]
    });

    if (!membership) {
      return res.status(403).json({
        error: 'MEMBERSHIP_NOT_FOUND_OR_INACTIVE',
        message: 'No posees una membresía activa en este establecimiento.'
      });
    }

    const token = jwt.sign(
              {
                id: req.user.id,
                email: req.user.email,
                role: req.user.role,
                rol: req.user.rol || req.user.role,
                businessProfileId: membership.business_profile_id,
                audience: roleToAudience[req.user.rol] || 'client'
              },
              getJwtSecret(),
              { expiresIn: '7d', audience: roleToAudience[req.user.rol] || 'client' }
            );

    console.log(`🔄 [CONTEXT SWITCH] Usuario ID ${userId} cambió a BusinessProfile ${business_profile_id} con rol ${membership.role}`);

    res.json({
      success: true,
      token,
      active_context: {
        business_profile_id: membership.business_profile_id,
        name: membership.businessProfile ? membership.businessProfile.name : 'Establecimiento',
        role: membership.role,
        status: membership.status
      }
    });
  } catch (err) {
    console.error('❌ Error en switchContext:', err.message);
    res.status(500).json({ error: 'Error al cambiar de contexto' });
  }
};





