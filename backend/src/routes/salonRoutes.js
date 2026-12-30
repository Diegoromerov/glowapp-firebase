const { wrapRouterAsync } = require('../utils/expressAsync');
const express = require('express');
const router = express.Router();
const {
  createSalon,
  inviteMember,
  acceptInvitation,
  getSalonMembers,
  getMySalon,
  getMySalons,
  getMyNotifications,
  getInvitationPreview,
  updateMemberRole,
  removeMember,
} = require('../controllers/salonController');
const { getSalonProfile, updateSalonProfile } = require('../controllers/salonProfileController');
const salonBookingController = require('../controllers/salonBookingController');
const salonWorkersController = require('../controllers/salonWorkersController');
const salonScheduleController = require('../controllers/salonScheduleController');
const salonAdvanceRequestsController = require('../controllers/salonAdvanceRequestsController');
const auraSalonController = require('../controllers/auraSalonController');
const insightOrchestrator = require('../services/insightOrchestrator');
const { authMiddleware } = require('../middleware/auth');
const { requireSalonEntitlement } = require('../middleware/salonEntitlement');
const {
  listarInventario: getInventarioSalon,
  crearItem: postInventarioItem,
  registrarMovimiento: postInventarioMovimiento,
  historialItem: getInventarioHistorial,
  listarRecursos: getRecursos,
  crearRecurso: postRecurso,
  crearAlquiler: postAlquiler,
  listarAlquileres: getAlquileres,
  finalizarAlquiler: patchFinalizarAlquiler,
  listarInsumosServicio: getInsumosServicio,
  guardarInsumosServicio: putInsumosServicio,
} = require('../controllers/salonOpsController');
const {
  resumen: getCajaResumen,
  movimientos: getCajaMovimientos,
  registrar: postCajaMovimiento,
  constancia: getCajaConstancia,
} = require('../controllers/cajaController');
const {
  requireOwnerRole,
  requireSalonAdmin,
  requireSalonRole,
  protectOwnerMember,
  SUB_ROLES,
} = require('../middleware/ownerGuard');

router.get('/my-salon', authMiddleware, getMySalon);
// Fase 5 · D5: lista de salones de la persona para la esfera "Salón".
router.get('/my-salons', authMiddleware, getMySalons);
router.get('/my-notifications', authMiddleware, getMyNotifications);
// Fase 5: vista previa pública de una invitación (sin sesión) con el token.
router.get('/invitation/:token', getInvitationPreview);
router.post('/create', authMiddleware, createSalon);
router.get('/:salonId/profile', authMiddleware, requireSalonAdmin, getSalonProfile);
router.patch('/:salonId/profile', authMiddleware, requireSalonAdmin, updateSalonProfile);

// requireSalonAdmin resuelve y valida salon_id del body antes del controlador
// y deja req.salonId / req.salonMembership disponibles (defensa en profundidad:
// salonController.inviteMember conserva su propio chequeo interno).
router.post('/invite', authMiddleware, requireSalonAdmin, requireSalonEntitlement('TEAM_MANAGEMENT'), inviteMember);

router.post('/accept-invitation', authMiddleware, acceptInvitation);

// Cualquier miembro ACTIVO del salón puede listar el equipo; el salon_id de la
// URL se valida contra salon_miembros y no se toma como verdad del cliente.
router.get(
  '/:salonId/members',
  authMiddleware,
  requireSalonRole(
    SUB_ROLES.DUENO,
    SUB_ROLES.ADMINISTRADOR,
    SUB_ROLES.PRESTADOR_INDEPENDIENTE,
    SUB_ROLES.EMPLEADO,
    SUB_ROLES.RECEPCIONISTA
  ),
  getSalonMembers
);

// Endpoints exclusivos del Propietario (OWNER) para gestión de colaboradores
router.patch(
  '/:salonId/members/:memberId/role',
  authMiddleware,
  requireOwnerRole,
  protectOwnerMember,
  requireSalonEntitlement('TEAM_MANAGEMENT'),
  updateMemberRole
);

router.delete(
  '/:salonId/members/:memberId',
  authMiddleware,
  requireOwnerRole,
  protectOwnerMember,
  removeMember
);

wrapRouterAsync(router);
module.exports = router;

// ── Caja (E-05, D-GL-027) ────────────────────────────────────────────────────
// Leer la caja: cualquier miembro activo. El controlador recorta a «lo mío»
// cuando el rol no es de administración, así que un colaborador no puede ver la
// caja del salón ni pidiéndola por URL.
const ROLES_CAJA_LECTURA = [
  SUB_ROLES.DUENO,
  SUB_ROLES.ADMINISTRADOR,
  SUB_ROLES.RECEPCIONISTA,
  SUB_ROLES.PRESTADOR_INDEPENDIENTE,
  SUB_ROLES.EMPLEADO,
];

// Registrar dinero: administración y recepción. No el colaborador.
const ROLES_CAJA_REGISTRO = [
  SUB_ROLES.DUENO,
  SUB_ROLES.ADMINISTRADOR,
  SUB_ROLES.RECEPCIONISTA,
];

// D7: cobrar/completar citas en el salón también lo hace la trabajadora, pero
// el controlador le limita la acción a sus propias citas (BOOKING_NOT_OWN).
const ROLES_CAJA_REGISTRO_Y_TRABAJADORA = [
  ...ROLES_CAJA_REGISTRO,
  SUB_ROLES.EMPLEADO,
  SUB_ROLES.PRESTADOR_INDEPENDIENTE,
];

router.get(
  '/:salonId/caja/resumen',
  authMiddleware,
  requireSalonRole(...ROLES_CAJA_LECTURA),
  requireSalonEntitlement(['POS_INTEGRATION', 'POS_RECEIPTS_ONLY']),
  getCajaResumen
);

router.get(
  '/:salonId/caja/movimientos',
  authMiddleware,
  requireSalonRole(...ROLES_CAJA_LECTURA),
  requireSalonEntitlement(['POS_INTEGRATION', 'POS_RECEIPTS_ONLY']),
  getCajaMovimientos
);

router.post(
  '/:salonId/caja/movimientos',
  authMiddleware,
  requireSalonRole(...ROLES_CAJA_REGISTRO),
  requireSalonEntitlement(['POS_INTEGRATION', 'POS_RECEIPTS_ONLY']),
  postCajaMovimiento
);

router.get(
  '/:salonId/caja/movimientos/:movimientoId/constancia',
  authMiddleware,
  requireSalonRole(...ROLES_CAJA_LECTURA),
  requireSalonEntitlement(['POS_INTEGRATION', 'POS_RECEIPTS_ONLY']),
  getCajaConstancia
);

// ── Reserva de salón (flujo cliente) — pago en punto físico y configuración ──
// Marcar una cita AT_SALON como pagada: pasa a payment_status='paid' y registra
// el ingreso en caja_movimientos (la Caja lo reconoce como pago).
router.patch(
  '/:salonId/bookings/:bookingId/pay-at-salon',
  authMiddleware,
  requireSalonRole(...ROLES_CAJA_REGISTRO_Y_TRABAJADORA),
  salonBookingController.payBookingAtSalon
);

// Cliente que llega al punto físico sin reserva: crea la cita (una por servicio)
// y, por defecto, la cobra en Caja en el mismo paso (walk-in booking).
router.post(
  '/:salonId/walk-in-bookings',
  authMiddleware,
  requireSalonRole(...ROLES_CAJA_REGISTRO_Y_TRABAJADORA),
  salonBookingController.createWalkInBooking
);

// D8 · D11: acciones de la trabajadora (y admin/recepción) sobre las citas.
router.patch(
  '/:salonId/bookings/:bookingId/cancel-mine',
  authMiddleware,
  requireSalonRole(...ROLES_CAJA_LECTURA),
  salonBookingController.cancelMySalonBooking
);

router.patch(
  '/:salonId/bookings/:bookingId/no-show',
  authMiddleware,
  requireSalonRole(...ROLES_CAJA_LECTURA),
  salonBookingController.markSalonBookingNoShow
);

// D11.3 · D12: devolución en caja (100%) de una cita cobrada en el salón.
router.post(
  '/:salonId/bookings/:bookingId/refund',
  authMiddleware,
  requireSalonRole(...ROLES_CAJA_REGISTRO),
  salonBookingController.refundSalonBooking
);

// Servicios que presta cada profesional del salón (configuración del salón).
router.get(
  '/:salonId/service-professionals',
  authMiddleware,
  requireSalonRole(...ROLES_CAJA_LECTURA),
  salonBookingController.getServiceProfessionals
);
router.put(
  '/:salonId/service-professionals',
  authMiddleware,
  requireSalonRole(SUB_ROLES.DUENO, SUB_ROLES.ADMINISTRADOR),
  salonBookingController.putProfessionalServices
);

// ── Inventario y alquileres (E-06, D-GL-027) ─────────────────────────────────
// Leer: cualquier miembro activo (el controlador recorta los alquileres a «lo
// mío» cuando el rol no administra). Escribir: lo valida el controlador.
router.get(
  '/:salonId/inventario',
  authMiddleware,
  requireSalonRole(...ROLES_CAJA_LECTURA),
  requireSalonEntitlement('INVENTORY'),
  getInventarioSalon
);

router.post(
  '/:salonId/inventario',
  authMiddleware,
  requireSalonRole(...ROLES_CAJA_LECTURA),
  requireSalonEntitlement('INVENTORY'),
  postInventarioItem
);

router.post(
  '/:salonId/inventario/:itemId/movimientos',
  authMiddleware,
  requireSalonRole(...ROLES_CAJA_LECTURA),
  requireSalonEntitlement('INVENTORY'),
  postInventarioMovimiento
);

router.get(
  '/:salonId/inventario/:itemId/movimientos',
  authMiddleware,
  requireSalonRole(...ROLES_CAJA_LECTURA),
  requireSalonEntitlement('INVENTORY'),
  getInventarioHistorial
);

router.get(
  '/:salonId/recursos',
  authMiddleware,
  requireSalonRole(...ROLES_CAJA_LECTURA),
  requireSalonEntitlement('RESOURCES'),
  getRecursos
);

router.post(
  '/:salonId/recursos',
  authMiddleware,
  requireSalonRole(...ROLES_CAJA_LECTURA),
  requireSalonEntitlement('RESOURCES'),
  postRecurso
);

router.get(
  '/:salonId/alquileres',
  authMiddleware,
  requireSalonRole(...ROLES_CAJA_LECTURA),
  requireSalonEntitlement('RESOURCES'),
  getAlquileres
);

router.post(
  '/:salonId/alquileres',
  authMiddleware,
  requireSalonRole(...ROLES_CAJA_LECTURA),
  requireSalonEntitlement('RESOURCES'),
  postAlquiler
);

router.patch(
  '/:salonId/alquileres/:alquilerId/finalizar',
  authMiddleware,
  requireSalonRole(...ROLES_CAJA_REGISTRO),
  requireSalonEntitlement('RESOURCES'),
  patchFinalizarAlquiler
);

// Receta de insumos del servicio. El consumo automático ocurre en la misma
// transacción que confirma la finalización vía OTP.
router.get(
  '/:salonId/services/:serviceId/inventory',
  authMiddleware,
  requireSalonRole(...ROLES_CAJA_LECTURA),
  requireSalonEntitlement('RECIPES'),
  getInsumosServicio
);
router.put(
  '/:salonId/services/:serviceId/inventory',
  authMiddleware,
  requireSalonRole(...ROLES_CAJA_REGISTRO),
  requireSalonEntitlement('RECIPES'),
  putInsumosServicio
);

// ── Trabajadores: comisión, adelantos y liquidación ─────────────────────────
// Configuración y liquidación: solo dueño/administrador.
// Vista del trabajador (me/*): cualquier miembro; el controlador filtra por
// req.user.id (solo su agenda y sus propias ganancias).
const ROLES_TRABAJADOR_VISTA = [
  SUB_ROLES.DUENO,
  SUB_ROLES.ADMINISTRADOR,
  SUB_ROLES.PRESTADOR_INDEPENDIENTE,
  SUB_ROLES.EMPLEADO,
  SUB_ROLES.RECEPCIONISTA,
];

router.get(
  '/:salonId/workers/config',
  authMiddleware,
  requireSalonRole(SUB_ROLES.DUENO, SUB_ROLES.ADMINISTRADOR),
  salonWorkersController.getConfig
);
router.put(
  '/:salonId/workers/payout-period',
  authMiddleware,
  requireSalonRole(SUB_ROLES.DUENO, SUB_ROLES.ADMINISTRADOR),
  salonWorkersController.updatePayoutPeriod
);
router.put(
  '/:salonId/workers/:workerId/config',
  authMiddleware,
  requireSalonRole(SUB_ROLES.DUENO, SUB_ROLES.ADMINISTRADOR),
  salonWorkersController.updateWorkerConfig
);
router.get(
  '/:salonId/workers/liquidaciones',
  authMiddleware,
  requireSalonRole(SUB_ROLES.DUENO, SUB_ROLES.ADMINISTRADOR),
  salonWorkersController.getLiquidaciones
);
router.post(
  '/:salonId/workers/:workerId/payouts',
  authMiddleware,
  requireSalonRole(SUB_ROLES.DUENO, SUB_ROLES.ADMINISTRADOR),
  salonWorkersController.createPayout
);
router.get(
  '/:salonId/workers/:workerId/advances',
  authMiddleware,
  requireSalonRole(SUB_ROLES.DUENO, SUB_ROLES.ADMINISTRADOR),
  salonWorkersController.listAdvances
);
router.post(
  '/:salonId/workers/:workerId/advances',
  authMiddleware,
  requireSalonRole(SUB_ROLES.DUENO, SUB_ROLES.ADMINISTRADOR),
  salonWorkersController.createAdvance
);
router.patch(
  '/:salonId/workers/advances/:advanceId/anular',
  authMiddleware,
  requireSalonRole(SUB_ROLES.DUENO, SUB_ROLES.ADMINISTRADOR),
  salonWorkersController.annulAdvance
);

// ── Aura en el salón (F1): consultas de lectura + preguntas frecuentes ───────
// Interruptor de emergencia (FEATURE_FLAGS {"aura_salon": false}) y tope por
// usuario: una consulta puede costar embedding (RAG) y no debe poder martillarse.
const { requireFlag } = require('./configRoutes');
const { rateLimitByUser } = require('../middleware/rateLimiter');
const limiterAuraAsk = rateLimitByUser({
  windowMs: 60 * 1000,
  max: 30,
  message: 'Demasiadas consultas a Aura. Espera un momento e intenta de nuevo.',
});
const limiterAuraConfirm = rateLimitByUser({
  windowMs: 60 * 1000,
  max: 20,
  message: 'Demasiadas confirmaciones a Aura. Espera un momento e intenta de nuevo.',
});

router.post(
  '/:salonId/aura/ask',
  requireFlag('aura_salon'),
  authMiddleware,
  limiterAuraAsk,
  requireSalonRole(...ROLES_TRABAJADOR_VISTA),
  auraSalonController.askAura
);
// F3: confirmar / rechazar una propuesta de escritura de Aura (mismo usuario).
router.post(
  '/:salonId/aura/confirm',
  requireFlag('aura_salon'),
  authMiddleware,
  limiterAuraConfirm,
  requireSalonRole(...ROLES_TRABAJADOR_VISTA),
  auraSalonController.confirmAura
);
router.get(
  '/:salonId/aura/faq',
  requireFlag('aura_salon'),
  authMiddleware,
  requireSalonRole(...ROLES_TRABAJADOR_VISTA),
  auraSalonController.getFaq
);
router.put(
  '/:salonId/aura/faq',
  requireFlag('aura_salon'),
  authMiddleware,
  requireSalonRole(SUB_ROLES.DUENO, SUB_ROLES.ADMINISTRADOR),
  auraSalonController.putFaq
);

const TIPOS_OPERATIVOS_BI = new Set(['occupancy', 'inventory', 'gap', 'staff', 'cross_sell']);
function esManagerBI(req) {
  return String(req.salonMembership?.sub_rol || '').toUpperCase() === (SUB_ROLES.MANAGER || 'MANAGER');
}

// ============================================================
// Business Intelligence — Insights & Reportes
// ============================================================
// Generar insights bajo demanda
router.post(
  '/:salonId/insights/generate',
  requireFlag('aura_business'),
  authMiddleware,
  requireSalonRole(SUB_ROLES.DUENO, SUB_ROLES.ADMINISTRADOR, SUB_ROLES.MANAGER),
  async (req, res) => {
    try {
      const salonId = Number(req.params.salonId);
      const tenantId = req.user.tenant_id || 'default';
      const { periodo = 'semana' } = req.body;
      let insights = await insightOrchestrator.generateInsights(salonId, tenantId, periodo);
      if (esManagerBI(req)) {
        insights = insights.filter(i => TIPOS_OPERATIVOS_BI.has(i.tipo));
      }
      res.json({ success: true, insights, count: insights.length });
    } catch (e) {
      console.error('❌ generateInsights:', e.message);
      res.status(500).json({ success: false, error: 'No se pudieron generar insights' });
    }
  }
);

// Listar insights activos
router.get(
  '/:salonId/insights',
  requireFlag('aura_business'),
  authMiddleware,
  requireSalonRole(SUB_ROLES.DUENO, SUB_ROLES.ADMINISTRADOR, SUB_ROLES.MANAGER),
  async (req, res) => {
    try {
      const salonId = Number(req.params.salonId);
      const tenantId = req.user.tenant_id || 'default';
      const { limite = 20, severidad, estado = 'nuevo' } = req.query;
      let insights = await insightOrchestrator.getActiveInsights(salonId, tenantId, { limite: Number(limite), severidad, estado });
      if (esManagerBI(req)) {
        insights = insights.filter(i => TIPOS_OPERATIVOS_BI.has(i.tipo));
      }
      res.json({ success: true, insights });
    } catch (e) {
      console.error('❌ getActiveInsights:', e.message);
      res.status(500).json({ success: false, error: 'No se pudieron leer insights' });
    }
  }
);

// Detalle de insight
router.get(
  '/:salonId/insights/:id',
  requireFlag('aura_business'),
  authMiddleware,
  requireSalonRole(SUB_ROLES.DUENO, SUB_ROLES.ADMINISTRADOR, SUB_ROLES.MANAGER),
  async (req, res) => {
    try {
      const insightId = Number(req.params.id);
      const tenantId = req.user.tenant_id || 'default';
      const insight = await insightOrchestrator.getInsightDetail(insightId, tenantId);
      if (!insight) return res.status(404).json({ success: false, error: 'Insight no encontrado' });
      if (esManagerBI(req) && !TIPOS_OPERATIVOS_BI.has(insight.tipo)) {
        return res.status(403).json({ success: false, error: 'No tienes acceso a insights financieros' });
      }
      res.json({ success: true, insight });
    } catch (e) {
      console.error('❌ getInsightDetail:', e.message);
      res.status(500).json({ success: false, error: 'No se pudo leer el insight' });
    }
  }
);

// Narrar insight con LLM (cache + fallback determinista)
router.post(
  '/:salonId/insights/:id/narrar',
  requireFlag('aura_business'),
  authMiddleware,
  requireSalonRole(SUB_ROLES.DUENO, SUB_ROLES.ADMINISTRADOR, SUB_ROLES.MANAGER),
  async (req, res) => {
    try {
      const insightId = Number(req.params.id);
      const tenantId = req.user.tenant_id || 'default';
      const insight = await insightOrchestrator.getInsightDetail(insightId, tenantId);
      if (!insight) return res.status(404).json({ success: false, error: 'Insight no encontrado' });
      if (esManagerBI(req) && !TIPOS_OPERATIVOS_BI.has(insight.tipo)) {
        return res.status(403).json({ success: false, error: 'No tienes acceso a insights financieros' });
      }

      const { narrarInsights } = require('../services/auraInsightNarrator');
      const result = await narrarInsights([insight]);
      res.json({
        success: true,
        resumen_ejecutivo: result.resumen_ejecutivo,
        generado_con_ia: result.generado_con_ia,
        narrativa: result.narrativas[0] || null,
      });
    } catch (e) {
      console.error('❌ narrarInsight:', e.message);
      res.status(500).json({ success: false, error: 'No se pudo narrar el insight' });
    }
  }
);

// Ejecutar/descartar/programar acción sobre insight
router.post(
  '/:salonId/insights/:id/act',
  requireFlag('aura_business'),
  authMiddleware,
  requireSalonRole(SUB_ROLES.DUENO, SUB_ROLES.ADMINISTRADOR, SUB_ROLES.MANAGER),
  async (req, res) => {
    try {
      const insightId = Number(req.params.id);
      const userId = req.user.id;
      const tenantId = req.user.tenant_id || 'default';
      if (esManagerBI(req)) {
        const insight = await insightOrchestrator.getInsightDetail(insightId, tenantId);
        if (!insight) return res.status(404).json({ success: false, error: 'Insight no encontrado' });
        if (!TIPOS_OPERATIVOS_BI.has(insight.tipo)) {
          return res.status(403).json({ success: false, error: 'No tienes acceso a insights financieros' });
        }
      }
      const { accion, parametrosExtra = {} } = req.body;
      if (!['confirmar', 'descartar', 'programar'].includes(accion)) {
        return res.status(400).json({ success: false, error: 'Acción inválida' });
      }
      const result = await insightOrchestrator.actOnInsight(insightId, userId, accion, parametrosExtra);
      res.json({ success: true, ...result });
    } catch (e) {
      console.error('❌ actOnInsight:', e.message);
      res.status(500).json({ success: false, error: e.message || 'No se pudo ejecutar la acción' });
    }
  }
);

// KPIs dashboard BI — revenue breakdown (tarjetas KPI del Resumen Ejecutivo)
router.post(
  '/:salonId/analytics/revenue-breakdown',
  requireFlag('aura_business'),
  authMiddleware,
  requireSalonRole(SUB_ROLES.DUENO, SUB_ROLES.ADMINISTRADOR, SUB_ROLES.MANAGER),
  async (req, res) => {
    try {
      const salonId = Number(req.params.salonId);
      const { periodo = 'hoy' } = req.body || {};
      const salonAnalyticsService = require('../services/salonAnalyticsService');
      const { runAsSystem } = require('../config/tenantRouting');
      const { pool, systemPool } = require('../config/db');

      const data = await runAsSystem({ pool, systemPool }, async (client) => {
        const ctxRes = await client.query(
          `SELECT s.id, s.business_profile_id, bp.tenant_id
             FROM salones s
             LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
            WHERE s.id = $1`,
          [salonId]
        );
        const ctx = ctxRes.rows[0];
        if (!ctx) throw new Error('Salón no encontrado');
        const rango = salonAnalyticsService.rangoDe(periodo);
        return salonAnalyticsService.getRevenueBreakdown(client, salonId, ctx.tenant_id || 'default', rango);
      });

      res.json({ success: true, ...data });
    } catch (e) {
      console.error('❌ revenue-breakdown:', e.message);
      res.status(500).json({ success: false, error: 'No se pudo calcular el resumen' });
    }
  }
);

// KPIs dashboard BI con comparación real
router.get(
  '/:salonId/analytics/dashboard-kpis',
  requireFlag('aura_business'),
  authMiddleware,
  requireSalonRole(SUB_ROLES.DUENO, SUB_ROLES.ADMINISTRADOR, SUB_ROLES.MANAGER),
  async (req, res) => {
    try {
      const salonId = Number(req.params.salonId);
      const { periodo = 'hoy' } = req.query || {};
      const salonAnalyticsService = require('../services/salonAnalyticsService');
      const { runAsSystem } = require('../config/tenantRouting');
      const { pool, systemPool } = require('../config/db');

      const data = await runAsSystem({ pool, systemPool }, async (client) => {
        const ctxRes = await client.query(
          `SELECT s.id, s.business_profile_id, bp.tenant_id
             FROM salones s
             LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
            WHERE s.id = $1`,
          [salonId]
        );
        const ctx = ctxRes.rows[0];
        if (!ctx) throw new Error('Salón no encontrado');
        const rango = salonAnalyticsService.rangoDe(periodo);
        return salonAnalyticsService.getDashboardKpis(client, salonId, ctx.tenant_id || 'default', rango);
      });

      res.json({ success: true, ...data });
    } catch (e) {
      console.error('❌ dashboard-kpis:', e.message);
      res.status(500).json({ success: false, error: 'No se pudieron calcular los KPIs' });
    }
  }
);

// Benchmarks internos anónimos del mercado
router.get(
  '/:salonId/analytics/market-benchmarks',
  requireFlag('aura_business'),
  authMiddleware,
  requireSalonRole(SUB_ROLES.DUENO, SUB_ROLES.ADMINISTRADOR, SUB_ROLES.MANAGER),
  async (req, res) => {
    try {
      const salonId = Number(req.params.salonId);
      const { periodo = 'mes' } = req.query || {};
      const salonAnalyticsService = require('../services/salonAnalyticsService');
      const { runAsSystem } = require('../config/tenantRouting');
      const { pool, systemPool } = require('../config/db');

      const data = await runAsSystem({ pool, systemPool }, async (client) => {
        const ctxRes = await client.query(
          `SELECT s.id, s.business_profile_id, bp.tenant_id
             FROM salones s
             LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
            WHERE s.id = $1`,
          [salonId]
        );
        const ctx = ctxRes.rows[0];
        if (!ctx) throw new Error('Salón no encontrado');
        const rango = salonAnalyticsService.rangoDe(periodo);
        return salonAnalyticsService.getMarketBenchmarks(client, salonId, ctx.tenant_id || 'default', rango);
      });

      res.json({ success: true, ...data });
    } catch (e) {
      console.error('❌ market-benchmarks:', e.message);
      res.status(500).json({ success: false, error: 'No se pudieron calcular los benchmarks' });
    }
  }
);

// Generar reporte PDF
router.post(
  '/:salonId/reports/generate',
  requireFlag('aura_business'),
  authMiddleware,
  requireSalonRole(SUB_ROLES.DUENO, SUB_ROLES.ADMINISTRADOR),
  async (req, res) => {
    try {
      const salonId = Number(req.params.salonId);
      const tenantId = req.user.tenant_id || 'default';
      const userId = req.user.id;
      const { tipo = 'semanal', desde, hasta } = req.body;
      const report = await insightOrchestrator.generateReport(salonId, tenantId, tipo, desde, hasta, userId);
      res.json({ success: true, report });
    } catch (e) {
      console.error('❌ generateReport:', e.message);
      res.status(500).json({ success: false, error: 'No se pudo generar el reporte' });
    }
  }
);

// Listar reportes generados
router.get(
  '/:salonId/reports',
  requireFlag('aura_business'),
  authMiddleware,
  requireSalonRole(SUB_ROLES.DUENO, SUB_ROLES.ADMINISTRADOR, SUB_ROLES.MANAGER),
  async (req, res) => {
    try {
      const salonId = Number(req.params.salonId);
      const tenantId = req.user.tenant_id || 'default';
      let result = await insightOrchestrator.getReports(salonId, tenantId);
      if (esManagerBI(req)) {
        result = result.filter(r => r.tipo === 'semanal');
      }
      res.json({ success: true, reports: result });
    } catch (e) {
      console.error('❌ getReports:', e.message);
      res.status(500).json({ success: false, error: 'No se pudieron listar reportes' });
    }
  }
);

// Detalle de un reporte (polling del front hasta estado=generado)
router.get(
  '/:salonId/reports/:reportId',
  requireFlag('aura_business'),
  authMiddleware,
  requireSalonRole(SUB_ROLES.DUENO, SUB_ROLES.ADMINISTRADOR, SUB_ROLES.MANAGER),
  async (req, res) => {
    try {
      const salonId = Number(req.params.salonId);
      const reportId = Number(req.params.reportId);
      const report = await insightOrchestrator.getReportDetail(salonId, reportId);
      if (!report) return res.status(404).json({ success: false, error: 'Reporte no encontrado' });
      if (esManagerBI(req) && report.tipo !== 'semanal') {
        return res.status(403).json({ success: false, error: 'No tienes acceso a reportes financieros' });
      }
      res.json({ success: true, report });
    } catch (e) {
      console.error('❌ getReportDetail:', e.message);
      res.status(500).json({ success: false, error: 'No se pudo leer el reporte' });
    }
  }
);

// Descargar el PDF del reporte
router.get(
  '/:salonId/reports/:reportId/download',
  requireFlag('aura_business'),
  authMiddleware,
  requireSalonRole(SUB_ROLES.DUENO, SUB_ROLES.ADMINISTRADOR, SUB_ROLES.MANAGER),
  async (req, res) => {
    try {
      const salonId = Number(req.params.salonId);
      const reportId = Number(req.params.reportId);
      const report = await insightOrchestrator.getReportDetail(salonId, reportId);
      if (!report) return res.status(404).json({ success: false, error: 'Reporte no encontrado' });
      if (esManagerBI(req) && report.tipo !== 'semanal') {
        return res.status(403).json({ success: false, error: 'No tienes acceso a reportes financieros' });
      }
      const buffer = await insightOrchestrator.buildReportPdfBuffer(salonId, report);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="reporte_${report.tipo}_${report.id}.pdf"`);
      res.send(buffer);
    } catch (e) {
      console.error('❌ downloadReport:', e.message);
      res.status(500).json({ success: false, error: 'No se pudo generar el PDF' });
    }
  }
);

router.get(
  '/:salonId/me/agenda',
  authMiddleware,
  requireSalonRole(...ROLES_TRABAJADOR_VISTA),
  salonWorkersController.myAgenda
);
router.get(
  '/:salonId/me/earnings',
  authMiddleware,
  requireSalonRole(...ROLES_TRABAJADOR_VISTA),
  salonWorkersController.myEarnings
);

// Fase 2 · D9.2 · D10 — horario de la trabajadora en este salón (precargado
// con el horario_atencion del salón; solo puede acotarse).
router.get(
  '/:salonId/me/schedule',
  authMiddleware,
  requireSalonRole(...ROLES_TRABAJADOR_VISTA),
  salonScheduleController.getMySchedule
);
router.put(
  '/:salonId/me/schedule',
  authMiddleware,
  requireSalonRole(...ROLES_TRABAJADOR_VISTA),
  salonScheduleController.putMySchedule
);

// Fase 3 · D8.3 — Solicitudes de adelanto: la trabajadora pide, dueño/admin resuelve.
router.get(
  '/:salonId/me/advance-requests',
  authMiddleware,
  requireSalonRole(...ROLES_TRABAJADOR_VISTA),
  salonAdvanceRequestsController.listMyAdvanceRequests
);
router.post(
  '/:salonId/me/advance-requests',
  authMiddleware,
  requireSalonRole(...ROLES_TRABAJADOR_VISTA),
  salonAdvanceRequestsController.createMyAdvanceRequest
);
router.patch(
  '/:salonId/me/advance-requests/:requestId/withdraw',
  authMiddleware,
  requireSalonRole(...ROLES_TRABAJADOR_VISTA),
  salonAdvanceRequestsController.withdrawMyAdvanceRequest
);
router.get(
  '/:salonId/advance-requests',
  authMiddleware,
  requireSalonRole(SUB_ROLES.DUENO, SUB_ROLES.ADMINISTRADOR),
  salonAdvanceRequestsController.listAdvanceRequests
);
router.patch(
  '/:salonId/advance-requests/:requestId/resolve',
  authMiddleware,
  requireSalonRole(SUB_ROLES.DUENO, SUB_ROLES.ADMINISTRADOR),
  salonAdvanceRequestsController.resolveAdvanceRequest
);

// ============================================================
// Internal Job Endpoints (pg_cron)
// Protegidos con CRON_SECRET header
// ============================================================
function requireCronSecret(req, res, next) {
  const secret = req.headers['authorization']?.replace('Bearer ', '') || '';
  const expected = process.env.CRON_SECRET || process.env.JWT_SECRET;
  if (!expected || secret !== expected) {
    return res.status(401).json({ error: 'Unauthorized: Invalid cron secret' });
  }
  next();
}

// POST /internal/jobs/insight-daily
router.post(
  '/internal/jobs/insight-daily',
  requireCronSecret,
  async (req, res) => {
    try {
      const { insightDailyJob } = require('../jobs/insightCron');
      const result = await insightDailyJob();
      res.json({ success: true, ...result });
    } catch (e) {
      console.error('[CRON DAILY] Error:', e);
      res.status(500).json({ success: false, error: e.message });
    }
  }
);

// POST /internal/jobs/insight-weekly
router.post(
  '/internal/jobs/insight-weekly',
  requireCronSecret,
  async (req, res) => {
    try {
      const { insightWeeklyJob } = require('../jobs/insightCron');
      const result = await insightWeeklyJob();
      res.json({ success: true, ...result });
    } catch (e) {
      console.error('[CRON WEEKLY] Error:', e);
      res.status(500).json({ success: false, error: e.message });
    }
  }
);

// POST /internal/jobs/insight-monthly
router.post(
  '/internal/jobs/insight-monthly',
  requireCronSecret,
  async (req, res) => {
    try {
      const { insightMonthlyJob } = require('../jobs/insightCron');
      const result = await insightMonthlyJob();
      res.json({ success: true, ...result });
    } catch (e) {
      console.error('[CRON MONTHLY] Error:', e);
      res.status(500).json({ success: false, error: e.message });
    }
  }
);

// POST /internal/jobs/insight-loop
router.post(
  '/internal/jobs/insight-loop',
  requireCronSecret,
  async (req, res) => {
    try {
      const { loopClosureJob } = require('../jobs/insightCron');
      const diasAtras = req.body?.diasAtras || 7;
      const result = await loopClosureJob(diasAtras);
      res.json({ success: true, ...result });
    } catch (e) {
      console.error('[CRON LOOP] Error:', e);
      res.status(500).json({ success: false, error: e.message });
    }
  }
);

// POST /internal/jobs/insight-cleanup
router.post(
  '/internal/jobs/insight-cleanup',
  requireCronSecret,
  async (req, res) => {
    try {
      const { cleanupExpiredInsightsJob } = require('../jobs/insightCron');
      const result = await cleanupExpiredInsightsJob();
      res.json({ success: true, ...result });
    } catch (e) {
      console.error('[CRON CLEANUP] Error:', e);
      res.status(500).json({ success: false, error: e.message });
    }
  }
);

module.exports = router;
