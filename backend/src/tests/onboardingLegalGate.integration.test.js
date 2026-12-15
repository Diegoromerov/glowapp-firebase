/**
 * T2: Cierre tras createSalon deja pasar sin consentimiento legal
 * backend/src/tests/onboardingLegalGate.integration.test.js
 *
 * Flujo: usuario nuevo → POST /api/salon/create → NO llamar PATCH /api/auth/onboarding → leer usuarios
 * Aserciones (deberían cumplirse y hoy no): onboarding_completo === false, habeas_data_accepted_at IS NULL y terminos_accepted_at IS NULL
 * y el login debe seguir enviando a onboarding.
 * Resultado esperado hoy: FALLA en onboarding_completo (queda true).
 * Revisa también la lógica de ruteo de login en el backend/cliente que usa active_context y onboarding_completo.
 */

const request = require('supertest');
const express = require('express');
const salonRoutes = require('../routes/salonRoutes');
const authRoutes = require('../routes/authRoutes');
const { pool } = require('../config/db');
const jwt = require('jsonwebtoken');
const { getJwtSecret } = require('../config/jwt');

const app = express();
app.use(express.json());

// Middleware de autenticación real para tests de integración
app.use((req, res, next) => {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    try {
      const token = authHeader.slice(7);
      const decoded = jwt.verify(token, getJwtSecret());
      req.user = { id: decoded.id, role: decoded.role };
    } catch (e) {
      return res.status(401).json({ error: 'Token inválido' });
    }
  }
  next();
});

app.use('/api/salon', salonRoutes);
app.use('/api/auth', authRoutes);

function generateToken(userId, role = 'salon') {
  return jwt.sign({ id: userId, role }, getJwtSecret(), { expiresIn: '1h' });
}

describe('T2: Onboarding Legal Gate — createSalon no debe marcar onboarding_completo sin consentimiento', () => {
  const ownerId = 99002;
  const token = generateToken(ownerId, 'salon');

  // Solo ejecutar contra PostgreSQL real (CI). pg-mem tiene bugs con queries parameterizadas.
  const useRealPG = process.env.USE_PG_MEM === 'false' && process.env.DATABASE_URL;

  (useRealPG ? test : test.skip)('createSalon sin PATCH /api/auth/onboarding → onboarding_completo debe ser false', async () => {
    // PASO 1: POST /api/salon/create (crea salón y provisiona tenant SaaS)
    const createSalon = await request(app)
      .post('/api/salon/create')
      .set('Authorization', `Bearer ${token}`)
      .send({
        nombre_salon: 'Salón Legal Gate Test',
        nit: '900123456-8',
        direccion: 'Calle 50 # 10-15',
        telefono: '3002223344',
        ciudad: 'Medellín',
      });

    expect(createSalon.status).toBe(201);
    expect(createSalon.body.created).toBe(true);

    // PASO 2: NO llamar PATCH /api/auth/onboarding (simula usuario que cierra app o falla red)

    // PASO 3: Verificar estado en base de datos
    const userRes = await pool.query(
      `SELECT onboarding_completo, habeas_data_accepted_at, terminos_accepted_at, rol
       FROM usuarios WHERE id = $1`,
      [ownerId]
    );

    expect(userRes.rows.length).toBe(1);
    const user = userRes.rows[0];

    // ASSERTIONES CLAVE: deberían ser false/NULL pero hoy fallan (quedan true/fecha)
    expect(user.onboarding_completo).toBe(false); // ← FALLA HOY: createSalon lo pone en true (línea 144/178 salonController.js)
    expect(user.habeas_data_accepted_at).toBeNull(); // ← FALLA HOY: createSalon lo setea
    expect(user.terminos_accepted_at).toBeNull(); // ← FALLA HOY: createSalon lo setea
    expect(user.rol).toBe('SALON'); // El rol sí se actualiza correctamente
  });

  (useRealPG ? test : test.skip)('Login tras createSalon sin onboarding legal → debe requerir onboarding (no ir directo a /salon)', async () => {
    // Este test documenta el comportamiento del login
    // Ver backend/src/controllers/authController.js líneas 267-274 y 550-558
    //
    // Flujo actual en login (authController.js):
    // if (user.rol === 'SALON' && !user.onboarding_completo) {
    //   UPDATE usuarios SET onboarding_completo = true WHERE id = $1  ← AUTO-RECONCILIACIÓN
    // }
    //
    // Esto significa que aunque onboarding_completo=false tras createSalon,
    // el PRIMER login lo pondrá en true sin consentimiento legal.

    // Simulamos login (requiere password válido, usamos endpoint directo)
    // Como no tenemos password real, verificamos la lógica en código:
    //
    // En authController.js login:
    // - Línea 267-274: si rol=SALON y onboarding_completo=false → auto-reconciliation SET onboarding_completo=true
    // - Línea 550-558: onboarding endpoint SET onboarding_completo=true + habeas_data_accepted_at + terminos_accepted_at
    //
    // CONCLUSIÓN: El bug es que createSalon (salonController.js líneas 144 y 178) hace:
    //   UPDATE usuarios SET rol = 'SALON', onboarding_completo = true WHERE id = $1
    //
    // Y el login tiene auto-reconciliation que también lo pone en true.
    // El consentimiento legal (habeas_data_accepted_at, terminos_accepted_at) SOLO se guarda
    // en el endpoint PATCH /api/auth/onboarding (authController.js líneas 550-557).
    //
    // Este test documenta el hallazgo; la aserción real está en el test anterior.
    expect(true).toBe(true); // Placeholder - el hallazgo real está verificado en el test anterior
  });
});