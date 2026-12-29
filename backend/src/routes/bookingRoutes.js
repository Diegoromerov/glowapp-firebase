const { wrapRouterAsync } = require('../utils/expressAsync');
// backend/src/routes/bookingRoutes.js
const express = require('express');
const router = express.Router();
const { authMiddleware } = require('../middleware/auth');
const { requireEmailVerified } = require('../middleware/requireEmailVerified');
const pilaCheck = require('../middleware/pilaCheck');
const bookingController = require('../controllers/bookingController');
const salonBookingController = require('../controllers/salonBookingController');
const tipController = require('../controllers/tipController');
const creditController = require('../controllers/creditController');

// 🔹 CREAR RESERVA
router.post('/bookings', authMiddleware, requireEmailVerified, bookingController.createBooking);

// 🔹 FLUJO DE SALÓN (lado cliente) — paralelo al de proveedores.
// Profesionales activos del salón (opcionalmente filtrados por servicio).
router.get('/salons/:salonId/professionals', authMiddleware, salonBookingController.listSalonProfessionals);
// Reserva de salón con pago en el punto físico (sin Wompi para el servicio).
router.post('/bookings/salon', authMiddleware, requireEmailVerified, salonBookingController.createSalonBooking);
// Fase A · D13: disponibilidad de itinerario multi-profesional y cancelación total.
router.get('/salons/:salonId/itinerary-availability', authMiddleware, salonBookingController.getItineraryAvailability);
router.post('/bookings/salon/itinerary-cancel', authMiddleware, requireEmailVerified, salonBookingController.cancelSalonItinerary);

// 🔹 PANEL DE PRESTADOR: OBTENER CITAS
router.get('/bookings/provider', authMiddleware, pilaCheck, bookingController.getProviderBookings);

// 🔹 HISTORIAL DE CITAS DEL CLIENTE
router.get('/bookings/client', authMiddleware, bookingController.getClientBookings);

// 🔹 ACTUALIZAR ESTADO DE CITA
router.patch('/bookings/:id/status', authMiddleware, pilaCheck, bookingController.updateBookingStatus);

// 🔹 CANCELAR CITA
router.patch('/bookings/:id/cancel', authMiddleware, bookingController.cancelBooking);

// Enlace de pago (Web Checkout de Wompi) para una cita en PENDIENTE_PAGO.
// El cliente lo abre desde "Mis citas"; la firma de integridad la calcula el backend.
router.post('/bookings/:id/payment-link', authMiddleware, requireEmailVerified, bookingController.createBookingPaymentLink);

// D-GL-023 — reprogramación única (bloqueo en API) y cancelación del prestador
router.patch('/bookings/:id/reschedule', authMiddleware, bookingController.rescheduleBooking);
router.patch('/bookings/:id/cancel-provider', authMiddleware, pilaCheck, bookingController.cancelBookingByProvider);

// D-GL-023 — propina (100% al prestador) y compensación por no-show en créditos
router.post('/bookings/:id/tip', authMiddleware, requireEmailVerified, tipController.createTip);
router.get('/bookings/:id/tip', authMiddleware, tipController.getTip);
// Ítem 31 — recibo: comprobante imprimible y envío al correo de la cuenta.
router.get('/bookings/:id/receipt', authMiddleware, bookingController.getBookingReceipt);
router.post('/bookings/:id/receipt/email', authMiddleware, bookingController.emailBookingReceipt);
// Descarga sin sesión mediante enlace firmado de 10 minutos (el token nunca va
// en la URL del navegador).
router.post('/bookings/:id/receipt/link', authMiddleware, bookingController.createReceiptLink);
router.get('/bookings/:id/receipt/download', bookingController.downloadReceipt);
router.post('/bookings/:id/no-show', authMiddleware, creditController.reportProviderNoShow);

// Créditos del usuario
router.get('/credits/me', authMiddleware, creditController.getMyCredits);
router.post('/credits/apply', authMiddleware, creditController.applyCredit);

// 🔹 SIMULAR PAGO CON WOMPI
router.post('/bookings/:id/pay', authMiddleware, requireEmailVerified, bookingController.payBooking);

// 🔹 WEBHOOK SIMULADO DE WOMPI
router.post('/payments/wompi-webhook', bookingController.wompiWebhook);

// 🔹 CREAR RESEÑA
router.post('/bookings/:id/review', authMiddleware, requireEmailVerified, bookingController.createReview);

// 🔹 INICIAR SERVICIO
router.patch('/bookings/:id/start', authMiddleware, pilaCheck, bookingController.startService);

wrapRouterAsync(router);
module.exports = router;

