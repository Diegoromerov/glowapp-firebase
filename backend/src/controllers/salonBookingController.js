// backend/src/controllers/salonBookingController.js
//
// Flujo de reserva para SALONES (lado cliente) — paralelo al flujo de
// proveedores, que NO se modifica. Reglas acordadas (docs/.hermes/plans):
//
//  * El cliente elige profesional (incluido el dueño) y el horario se calcula
//    como intersección `salones.horario_atencion` ∩ `perfiles_prestador.weekly_schedule`
//    del profesional (la misma lógica de `bookingCalendar.js`).
//  * `salon_service_professionals` configura qué servicios presta cada
//    profesional. Sin filas activas para un servicio, aplican todos los
//    profesionales activos del salón (fallback acordado).
//  * El servicio se paga en el punto físico: la reserva nace CONFIRMADA con
//    `payment_status='pending_at_salon'` y `payment_mode='AT_SALON'`, sin Wompi.
//  * Cuando el propietario (o recepción) la marca como pagada, la cita pasa a
//    `payment_status='paid'` y se registra el ingreso en `caja_movimientos`
//    para que la Caja lo reconozca como pago.
//  * La dirección es la del salón (solo lectura para el cliente): el backend la
//    fija en `service_address`.

'use strict';

const crypto = require('crypto');
const { pool, systemPool } = require('../config/db');
const { runAsSystem } = require('../config/tenantRouting');
const { dedupeServiceIds, missingServiceIds } = require('../utils/serviceSelection');
const {
  getColombiaDayRange,
  getColombiaSchedule,
  intersectColombiaSchedules,
  isWithinColombiaSchedule,
} = require('../utils/bookingCalendar');
const { evaluarElegibilidadReserva, salonVisibleEnMarketplace } = require('../utils/bookingEligibility');
const { diaScheduleDesdeHorario } = require('../utils/salonSchedule');
const { discriminarIva } = require('../utils/iva');
const { bookingOriginForAudience } = require('../utils/bookingOrigin');
const { nuevaConstancia } = require('./cajaController');
const salonNotifications = require('../services/salonNotificationsService');
const { normalizarItemsItinerario, encontrarHueco } = require('../utils/itineraryPlanner');

// Estados que no bloquean la agenda (D11.2): CANCELADA, CANCELLED y NO_ASISTIO.
const NO_BLOQUEAN_SQL = `'CANCELADA', 'CANCELLED', 'NO_ASISTIO'`;
// Sub-roles que trabajan en el salón (no administran): solo operan sus citas.
const SUB_ROLES_TRABAJADORA = ['EMPLEADO', 'PRESTADOR_INDEPENDIENTE'];
// Sub-roles con administración/operación total del salón.
const SUB_ROLES_ADMIN = ['DUEÑO', 'ADMINISTRADOR', 'RECEPCIONISTA'];

function subRolDe(req) {
  return String((req.salonMembership && req.salonMembership.sub_rol) || '').trim().toUpperCase();
}

function esTrabajadora(req) {
  return SUB_ROLES_TRABAJADORA.includes(subRolDe(req));
}

function esAdminDeSalon(req) {
  return SUB_ROLES_ADMIN.includes(subRolDe(req));
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const METODOS_CAJA = new Set(['EFECTIVO', 'TARJETA', 'TRANSFERENCIA', 'NEQUI', 'DAVIPLATA', 'OTRO']);

function enteroPositivo(valor, max = 2147483647) {
  const texto = String(valor ?? '').trim();
  if (!/^\d+$/.test(texto)) return null;
  const n = Number(texto);
  return Number.isSafeInteger(n) && n > 0 && n <= max ? n : null;
}

function crearSalonBookingController(deps = {}) {
  const dbPool = deps.pool || pool;
  const sysPool = deps.systemPool || systemPool;
  const conSistema = deps.runAsSystem
    || ((fn) => runAsSystem({ pool: dbPool, systemPool: sysPool }, fn));
  const notificar = deps.notifyProviderNewBooking || (async (providerId, mensaje) => {
    const { notifyProviderNewBooking } = require('../services/websocketService');
    return notifyProviderNewBooking(providerId, mensaje);
  });

  /** Profesionales activos (elegibles) del salón. Incluye al dueño. */
  async function cargarProfesionalesElegibles(client, salonId) {
    const res = await client.query(
      `SELECT DISTINCT u.id, u.nombre, u.foto_url,
              u.is_active AS usuario_activo, u.estado_operativo,
              p.business_name, p.is_active AS perfil_activo, p.estatus_verificacion,
              (u.id = s.id_dueno) AS es_dueno
         FROM salones s
         JOIN usuarios u ON (
           u.id = s.id_dueno
           OR EXISTS (
             SELECT 1 FROM memberships m
              WHERE m.business_profile_id = s.business_profile_id
                AND m.user_id = u.id
                AND m.status = 'ACTIVE'
           )
         )
         LEFT JOIN perfiles_prestador p ON p.id = u.id
        WHERE s.id = $1
        ORDER BY u.id`,
      [salonId]
    );
    return (res.rows || [])
      .map((row) => ({
        row,
        elegibilidad: evaluarElegibilidadReserva({
          is_active: row.usuario_activo === true,
          estado_operativo: row.estado_operativo,
          estatus_verificacion: row.estatus_verificacion,
        }),
      }))
      .filter((item) => item.elegibilidad.permitido)
      .map(({ row }) => ({
        id: Number(row.id),
        nombre: (row.business_name && String(row.business_name).trim()) || row.nombre || 'Profesional',
        avatar_url: row.foto_url || null,
        es_dueno: row.es_dueno === true,
      }));
  }

  // ── Cliente: profesionales del salón (filtrados por servicio) ──────────────
  async function listSalonProfessionals(req, res) {
    try {
      const salonId = enteroPositivo(req.params.salonId);
      if (!salonId) {
        return res.status(400).json({ success: false, error: 'salon_id inválido' });
      }
      const serviceId = String(req.query.service_id || '').trim() || null;
      if (serviceId && !UUID_RE.test(serviceId)) {
        return res.status(400).json({ success: false, error: 'service_id inválido' });
      }

      const result = await conSistema(async (client) => {
        const salonRes = await client.query(
          `SELECT s.id, s.nombre_salon, s.direccion, s.ciudad, s.business_profile_id,
                  s.location_enabled, s.location_public,
                  UPPER(COALESCE(NULLIF(bp.saas_plan, ''), NULLIF(s.plan_saas, ''), 'FREEMIUM')) AS plan_saas
             FROM salones s
             LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
            WHERE s.id = $1`,
          [salonId]
        );
        const salon = salonRes.rows[0];
        if (!salon) {
          return { status: 404, body: { success: false, code: 'SALON_NOT_FOUND', error: 'No encontramos el salón.' } };
        }
        if (!salonVisibleEnMarketplace(salon)) {
          return { status: 404, body: { success: false, code: 'SALON_NOT_PUBLIC', error: 'No encontramos el prestador seleccionado.' } };
        }

        let profesionales = await cargarProfesionalesElegibles(client, salonId);

        if (serviceId) {
          const mapRes = await client.query(
            `SELECT professional_id, activo
               FROM salon_service_professionals
              WHERE salon_id = $1 AND service_id = $2`,
            [salonId, serviceId]
          );
          const activos = (mapRes.rows || []).filter((r) => r.activo !== false);
          if (activos.length > 0) {
            const permitidos = new Set(activos.map((r) => Number(r.professional_id)));
            profesionales = profesionales.filter((p) => permitidos.has(p.id));
          }
        }

        return {
          status: 200,
          body: {
            success: true,
            salon: {
              id: Number(salon.id),
              name: salon.nombre_salon,
              address: salon.direccion,
              city: salon.ciudad,
            },
            professionals: profesionales,
          },
        };
      });

      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('❌ ERROR listSalonProfessionals:', error.message);
      return res.status(500).json({ success: false, error: 'No se pudieron cargar los profesionales del salón.' });
    }
  }

  // ── Cliente: crear reserva con pago en punto físico ────────────────────────
  async function createSalonBooking(req, res) {
    try {
      // Fase A · D13: si el body trae `items` es un itinerario multi-profesional.
      if (req.body && Array.isArray(req.body.items) && req.body.items.length > 0) {
        return createSalonItineraryBooking(req, res);
      }
      const clientId = req.user.id;
      const body = req.body || {};

      const providerId = enteroPositivo(body.provider_id ?? body.professional_id);
      if (!providerId) {
        return res.status(400).json({ success: false, code: 'BOOKING_PROVIDER_INVALID', error: 'provider_id inválido' });
      }
      const salonId = enteroPositivo(body.salon_id ?? body.salonId);
      if (!salonId) {
        return res.status(400).json({ success: false, code: 'BOOKING_SALON_INVALID', error: 'salon_id inválido' });
      }
      const rawIds = Array.isArray(body.service_ids)
        ? body.service_ids
        : String(body.service_ids ?? body.service_id ?? '').split(',');
      const idsPedidos = dedupeServiceIds(rawIds);
      if (idsPedidos.length === 0 || !body.scheduled_at) {
        return res.status(400).json({
          success: false,
          code: 'BOOKING_FIELDS_MISSING',
          error: 'Faltan campos requeridos o formato inválido para service_ids',
        });
      }
      const newStart = new Date(body.scheduled_at);
      if (Number.isNaN(newStart.getTime())) {
        return res.status(400).json({ success: false, code: 'BOOKING_DATETIME_INVALID', error: 'Fecha de reserva inválida.' });
      }

      const bookingDay = getColombiaDayRange(newStart);
      if (!bookingDay) {
        return res.status(400).json({ success: false, code: 'BOOKING_DATETIME_INVALID', error: 'Fecha de reserva inválida.' });
      }

      const result = await conSistema(async (client) => {
        // 1. Profesional elegible (misma regla que el flujo de proveedores).
        const profRes = await client.query(
          `SELECT u.id, u.is_active, u.estado_operativo, p.estatus_verificacion
             FROM usuarios u
             LEFT JOIN perfiles_prestador p ON p.id = u.id
            WHERE u.id = $1`,
          [providerId]
        );
        const prof = profRes.rows[0] || null;
        const elegibilidad = evaluarElegibilidadReserva(prof);
        if (!elegibilidad.permitido) {
          return {
            status: elegibilidad.status,
            body: { success: false, code: elegibilidad.code, error: elegibilidad.error },
          };
        }

        // 2. Salón + puerta de publicación del marketplace para clientes.
        const salonRes = await client.query(
          `SELECT s.id, s.id_dueno, s.nombre_salon, s.direccion, s.ciudad, s.business_profile_id,
                  s.location_enabled, s.location_public, bp.provider_id AS bp_provider_id,
                  UPPER(COALESCE(NULLIF(bp.saas_plan, ''), NULLIF(s.plan_saas, ''), 'FREEMIUM')) AS plan_saas
             FROM salones s
             LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
            WHERE s.id = $1`,
          [salonId]
        );
        const salon = salonRes.rows[0];
        if (!salon) {
          return { status: 404, body: { success: false, code: 'BOOKING_SALON_NOT_FOUND', error: 'La sede no existe.' } };
        }
        if (req.appAudience === 'client' && !salonVisibleEnMarketplace(salon)) {
          return { status: 404, body: { success: false, code: 'SALON_NOT_PUBLIC', error: 'No encontramos el prestador seleccionado.' } };
        }

        // 3. El profesional debe pertenecer al salón (miembro ACTIVO, dueño o
        //    titular del perfil de negocio).
        const perteneceRes = await client.query(
          `SELECT 1
             FROM (SELECT CAST($1 AS integer) AS professional_id,
                          CAST($2 AS text) AS business_profile_id,
                          CAST($3 AS integer) AS id_dueno) q
            WHERE q.professional_id = q.id_dueno
               OR (q.business_profile_id IS NOT NULL AND EXISTS (
                     SELECT 1 FROM memberships m
                      WHERE m.business_profile_id = q.business_profile_id
                        AND m.user_id = q.professional_id
                        AND m.status = 'ACTIVE'))
               OR (q.business_profile_id IS NOT NULL AND EXISTS (
                     SELECT 1 FROM business_profiles bp
                      WHERE bp.id = q.business_profile_id
                        AND bp.provider_id = q.professional_id))`,
          [providerId, salon.business_profile_id, salon.id_dueno]
        );
        if (!perteneceRes.rows.length) {
          return {
            status: 403,
            body: {
              success: false,
              code: 'BOOKING_PROFESSIONAL_NOT_IN_SALON',
              error: 'El profesional seleccionado no pertenece a este salón.',
            },
          };
        }

        // 4. Servicios activos de la sede.
        const svcRes = await client.query(
          `SELECT id, provider_id, business_profile_id, salon_id, name, price, duration_minutes, category
             FROM services
            WHERE id = ANY($1::uuid[])
              AND is_active = true
              AND (salon_id = $2 OR (salon_id IS NULL AND business_profile_id = $3))`,
          [idsPedidos, salonId, salon.business_profile_id]
        );
        const services = svcRes.rows || [];
        const faltantes = missingServiceIds(idsPedidos, services);
        if (faltantes.length > 0) {
          return {
            status: 404,
            body: {
              success: false,
              code: 'SERVICES_NOT_FOUND',
              error: 'Uno o más servicios no fueron encontrados',
              missing_service_ids: faltantes,
            },
          };
        }
        if (services.some((s) => s.business_profile_id && salon.business_profile_id
          && String(s.business_profile_id) !== String(salon.business_profile_id))) {
          return {
            status: 400,
            body: { success: false, code: 'BOOKING_SCOPE_MISMATCH', error: 'El servicio no pertenece a la sede seleccionada.' },
          };
        }
        const porId = new Map(services.map((s) => [String(s.id), s]));
        const orderedServices = idsPedidos.map((id) => porId.get(id));

        // 5. El profesional debe prestar cada servicio (si hay configuración).
        //    Sin filas activas para un servicio → todos los profesionales activos.
        const mapRes = await client.query(
          `SELECT service_id, professional_id, activo
             FROM salon_service_professionals
            WHERE salon_id = $1 AND service_id = ANY($2::uuid[])`,
          [salonId, idsPedidos]
        );
        for (const svc of orderedServices) {
          const activos = (mapRes.rows || []).filter(
            (r) => String(r.service_id) === String(svc.id) && r.activo !== false
          );
          if (activos.length > 0 && !activos.some((r) => Number(r.professional_id) === providerId)) {
            return {
              status: 403,
              body: {
                success: false,
                code: 'BOOKING_SERVICE_NOT_FOR_PROFESSIONAL',
                error: 'El profesional seleccionado no presta uno de los servicios elegidos.',
              },
            };
          }
        }

        // 6. Condición tributaria del negocio que factura (la del salón, no la
        //    del cliente): titular del perfil de negocio o dueño de la sede.
        const fiscalId = Number(salon.bp_provider_id || salon.id_dueno || providerId);
        const fiscalRes = await client.query(
          'SELECT responsable_iva, tarifa_iva FROM usuarios WHERE id = $1',
          [fiscalId]
        );
        const responsableIva = fiscalRes.rows.length > 0 && fiscalRes.rows[0].responsable_iva === true;
        const tarifaIvaAplicada = responsableIva ? Number(fiscalRes.rows[0].tarifa_iva ?? 0.19) : 0;

        const totalDurationMinutes = orderedServices.reduce(
          (sum, s) => sum + parseInt(s.duration_minutes, 10),
          0
        );
        // 7. Horario: intersección horario del salón ∩ horario del profesional.
        const newEnd = new Date(newStart.getTime() + totalDurationMinutes * 60 * 1000);
        if (newStart.getTime() <= Date.now()) {
          return { status: 400, body: { success: false, code: 'BOOKING_DATETIME_PAST', error: 'Selecciona una fecha y hora futura.' } };
        }

        await client.query(
          'SELECT pg_advisory_xact_lock($1, hashtext($2))',
          [providerId, bookingDay.localDate]
        );

        const hoursRes = await client.query(
          `SELECT p.active_start_hour, p.active_end_hour, p.weekly_schedule, s.horario_atencion,
                  h.weekly_schedule AS horario_trabajadora
             FROM (SELECT CAST($1 AS integer) AS provider_id, CAST($2 AS integer) AS salon_id) requested
             LEFT JOIN perfiles_prestador p ON p.id = requested.provider_id
             LEFT JOIN salones s ON s.id = requested.salon_id
             LEFT JOIN salon_worker_horarios h ON h.salon_id = requested.salon_id AND h.user_id = requested.provider_id`,
          [providerId, salonId]
        );
        const hours = hoursRes.rows[0] || {};
        // Fase 2 · D9.2 · D10: en un salón manda el horario de la trabajadora
        // EN ESE SALÓN; si no lo ha personalizado, manda el horario_atencion
        // del salón (precargado). El weekly_schedule global es solo respaldo
        // si el salón aún no tiene horario_atencion.
        let providerSchedule;
        if (hours.horario_trabajadora) {
          providerSchedule = diaScheduleDesdeHorario(hours.horario_trabajadora, bookingDay.localDate);
        } else if (hours.horario_atencion) {
          providerSchedule = diaScheduleDesdeHorario(hours.horario_atencion, bookingDay.localDate);
        } else {
          providerSchedule = getColombiaSchedule({
            date: bookingDay.localDate,
            weeklySchedule: hours.weekly_schedule,
            activeStartHour: hours.active_start_hour,
            activeEndHour: hours.active_end_hour,
          });
        }
        const schedule = intersectColombiaSchedules(providerSchedule, hours.horario_atencion, bookingDay.localDate);
        if (!isWithinColombiaSchedule({
          scheduledAt: newStart,
          durationMinutes: totalDurationMinutes,
          schedule,
        })) {
          return {
            status: 409,
            body: {
              success: false,
              code: 'BOOKING_SLOT_INVALID',
              error: 'El horario ya no está disponible o está fuera del horario del salón o del profesional.',
            },
          };
        }

        // 8. Idempotencia por doble toque (misma cita, últimos 2 minutos).
        const dupRes = await client.query(
          `SELECT b.id
             FROM bookings b
            WHERE b.client_id = $1
              AND b.provider_id = $2
              AND b.salon_id = $3
              AND b.scheduled_at = $4
              AND b.payment_mode = 'AT_SALON'
              AND b.estado <> 'CANCELADA'
              AND b.estado <> 'NO_ASISTIO'
              AND COALESCE(b.productos_adicionales->>'is_primary', 'true') = 'true'
              AND b.created_at > now() - interval '2 minutes'
            LIMIT 1`,
          [clientId, providerId, salonId, newStart]
        );
        if (dupRes.rows.length > 0) {
          return { status: 200, body: { success: true, booking_id: dupRes.rows[0].id, idempotente: true } };
        }

        // 9. Solape con otras citas activas del profesional.
        const existentes = await client.query(
          `SELECT b.scheduled_at, COALESCE(s.duration_minutes, 60) AS duration_minutes
             FROM bookings b
             LEFT JOIN services s ON s.id = b.service_id
            WHERE b.provider_id = $1
              AND b.estado::text NOT IN (${NO_BLOQUEAN_SQL})
              AND b.scheduled_at >= $2
              AND b.scheduled_at < $3`,
          [providerId, bookingDay.start, bookingDay.endExclusive]
        );
        const solapa = (existentes.rows || []).some((booking) => {
          const inicio = new Date(booking.scheduled_at);
          const fin = new Date(inicio.getTime() + Number(booking.duration_minutes || 60) * 60_000);
          return newStart.getTime() < fin.getTime() && newEnd.getTime() > inicio.getTime();
        });
        if (solapa) {
          return {
            status: 409,
            body: {
              success: false,
              code: 'BOOKING_SLOT_TAKEN',
              error: 'El horario seleccionado ya está reservado o entra en conflicto con otra cita.',
            },
          };
        }

        // 10. Crear las citas del grupo (una por servicio, consecutivas).
        const pin = crypto.randomInt(1000, 10000).toString();
        const generatedIds = orderedServices.map(() => crypto.randomUUID());
        const direccionSalon = [salon.direccion, salon.ciudad].filter(Boolean).join(', ') || null;
        const origin = bookingOriginForAudience(req.appAudience);
        const createdBookings = [];
        let cursor = new Date(newStart);

        for (let i = 0; i < orderedServices.length; i++) {
          const svc = orderedServices[i];
          const id = generatedIds[i];
          const isPrimary = i === 0;
          const metadata = {
            products: [],
            booking_origin: origin,
            payment_mode: 'AT_SALON',
            linked_booking_ids: generatedIds.filter((x) => x !== id),
            is_primary: isPrimary,
            primary_booking_id: generatedIds[0],
            group_position: i,
            ...(body.client_name ? { walk_in_client_name: String(body.client_name).trim().slice(0, 150) } : {}),
            ...(body.client_phone ? { walk_in_client_phone: String(body.client_phone).trim().slice(0, 30) } : {}),
          };
          // Cada servicio se cobra individualmente en el salón: su propia cita
          // lleva su precio, base e IVA (antes todo el grupo iba sumado en la
          // cita primaria y las demás quedaban en 0 → no se podían pagar).
          const svcPrice = parseFloat(svc.price);
          const svcIva = discriminarIva(svcPrice, tarifaIvaAplicada);
          const ins = await client.query(
            `INSERT INTO bookings
               (id, client_id, provider_id, service_id, business_profile_id, salon_id, scheduled_at,
                valor_bruto, tarifa_reserva, subtotal_base, iva_valor, tarifa_iva_aplicada,
                service_address, notes, estado, payment_status, payment_mode, pin_verificacion,
                productos_adicionales)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, $9, $10, $11, $12, $13,
                     'CONFIRMADA', 'pending_at_salon', 'AT_SALON', $14, $15::jsonb)
             RETURNING id, scheduled_at, estado, payment_status, payment_mode, valor_bruto, pin_verificacion`,
            [
              id, clientId, providerId, svc.id,
              svc.business_profile_id || salon.business_profile_id || null,
              salonId, cursor,
              svcPrice,
              svcIva.subtotalBase,
              svcIva.ivaValor,
              tarifaIvaAplicada,
              direccionSalon,
              body.notes ? String(body.notes) : null,
              pin,
              JSON.stringify(metadata),
            ]
          );
          createdBookings.push(ins.rows[0]);
          cursor = new Date(cursor.getTime() + parseInt(svc.duration_minutes, 10) * 60 * 1000);
        }

        return {
          status: 201,
          body: {
            success: true,
            message: 'Reserva confirmada. El pago del servicio se realiza en el salón.',
            booking_id: generatedIds[0],
            pin_verificacion: pin,
            booking: createdBookings[0],
            bookings: createdBookings,
          },
          notify: { providerId, ownerId: Number(salon.id_dueno) },
        };
      });

      if (result.status === 201 && result.notify) {
        try {
          const mensaje = '¡Tienes una nueva reserva en GlowApp! Alerta auditiva: GlowApp';
          await notificar(result.notify.providerId, mensaje);
          if (result.notify.ownerId && result.notify.ownerId !== result.notify.providerId) {
            await notificar(result.notify.ownerId, mensaje);
          }
        } catch (notifyErr) {
          console.error('⚠️ Error al notificar al salón de nueva cita:', notifyErr.message);
        }
      }

      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('❌ ERROR EN /api/bookings/salon:', { message: error.message, code: error.code });
      return res.status(500).json({ success: false, error: 'Error al crear la reserva' });
    }
  }

  // ── Salón: marcar cita pagada en el punto físico → ingreso en Caja ─────────
  async function payBookingAtSalon(req, res) {
    try {
      const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
      const bookingId = String(req.params.bookingId ?? req.params.id ?? '').trim();
      if (!salonId) {
        return res.status(400).json({ success: false, error: 'salon_id inválido' });
      }
      if (!UUID_RE.test(bookingId)) {
        return res.status(400).json({ success: false, error: 'Identificador de cita inválido' });
      }
      const metodoPago = String((req.body && req.body.metodo_pago) || 'EFECTIVO').trim().toUpperCase();
      if (!METODOS_CAJA.has(metodoPago)) {
        return res.status(400).json({ success: false, error: 'metodo_pago no válido.', validos: [...METODOS_CAJA] });
      }

      const result = await conSistema(async (client) => {
        const bRes = await client.query(
          `SELECT b.id, b.provider_id, b.salon_id, b.business_profile_id, b.valor_bruto,
                  b.estado, b.payment_mode, b.payment_status, b.service_id, b.scheduled_at,
                  s.name AS service_name
             FROM bookings b
             LEFT JOIN services s ON s.id = b.service_id
            WHERE b.id = $1 AND b.salon_id = $2`,
          [bookingId, salonId]
        );
        const booking = bRes.rows[0];
        if (!booking) {
          return { status: 404, body: { success: false, code: 'BOOKING_NOT_FOUND', error: 'Cita no encontrada en este salón.' } };
        }
        // D7: una trabajadora (empleada/prestadora del salón) solo cobra sus propias citas.
        if (esTrabajadora(req) && String(booking.provider_id) !== String(req.user.id)) {
          return {
            status: 403,
            body: { success: false, code: 'BOOKING_NOT_OWN', error: 'Solo puedes cobrar las citas asignadas a ti.' },
          };
        }
        if (String(booking.payment_mode || 'GATEWAY') !== 'AT_SALON') {
          return {
            status: 409,
            body: { success: false, code: 'BOOKING_NOT_AT_SALON', error: 'Esta cita no se cobra en el salón.' },
          };
        }
        if (booking.estado === 'CANCELADA' || booking.estado === 'CANCELLED') {
          return { status: 409, body: { success: false, code: 'BOOKING_CANCELLED', error: 'La cita está cancelada.' } };
        }
        if (booking.estado === 'NO_ASISTIO') {
          return { status: 409, body: { success: false, code: 'BOOKING_NO_SHOW', error: 'La cita está marcada como no asistió.' } };
        }
        if (booking.payment_status === 'paid') {
          return {
            status: 200,
            body: { success: true, booking_id: booking.id, payment_status: 'paid', ya_pagada: true },
          };
        }

        const monto = Number(booking.valor_bruto);
        if (!Number.isFinite(monto) || monto <= 0) {
          return {
            status: 400,
            body: { success: false, error: 'La cita no tiene un valor de servicio para cobrar.' },
          };
        }

        const perfilRes = await client.query(
          `SELECT bp.tenant_id
             FROM salones s
             JOIN business_profiles bp ON bp.id = s.business_profile_id
            WHERE s.id = $1`,
          [salonId]
        );
        if (!perfilRes.rows.length) {
          return {
            status: 409,
            body: {
              success: false,
              error: 'El salón no tiene identidad provisionada (business_profiles).',
              salon_id: salonId,
            },
          };
        }
        const tenantId = perfilRes.rows[0].tenant_id;

        const upd = await client.query(
          `UPDATE bookings
              SET payment_status = 'paid',
                  estado = 'COMPLETADA',
                  completed_at = COALESCE(completed_at, NOW())
            WHERE id = $1 AND salon_id = $2 AND payment_status IS DISTINCT FROM 'paid'
            RETURNING id, estado, payment_status, completed_at`,
          [bookingId, salonId]
        );
        if (!upd.rows.length) {
          return {
            status: 200,
            body: { success: true, booking_id: bookingId, payment_status: 'paid', ya_pagada: true },
          };
        }

        const constancia = nuevaConstancia(salonId);
        const idempotencyKey = `booking-${bookingId}-pay-at-salon`;
        const descripcion = `Cita ${String(booking.service_name || '').trim() || 'Servicio'} marcada como pagada en el salón`;
        const requestHash = crypto
          .createHash('sha256')
          .update(JSON.stringify({ booking_id: bookingId, salon_id: salonId, metodo_pago: metodoPago, monto }))
          .digest('hex');

        const mov = await client.query(
          `INSERT INTO caja_movimientos
             (tenant_id, salon_id, tipo, concepto, descripcion, monto, metodo_pago,
              persona_id, booking_id, constancia_ref, registrado_por, fecha_movimiento,
              idempotency_key, request_hash)
           VALUES ($1, $2, 'INGRESO', 'SERVICIO', $3, $4, $5, $6, $7, $8, $9, NOW(), $10, $11)
           ON CONFLICT (tenant_id, salon_id, idempotency_key)
             WHERE idempotency_key IS NOT NULL DO NOTHING
           RETURNING id, tipo, concepto, monto, metodo_pago, constancia_ref, fecha_movimiento`,
          [
            tenantId, salonId, descripcion, monto, metodoPago,
            booking.provider_id || null, bookingId, constancia, req.user.id,
            idempotencyKey, requestHash,
          ]
        );

        const movimiento = mov.rows[0] ? { ...mov.rows[0], monto: Number(mov.rows[0].monto) } : null;
        return {
          status: 200,
          body: {
            success: true,
            booking_id: bookingId,
            payment_status: 'paid',
            estado: 'COMPLETADA',
            completed_at: upd.rows[0] ? upd.rows[0].completed_at : null,
            movimiento,
          },
        };
      });

      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('❌ ERROR payBookingAtSalon:', error.message);
      return res.status(500).json({ success: false, error: 'No se pudo marcar la cita como pagada.' });
    }
  }

  // ── Salón: servicio sin cita (walk-in) → cita AT_SALON + ingreso en Caja ──
  // Cliente llega al punto físico sin reserva y hay agenda disponible: recepción
  // o administración crea la cita en el acto con el precio de cada servicio y,
  // por defecto, la cobra de una vez (mismo efecto que pay-at-salon). Así la
  // cita queda en la Agenda, bloquea el horario, suma en Caja y en las
  // Liquidaciones del profesional (booking_id + persona_id).
  async function createWalkInBooking(req, res) {
    try {
      const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
      const body = req.body || {};
      const providerId = enteroPositivo(body.provider_id ?? body.professional_id);
      if (!salonId) {
        return res.status(400).json({ success: false, code: 'BOOKING_SALON_INVALID', error: 'salon_id inválido' });
      }
      if (!providerId) {
        return res.status(400).json({ success: false, code: 'BOOKING_PROVIDER_INVALID', error: 'provider_id inválido' });
      }
      // D7: una trabajadora solo registra citas en sitio para ella misma.
      if (esTrabajadora(req) && String(providerId) !== String(req.user.id)) {
        return res.status(403).json({
          success: false,
          code: 'BOOKING_WALKIN_SELF_ONLY',
          error: 'Solo puedes registrar citas en sitio para ti.',
        });
      }
      const rawIds = Array.isArray(body.service_ids)
        ? body.service_ids
        : String(body.service_ids ?? body.service_id ?? '').split(',');
      const idsPedidos = dedupeServiceIds(rawIds);
      if (idsPedidos.length === 0) {
        return res.status(400).json({ success: false, code: 'BOOKING_FIELDS_MISSING', error: 'Selecciona al menos un servicio.' });
      }
      const metodoPago = String(body.metodo_pago || 'EFECTIVO').trim().toUpperCase();
      if (!METODOS_CAJA.has(metodoPago)) {
        return res.status(400).json({ success: false, error: 'metodo_pago no válido.', validos: [...METODOS_CAJA] });
      }
      const cobrarAhora = body.cobrar_ahora !== false;
      const walkInName = String(body.client_name || '').trim().slice(0, 150) || null;
      const walkInPhone = String(body.client_phone || '').trim().slice(0, 30) || null;
      // Fecha y hora de la cita: ahora por defecto (compatibilidad con Aura y
      // llamadas que no la envían) o la que elija recepción (ISO 8601).
      let scheduledStart = new Date();
      const rawScheduled = body.scheduled_at ?? body.fecha_hora ?? body.datetime;
      if (rawScheduled !== undefined && rawScheduled !== null && String(rawScheduled).trim() !== '') {
        const parsed = new Date(String(rawScheduled));
        if (Number.isNaN(parsed.getTime())) {
          return res.status(400).json({
            success: false,
            code: 'BOOKING_DATETIME_INVALID',
            error: 'La fecha y hora no son válidas.',
          });
        }
        scheduledStart = parsed;
      }

      const result = await conSistema(async (client) => {
        // 1. Profesional elegible.
        const profRes = await client.query(
          `SELECT u.id, u.is_active, u.estado_operativo, p.estatus_verificacion
             FROM usuarios u
             LEFT JOIN perfiles_prestador p ON p.id = u.id
            WHERE u.id = $1`,
          [providerId]
        );
        const prof = profRes.rows[0] || null;
        const elegibilidad = evaluarElegibilidadReserva(prof);
        if (!elegibilidad.permitido) {
          return { status: elegibilidad.status, body: { success: false, code: elegibilidad.code, error: elegibilidad.error } };
        }

        // 2. Salón y puerta de pertenencia del profesional (solo personal del salón).
        const salonRes = await client.query(
          `SELECT s.id, s.id_dueno, s.nombre_salon, s.direccion, s.ciudad, s.business_profile_id,
                  bp.provider_id AS bp_provider_id, bp.tenant_id
             FROM salones s
             LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
            WHERE s.id = $1`,
          [salonId]
        );
        const salon = salonRes.rows[0];
        if (!salon) {
          return { status: 404, body: { success: false, code: 'BOOKING_SALON_NOT_FOUND', error: 'La sede no existe.' } };
        }
        if (!salon.tenant_id) {
          return {
            status: 409,
            body: { success: false, error: 'El salón no tiene identidad provisionada (business_profiles).', salon_id: salonId },
          };
        }
        const perteneceRes = await client.query(
          `SELECT 1
             FROM (SELECT CAST($1 AS integer) AS professional_id,
                          CAST($2 AS text) AS business_profile_id,
                          CAST($3 AS integer) AS id_dueno) q
            WHERE q.professional_id = q.id_dueno
               OR (q.business_profile_id IS NOT NULL AND EXISTS (
                     SELECT 1 FROM memberships m
                      WHERE m.business_profile_id = q.business_profile_id
                        AND m.user_id = q.professional_id
                        AND m.status = 'ACTIVE'))
               OR (q.business_profile_id IS NOT NULL AND EXISTS (
                     SELECT 1 FROM business_profiles bp
                      WHERE bp.id = q.business_profile_id
                        AND bp.provider_id = q.professional_id))`,
          [providerId, salon.business_profile_id, salon.id_dueno]
        );
        if (!perteneceRes.rows.length) {
          return { status: 403, body: { success: false, code: 'BOOKING_PROFESSIONAL_NOT_IN_SALON', error: 'El profesional seleccionado no pertenece a este salón.' } };
        }

        // 3. Servicios activos de la sede.
        const svcRes = await client.query(
          `SELECT id, provider_id, business_profile_id, salon_id, name, price, duration_minutes, category
             FROM services
            WHERE id = ANY($1::uuid[])
              AND is_active = true
              AND (salon_id = $2 OR (salon_id IS NULL AND business_profile_id = $3))`,
          [idsPedidos, salonId, salon.business_profile_id]
        );
        const services = svcRes.rows || [];
        const faltantes = missingServiceIds(idsPedidos, services);
        if (faltantes.length > 0) {
          return { status: 404, body: { success: false, code: 'SERVICES_NOT_FOUND', error: 'Uno o más servicios no fueron encontrados', missing_service_ids: faltantes } };
        }
        const porId = new Map(services.map((s) => [String(s.id), s]));
        const orderedServices = idsPedidos.map((id) => porId.get(id));

        // 4. El profesional debe prestar cada servicio (si hay configuración).
        const mapRes = await client.query(
          `SELECT service_id, professional_id, activo
             FROM salon_service_professionals
            WHERE salon_id = $1 AND service_id = ANY($2::uuid[])`,
          [salonId, idsPedidos]
        );
        for (const svc of orderedServices) {
          const activos = (mapRes.rows || []).filter((r) => String(r.service_id) === String(svc.id) && r.activo !== false);
          if (activos.length > 0 && !activos.some((r) => Number(r.professional_id) === providerId)) {
            return {
              status: 403,
              body: { success: false, code: 'BOOKING_SERVICE_NOT_FOR_PROFESSIONAL', error: 'El profesional seleccionado no presta uno de los servicios elegidos.' },
            };
          }
        }

        // 5. Condición tributaria del salón para discriminar IVA por servicio.
        const fiscalId = Number(salon.bp_provider_id || salon.id_dueno || providerId);
        const fiscalRes = await client.query('SELECT responsable_iva, tarifa_iva FROM usuarios WHERE id = $1', [fiscalId]);
        const responsableIva = fiscalRes.rows.length > 0 && fiscalRes.rows[0].responsable_iva === true;
        const tarifaIvaAplicada = responsableIva ? Number(fiscalRes.rows[0].tarifa_iva ?? 0.19) : 0;

        // 6. Cliente de mostrador: usuario placeholder por salón (bookings.client_id
        //    es NOT NULL). El nombre/teléfono reales van en metadata y la Agenda
        //    los prefiere sobre el nombre del placeholder.
        const placeholderEmail = `mostrador+salon${salonId}@glowapp.local`;
        await client.query(
          `INSERT INTO usuarios (nombre, email, provider_id, auth_provider, is_active, onboarding_completo)
           VALUES ('Cliente de mostrador', $1, $1, 'LOCAL', true, true)
           ON CONFLICT (email) DO NOTHING`,
          [placeholderEmail]
        );
        const clienteRes = await client.query('SELECT id FROM usuarios WHERE email = $1 LIMIT 1', [placeholderEmail]);
        const clientId = Number(clienteRes.rows[0]?.id || 0);
        if (!clientId) {
          return { status: 500, body: { success: false, error: 'No se pudo preparar el cliente de mostrador.' } };
        }

        // 7. Fecha y hora: la cita puede ser ahora o programada (el cliente en
        //    el punto no siempre se atiende de inmediato). Se valida contra la
        //    base de datos que el profesional tenga libre TODO el bloque
        //    (inicio → fin con la duración completa de los servicios), para que
        //    no se solape ni quede truncada por otra cita.
        const totalDurationMinutes = orderedServices.reduce((sum, s) => sum + parseInt(s.duration_minutes, 10), 0);
        const newStart = scheduledStart;
        if (newStart.getTime() < Date.now() - 2 * 60 * 1000) {
          return {
            status: 400,
            body: { success: false, code: 'BOOKING_DATETIME_PAST', error: 'La fecha y hora ya pasaron. Elige una hora actual o futura.' },
          };
        }
        const newEnd = new Date(newStart.getTime() + totalDurationMinutes * 60 * 1000);
        // Serializa por profesional y día civil de Colombia (UTC-5): dos walk-in
        // simultáneos no pueden leer la misma agenda vacía y solaparse.
        const diaColombia = new Date(newStart.getTime() - 5 * 3600 * 1000).toISOString().slice(0, 10);
        await client.query(
          'SELECT pg_advisory_xact_lock($1, hashtext($2))',
          [providerId, diaColombia]
        );
        const existentes = await client.query(
          `SELECT b.scheduled_at, COALESCE(s.duration_minutes, 60) AS duration_minutes
             FROM bookings b
             LEFT JOIN services s ON s.id = b.service_id
            WHERE b.provider_id = $1
              AND b.estado::text NOT IN (${NO_BLOQUEAN_SQL})
              AND b.scheduled_at >= $2
              AND b.scheduled_at < $3`,
          [providerId, new Date(newStart.getTime() - 24 * 3600 * 1000), newEnd]
        );
        const solapa = (existentes.rows || []).some((booking) => {
          const inicio = new Date(booking.scheduled_at);
          const fin = new Date(inicio.getTime() + Number(booking.duration_minutes || 60) * 60_000);
          return newStart.getTime() < fin.getTime() && newEnd.getTime() > inicio.getTime();
        });
        if (solapa) {
          return {
            status: 409,
            body: {
              success: false,
              code: 'BOOKING_SLOT_TAKEN',
              error: 'El profesional ya tiene una cita que se cruza con ese horario (o no alcanza a terminar antes de la siguiente). Elige otra hora o profesional.',
            },
          };
        }

        // 8. Crear las citas (una por servicio) con el precio de cada una.
        const pin = crypto.randomInt(1000, 10000).toString();
        const generatedIds = orderedServices.map(() => crypto.randomUUID());
        const direccionSalon = [salon.direccion, salon.ciudad].filter(Boolean).join(', ') || null;
        const createdBookings = [];
        let cursor = new Date(newStart);

        for (let i = 0; i < orderedServices.length; i++) {
          const svc = orderedServices[i];
          const id = generatedIds[i];
          const isPrimary = i === 0;
          const metadata = {
            products: [],
            booking_origin: 'SALON_DIRECT',
            payment_mode: 'AT_SALON',
            linked_booking_ids: generatedIds.filter((x) => x !== id),
            is_primary: isPrimary,
            primary_booking_id: generatedIds[0],
            group_position: i,
            walk_in: true,
            walk_in_client_name: walkInName,
            walk_in_client_phone: walkInPhone,
          };
          const svcPrice = parseFloat(svc.price);
          const svcIva = discriminarIva(svcPrice, tarifaIvaAplicada);
          const ins = await client.query(
            `INSERT INTO bookings
               (id, client_id, provider_id, service_id, business_profile_id, salon_id, scheduled_at,
                valor_bruto, tarifa_reserva, subtotal_base, iva_valor, tarifa_iva_aplicada,
                service_address, notes, estado, payment_status, payment_mode, pin_verificacion,
                productos_adicionales)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, $9, $10, $11, $12, $13,
                     'CONFIRMADA', 'pending_at_salon', 'AT_SALON', $14, $15::jsonb)
             RETURNING id, scheduled_at, estado, payment_status, payment_mode, valor_bruto, pin_verificacion`,
            [
              id, clientId, providerId, svc.id,
              svc.business_profile_id || salon.business_profile_id || null,
              salonId, cursor,
              svcPrice,
              svcIva.subtotalBase,
              svcIva.ivaValor,
              tarifaIvaAplicada,
              direccionSalon,
              body.notes ? String(body.notes) : null,
              pin,
              JSON.stringify(metadata),
            ]
          );
          createdBookings.push({ ...ins.rows[0], service_name: svc.name });
          cursor = new Date(cursor.getTime() + parseInt(svc.duration_minutes, 10) * 60 * 1000);
        }

        const movimientos = [];
        if (cobrarAhora) {
          for (const booking of createdBookings) {
            const bookingId = booking.id;
            const monto = Number(booking.valor_bruto);
            await client.query(
              `UPDATE bookings
                  SET payment_status = 'paid',
                      estado = 'COMPLETADA',
                      completed_at = COALESCE(completed_at, NOW())
                WHERE id = $1 AND salon_id = $2 AND payment_status IS DISTINCT FROM 'paid'`,
              [bookingId, salonId]
            );
            booking.estado = 'COMPLETADA';
            booking.payment_status = 'paid';
            const constancia = nuevaConstancia(salonId);
            const idempotencyKey = `booking-${bookingId}-pay-at-salon`;
            const descripcion = `Cita ${String(booking.service_name || '').trim() || 'Servicio'} marcada como pagada en el salón`;
            const requestHash = crypto
              .createHash('sha256')
              .update(JSON.stringify({ booking_id: bookingId, salon_id: salonId, metodo_pago: metodoPago, monto }))
              .digest('hex');
            const mov = await client.query(
              `INSERT INTO caja_movimientos
                 (tenant_id, salon_id, tipo, concepto, descripcion, monto, metodo_pago,
                  persona_id, booking_id, constancia_ref, registrado_por, fecha_movimiento,
                  idempotency_key, request_hash)
               VALUES ($1, $2, 'INGRESO', 'SERVICIO', $3, $4, $5, $6, $7, $8, $9, NOW(), $10, $11)
               ON CONFLICT (tenant_id, salon_id, idempotency_key)
                 WHERE idempotency_key IS NOT NULL DO NOTHING
               RETURNING id, tipo, concepto, monto, metodo_pago, constancia_ref, fecha_movimiento`,
              [
                salon.tenant_id, salonId, descripcion, monto, metodoPago,
                providerId, bookingId, constancia, req.user.id,
                idempotencyKey, requestHash,
              ]
            );
            if (mov.rows[0]) movimientos.push({ ...mov.rows[0], monto: Number(mov.rows[0].monto) });
          }
        }

        return {
          status: 201,
          body: {
            success: true,
            message: cobrarAhora
              ? 'Servicio registrado y cobrado en el salón.'
              : 'Servicio registrado. Queda pendiente de cobro en el salón.',
            booking_id: generatedIds[0],
            scheduled_at: newStart.toISOString(),
            scheduled_end: newEnd.toISOString(),
            bookings: createdBookings,
            cobrado: cobrarAhora,
            movimientos,
          },
        };
      });

      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('❌ ERROR createWalkInBooking:', { message: error.message, code: error.code });
      return res.status(500).json({ success: false, error: 'No se pudo registrar el servicio sin cita.' });
    }
  }

  // ── Salón: configuración de servicios por profesional (app del salón) ──────
  async function getServiceProfessionals(req, res) {
    try {
      const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
      if (!salonId) return res.status(400).json({ success: false, error: 'salon_id inválido' });

      const result = await conSistema(async (client) => {
        const salonRes = await client.query(
          'SELECT id, business_profile_id FROM salones WHERE id = $1',
          [salonId]
        );
        const salon = salonRes.rows[0];
        if (!salon) return { status: 404, body: { success: false, error: 'Salón no encontrado.' } };

        const profesionales = await cargarProfesionalesElegibles(client, salonId);

        const svcRes = await client.query(
          `SELECT id, name, price, duration_minutes
             FROM services
            WHERE is_active = true
              AND (salon_id = $1 OR (salon_id IS NULL AND business_profile_id = $2))
            ORDER BY name`,
          [salonId, salon.business_profile_id]
        );
        const mapRes = await client.query(
          'SELECT professional_id, service_id, activo FROM salon_service_professionals WHERE salon_id = $1',
          [salonId]
        );
        const porProfesional = new Map();
        for (const row of mapRes.rows || []) {
          const key = Number(row.professional_id);
          if (!porProfesional.has(key)) porProfesional.set(key, { total: 0, activos: [] });
          const acc = porProfesional.get(key);
          acc.total += 1;
          if (row.activo !== false) acc.activos.push(String(row.service_id));
        }

        return {
          status: 200,
          body: {
            success: true,
            professionals: profesionales.map((p) => {
              const acc = porProfesional.get(p.id) || { total: 0, activos: [] };
              return {
                ...p,
                configurado: acc.total > 0,
                service_ids: acc.total > 0 ? acc.activos : [...(svcRes.rows || []).map((s) => String(s.id))],
              };
            }),
            services: (svcRes.rows || []).map((s) => ({
              id: String(s.id),
              name: s.name,
              price: Number(s.price),
              duration_minutes: Number(s.duration_minutes),
            })),
          },
        };
      });

      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('❌ ERROR getServiceProfessionals:', error.message);
      return res.status(500).json({ success: false, error: 'No se pudo cargar la configuración de servicios.' });
    }
  }

  async function putProfessionalServices(req, res) {
    try {
      const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
      if (!salonId) return res.status(400).json({ success: false, error: 'salon_id inválido' });
      const body = req.body || {};
      const professionalId = enteroPositivo(body.professional_id);
      if (!professionalId) {
        return res.status(400).json({ success: false, error: 'professional_id inválido' });
      }
      const rawServices = Array.isArray(body.service_ids) ? body.service_ids : [];
      const serviceIds = dedupeServiceIds(rawServices);
      if (serviceIds.some((id) => !UUID_RE.test(id))) {
        return res.status(400).json({ success: false, error: 'service_ids contiene identificadores inválidos.' });
      }

      const result = await conSistema(async (client) => {
        const salonRes = await client.query(
          'SELECT id, business_profile_id, id_dueno FROM salones WHERE id = $1',
          [salonId]
        );
        const salon = salonRes.rows[0];
        if (!salon) return { status: 404, body: { success: false, error: 'Salón no encontrado.' } };

        // El profesional debe pertenecer al salón (miembro ACTIVO o dueño).
        const pertenece = await client.query(
          `SELECT 1 FROM (
             SELECT CAST($1 AS integer) AS professional_id,
                    CAST($2 AS text) AS business_profile_id,
                    CAST($3 AS integer) AS id_dueno
           ) q
           WHERE q.professional_id = q.id_dueno
              OR (q.business_profile_id IS NOT NULL AND EXISTS (
                    SELECT 1 FROM memberships m
                     WHERE m.business_profile_id = q.business_profile_id
                       AND m.user_id = q.professional_id
                       AND m.status = 'ACTIVE'))`,
          [professionalId, salon.business_profile_id, salon.id_dueno]
        );
        if (!pertenece.rows.length) {
          return { status: 403, body: { success: false, error: 'El profesional no pertenece a este salón.' } };
        }

        if (serviceIds.length > 0) {
          const validos = await client.query(
            `SELECT id FROM services
              WHERE id = ANY($1::uuid[]) AND is_active = true
                AND (salon_id = $2 OR (salon_id IS NULL AND business_profile_id = $3))`,
            [serviceIds, salonId, salon.business_profile_id]
          );
          const faltan = missingServiceIds(serviceIds, validos.rows || []);
          if (faltan.length > 0) {
            return {
              status: 400,
              body: { success: false, error: 'Uno o más servicios no pertenecen a este salón.', missing_service_ids: faltan },
            };
          }
        }

        // Reemplaza la configuración del profesional (una sola asignación por
        // servicio: las filas del mismo salón para ese profesional son suyas).
        await client.query(
          'DELETE FROM salon_service_professionals WHERE salon_id = $1 AND professional_id = $2',
          [salonId, professionalId]
        );
        for (const serviceId of serviceIds) {
          await client.query(
            `INSERT INTO salon_service_professionals (salon_id, professional_id, service_id, activo)
             VALUES ($1, $2, $3, true)
             ON CONFLICT (salon_id, professional_id, service_id)
               DO UPDATE SET activo = true, updated_at = NOW()`,
            [salonId, professionalId, serviceId]
          );
        }

        return {
          status: 200,
          body: { success: true, professional_id: professionalId, service_ids: serviceIds },
        };
      });

      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('❌ ERROR putProfessionalServices:', error.message);
      return res.status(500).json({ success: false, error: 'No se pudo guardar la configuración de servicios.' });
    }
  }

  // ── D8 · D11 · Acciones sobre las citas propias del trabajador del salón ────
  // Cancelar (solo si NO está cobrada): la estilista cancela su cita; el
  // dueño/admin/recepción puede cancelar cualquiera por esta vía también.
  async function cancelMySalonBooking(req, res) {
    try {
      const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
      const bookingId = String(req.params.bookingId ?? req.params.id ?? '').trim();
      if (!salonId) return res.status(400).json({ success: false, error: 'salon_id inválido' });
      if (!UUID_RE.test(bookingId)) return res.status(400).json({ success: false, error: 'Identificador de cita inválido' });

      let notifCita = null;
      const result = await conSistema(async (client) => {
        const bRes = await client.query(
          `SELECT b.id, b.provider_id, b.estado, b.payment_mode, b.payment_status,
                  b.client_id, b.scheduled_at, s.name AS service_name,
                  uc.email AS client_email, uc.nombre AS client_nombre,
                  sal.business_profile_id
             FROM bookings b
             LEFT JOIN services s ON s.id = b.service_id
             LEFT JOIN usuarios uc ON uc.id = b.client_id
             JOIN salones sal ON sal.id = b.salon_id
            WHERE b.id = $1 AND b.salon_id = $2`,
          [bookingId, salonId]
        );
        const booking = bRes.rows[0];
        if (!booking) {
          return { status: 404, body: { success: false, code: 'BOOKING_NOT_FOUND', error: 'Cita no encontrada en este salón.' } };
        }
        if (!esAdminDeSalon(req) && String(booking.provider_id) !== String(req.user.id)) {
          return { status: 403, body: { success: false, code: 'BOOKING_NOT_OWN', error: 'Solo puedes cancelar las citas asignadas a ti.' } };
        }
        const estado = String(booking.estado || '').toUpperCase();
        if (estado === 'CANCELADA' || estado === 'CANCELLED') {
          return { status: 200, body: { success: true, booking_id: bookingId, estado: 'CANCELADA', ya_cancelada: true } };
        }
        if (estado === 'NO_ASISTIO') {
          return { status: 409, body: { success: false, code: 'BOOKING_NO_SHOW', error: 'La cita está marcada como no asistió.' } };
        }
        if (estado === 'COMPLETADA' || estado === 'COMPLETED') {
          return { status: 409, body: { success: false, code: 'BOOKING_ALREADY_COMPLETED', error: 'La cita ya fue completada y no se puede cancelar.' } };
        }
        if (String(booking.payment_status || '') === 'paid') {
          return {
            status: 409,
            body: {
              success: false,
              code: 'BOOKING_ALREADY_PAID',
              error: 'La cita ya está cobrada. Pide a administración que la cancele y registre la devolución del efectivo.',
            },
          };
        }
        const upd = await client.query(
          `UPDATE bookings
              SET estado = 'CANCELADA', cancelado_por = 'PRESTADOR', cancelado_at = NOW()
            WHERE id = $1 AND salon_id = $2
              AND estado::text NOT IN ('CANCELADA', 'CANCELLED', 'NO_ASISTIO', 'COMPLETADA', 'COMPLETED')
            RETURNING id, estado, cancelado_at`,
          [bookingId, salonId]
        );
        if (!upd.rows.length) {
          return { status: 200, body: { success: true, booking_id: bookingId, estado: 'CANCELADA', ya_cancelada: true } };
        }
        notifCita = booking;
        return {
          status: 200,
          body: { success: true, booking_id: bookingId, estado: 'CANCELADA', cancelado_at: upd.rows[0].cancelado_at },
        };
      });

      // Fase 4 · D10.2: aviso de cancelación a la clienta registrada, la
      // prestadora y la administración del salón (best-effort).
      if (result.status === 200 && result.body && result.body.success && !result.body.ya_cancelada && notifCita) {
        try {
          await salonNotifications.notificarCancelacionCita({
          salonId,
          businessProfileId: notifCita.business_profile_id,
          providerId: notifCita.provider_id,
          clientId: notifCita.client_id,
          clientEmail: notifCita.client_email,
          servicio: notifCita.service_name,
          scheduledAt: notifCita.scheduled_at,
          canceladaPor: esAdminDeSalon(req) ? 'administración del salón' : 'la profesional',
          actorId: req.user.id,
          bookingId,
        });
        } catch (_) { /* aviso best-effort */ }
      }

      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('❌ ERROR cancelMySalonBooking:', error.message);
      return res.status(500).json({ success: false, error: 'No se pudo cancelar la cita.' });
    }
  }

  // Marcar “no asistió”: libera el bloque de tiempo (NO_ASISTIO no bloquea) y
  // avisa si la cita está pagada (requiere decisión de devolución en caja).
  async function markSalonBookingNoShow(req, res) {
    try {
      const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
      const bookingId = String(req.params.bookingId ?? req.params.id ?? '').trim();
      if (!salonId) return res.status(400).json({ success: false, error: 'salon_id inválido' });
      if (!UUID_RE.test(bookingId)) return res.status(400).json({ success: false, error: 'Identificador de cita inválido' });

      const result = await conSistema(async (client) => {
        const bRes = await client.query(
          `SELECT b.id, b.provider_id, b.estado, b.payment_status, b.scheduled_at,
                  (b.scheduled_at <= NOW()) AS ya_empezo
             FROM bookings b
            WHERE b.id = $1 AND b.salon_id = $2`,
          [bookingId, salonId]
        );
        const booking = bRes.rows[0];
        if (!booking) {
          return { status: 404, body: { success: false, code: 'BOOKING_NOT_FOUND', error: 'Cita no encontrada en este salón.' } };
        }
        if (!esAdminDeSalon(req) && String(booking.provider_id) !== String(req.user.id)) {
          return { status: 403, body: { success: false, code: 'BOOKING_NOT_OWN', error: 'Solo puedes marcar como no asistió las citas asignadas a ti.' } };
        }
        const estado = String(booking.estado || '').toUpperCase();
        const pagada = String(booking.payment_status || '') === 'paid';
        if (estado === 'NO_ASISTIO') {
          return {
            status: 200,
            body: { success: true, booking_id: bookingId, estado: 'NO_ASISTIO', ya_marcada: true, pagada, requiere_devolucion: pagada },
          };
        }
        if (estado === 'CANCELADA' || estado === 'CANCELLED') {
          return { status: 409, body: { success: false, code: 'BOOKING_CANCELLED', error: 'La cita está cancelada.' } };
        }
        if (estado === 'COMPLETADA' || estado === 'COMPLETED') {
          return { status: 409, body: { success: false, code: 'BOOKING_ALREADY_COMPLETED', error: 'La cita ya está completada.' } };
        }
        if (!booking.ya_empezo) {
          return {
            status: 409,
            body: { success: false, code: 'BOOKING_NOT_STARTED', error: 'Solo puedes marcarla como no asistió cuando ya pasó la hora de la cita.' },
          };
        }
        const upd = await client.query(
          `UPDATE bookings
              SET estado = 'NO_ASISTIO'
            WHERE id = $1 AND salon_id = $2
              AND estado::text NOT IN ('CANCELADA', 'CANCELLED', 'NO_ASISTIO', 'COMPLETADA', 'COMPLETED')
            RETURNING id, estado, payment_status`,
          [bookingId, salonId]
        );
        const pagadaAhora = upd.rows[0] ? String(upd.rows[0].payment_status || '') === 'paid' : pagada;
        return {
          status: 200,
          body: {
            success: true,
            booking_id: bookingId,
            estado: 'NO_ASISTIO',
            pagada: pagadaAhora,
            requiere_devolucion: pagadaAhora,
            puede_devolver: esAdminDeSalon(req),
          },
        };
      });

      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('❌ ERROR markSalonBookingNoShow:', error.message);
      return res.status(500).json({ success: false, error: 'No se pudo marcar la cita como no asistió.' });
    }
  }

  // Devolución en caja (D11.3 · D12): SIEMPRE el 100% de lo cobrado en caja por
  // esa cita. Registra GASTO/DEVOLUCION enlazado al booking (idempotente) y
  // marca la cita como payment_status='refunded'. Solo dueño/admin/recepción.
  async function refundSalonBooking(req, res) {
    try {
      const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
      const bookingId = String(req.params.bookingId ?? req.params.id ?? '').trim();
      if (!salonId) return res.status(400).json({ success: false, error: 'salon_id inválido' });
      if (!UUID_RE.test(bookingId)) return res.status(400).json({ success: false, error: 'Identificador de cita inválido' });

      const result = await conSistema(async (client) => {
        const bRes = await client.query(
          `SELECT b.id, b.provider_id, b.payment_mode, b.payment_status, b.estado,
                  s.name AS service_name
             FROM bookings b
             LEFT JOIN services s ON s.id = b.service_id
            WHERE b.id = $1 AND b.salon_id = $2`,
          [bookingId, salonId]
        );
        const booking = bRes.rows[0];
        if (!booking) {
          return { status: 404, body: { success: false, code: 'BOOKING_NOT_FOUND', error: 'Cita no encontrada en este salón.' } };
        }
        if (String(booking.payment_mode || '') !== 'AT_SALON') {
          return { status: 409, body: { success: false, code: 'BOOKING_NOT_AT_SALON', error: 'Esta cita no se cobra en el salón.' } };
        }
        if (String(booking.payment_status || '') === 'refunded') {
          return { status: 200, body: { success: true, booking_id: bookingId, payment_status: 'refunded', ya_devuelta: true } };
        }
        if (String(booking.payment_status || '') !== 'paid') {
          return { status: 409, body: { success: false, code: 'BOOKING_NOT_PAID', error: 'Solo se puede devolver el dinero de una cita cobrada.' } };
        }

        const ingresoRes = await client.query(
          `SELECT id, tenant_id, monto, metodo_pago, constancia_ref
             FROM caja_movimientos
            WHERE booking_id = $1 AND salon_id = $2
              AND tipo = 'INGRESO' AND concepto = 'SERVICIO'
            ORDER BY fecha_movimiento ASC
            LIMIT 1`,
          [bookingId, salonId]
        );
        const ingreso = ingresoRes.rows[0];
        if (!ingreso) {
          return {
            status: 409,
            body: {
              success: false,
              code: 'BOOKING_PAYMENT_WITHOUT_CAJA',
              error: 'La cita figura pagada pero no tiene ingreso registrado en Caja; corrige la caja antes de devolver.',
            },
          };
        }

        const monto = Number(ingreso.monto);
        const idempotencyKey = `booking-${bookingId}-refund`;
        const descripcion = `Devolución total de la cita ${String(booking.service_name || '').trim() || 'Servicio'} (cobro en el salón)`;
        const requestHash = crypto
          .createHash('sha256')
          .update(JSON.stringify({ booking_id: bookingId, salon_id: salonId, monto, tipo: 'DEVOLUCION' }))
          .digest('hex');

        try {
          const mov = await client.query(
            `INSERT INTO caja_movimientos
               (tenant_id, salon_id, tipo, concepto, descripcion, monto, metodo_pago,
                persona_id, booking_id, constancia_ref, registrado_por, fecha_movimiento,
                idempotency_key, request_hash)
             VALUES ($1, $2, 'GASTO', 'DEVOLUCION', $3, $4, $5, $6, $7, $8, $9, NOW(), $10, $11)
             ON CONFLICT (tenant_id, salon_id, idempotency_key)
               WHERE idempotency_key IS NOT NULL DO NOTHING
             RETURNING id, tipo, concepto, monto, metodo_pago, constancia_ref, fecha_movimiento`,
            [
              ingreso.tenant_id, salonId, descripcion, monto, ingreso.metodo_pago || 'EFECTIVO',
              booking.provider_id || null, bookingId, nuevaConstancia(salonId), req.user.id,
              idempotencyKey, requestHash,
            ]
          );

          const upd = await client.query(
            `UPDATE bookings
                SET payment_status = 'refunded',
                    devuelto_en = COALESCE(devuelto_en, NOW()),
                    devuelto_por = COALESCE(devuelto_por, $3)
              WHERE id = $1 AND salon_id = $2
              RETURNING id, payment_status, devuelto_en`,
            [bookingId, salonId, req.user.id]
          );

          const movimiento = mov.rows[0] ? { ...mov.rows[0], monto: Number(mov.rows[0].monto) } : null;
          return {
            status: 200,
            body: {
              success: true,
              booking_id: bookingId,
              payment_status: 'refunded',
              monto,
              devuelto_en: upd.rows[0] ? upd.rows[0].devuelto_en : null,
              movimiento,
            },
          };
        } catch (err) {
          if (err && (err.code === '23514' || err.code === '42703')) {
            return {
              status: 500,
              body: {
                success: false,
                code: 'REFUND_SCHEMA_PENDING',
                error: 'Falta aplicar la migración de devoluciones en Caja (concepto DEVOLUCION).',
              },
            };
          }
          throw err;
        }
      });

      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('❌ ERROR refundSalonBooking:', error.message);
      return res.status(500).json({ success: false, error: 'No se pudo registrar la devolución en caja.' });
    }
  }

  // ═══ Fase A · D13 — Itinerario multi-profesional (encadenado automático) ═══

  async function cargarOcupados(client, { salonId, proIds, dayStart, dayEndExclusive }) {
    const map = new Map();
    if (!proIds || proIds.length === 0) return map;
    const res = await client.query(
      `SELECT b.provider_id, b.scheduled_at, COALESCE(s.duration_minutes, 60) AS duration_minutes
         FROM bookings b
         LEFT JOIN services s ON s.id = b.service_id
        WHERE b.provider_id = ANY($1::int[])
          AND b.salon_id = $2
          AND b.estado::text NOT IN (${NO_BLOQUEAN_SQL})
          AND b.scheduled_at >= $3
          AND b.scheduled_at < $4`,
      [proIds, salonId, dayStart, dayEndExclusive]
    );
    for (const row of res.rows || []) {
      const inicio = new Date(row.scheduled_at).getTime();
      const fin = inicio + Number(row.duration_minutes || 60) * 60000;
      const pid = Number(row.provider_id);
      if (!map.has(pid)) map.set(pid, []);
      map.get(pid).push({ startMs: inicio, endMs: fin });
    }
    return map;
  }

  function ventanaProfesional(proId, datos) {
    const { salon, workerSched, profSched, localDate, dayStartMs } = datos;
    let base;
    if (workerSched.has(proId)) {
      base = diaScheduleDesdeHorario(workerSched.get(proId), localDate);
    } else if (salon.horario_atencion) {
      base = diaScheduleDesdeHorario(salon.horario_atencion, localDate);
    } else {
      const p = profSched.get(proId) || {};
      base = getColombiaSchedule({
        date: localDate,
        weeklySchedule: p.weekly_schedule,
        activeStartHour: p.active_start_hour,
        activeEndHour: p.active_end_hour,
      });
    }
    const inter = intersectColombiaSchedules(base, salon.horario_atencion, localDate);
    if (!inter || !inter.isActive) return [];
    const startMs = dayStartMs + Number(inter.startHour) * 3600000;
    const endMs = dayStartMs + Number(inter.endHour) * 3600000;
    return endMs > startMs ? [{ startMs, endMs }] : [];
  }

  async function cargarContextoItinerario(client, { salonId, itemsRaw, audience }) {
    const norm = normalizarItemsItinerario(itemsRaw);
    if (!norm.ok) {
      return { error: { status: 400, body: { success: false, code: 'ITINERARY_INVALID', error: norm.error } } };
    }
    const items = norm.items;

    const salonRes = await client.query(
      `SELECT s.id, s.id_dueno, s.nombre_salon, s.direccion, s.ciudad, s.business_profile_id,
              s.horario_atencion, s.location_enabled, s.location_public,
              bp.provider_id AS bp_provider_id,
              UPPER(COALESCE(NULLIF(bp.saas_plan, ''), NULLIF(s.plan_saas, ''), 'FREEMIUM')) AS plan_saas
         FROM salones s
         LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
        WHERE s.id = $1`,
      [salonId]
    );
    const salon = salonRes.rows[0];
    if (!salon) {
      return { error: { status: 404, body: { success: false, code: 'BOOKING_SALON_NOT_FOUND', error: 'La sede no existe.' } } };
    }
    if (audience === 'client' && !salonVisibleEnMarketplace(salon)) {
      return { error: { status: 404, body: { success: false, code: 'SALON_NOT_PUBLIC', error: 'No encontramos el prestador seleccionado.' } } };
    }

    const svcIds = items.map((i) => i.serviceId);
    const svcRes = await client.query(
      `SELECT id, provider_id, business_profile_id, salon_id, name, price, duration_minutes, category
         FROM services
        WHERE id = ANY($1::uuid[])
          AND is_active = true
          AND (salon_id = $2 OR (salon_id IS NULL AND business_profile_id = $3))`,
      [svcIds, salonId, salon.business_profile_id]
    );
    const services = svcRes.rows || [];
    const faltantes = missingServiceIds(svcIds, services);
    if (faltantes.length > 0) {
      return {
        error: {
          status: 404,
          body: { success: false, code: 'SERVICES_NOT_FOUND', error: 'Uno o más servicios no fueron encontrados', missing_service_ids: faltantes },
        },
      };
    }
    if (services.some((s) => s.business_profile_id && salon.business_profile_id
      && String(s.business_profile_id) !== String(salon.business_profile_id))) {
      return { error: { status: 400, body: { success: false, code: 'BOOKING_SCOPE_MISMATCH', error: 'El servicio no pertenece a la sede seleccionada.' } } };
    }
    const porId = new Map(services.map((s) => [String(s.id), s]));

    const elegibles = await cargarProfesionalesElegibles(client, salonId);
    const nombrePorId = new Map(elegibles.map((p) => [Number(p.id), p.nombre]));
    const mapRes = await client.query(
      `SELECT service_id, professional_id, activo
         FROM salon_service_professionals
        WHERE salon_id = $1 AND service_id = ANY($2::uuid[])`,
      [salonId, svcIds]
    );
    const mapeados = new Map();
    for (const row of mapRes.rows || []) {
      if (row.activo === false) continue;
      const k = String(row.service_id);
      if (!mapeados.has(k)) mapeados.set(k, new Set());
      mapeados.get(k).add(Number(row.professional_id));
    }

    const resueltos = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const svc = porId.get(String(it.serviceId));
      const durationMinutes = Math.max(parseInt(svc.duration_minutes, 10) || 60, 5);
      const setMapeo = mapeados.get(String(svc.id));
      const permitidos = setMapeo && setMapeo.size > 0
        ? [...setMapeo].filter((id) => nombrePorId.has(id))
        : [...nombrePorId.keys()];
      if (it.requestedProfessionalId != null) {
        const pid = it.requestedProfessionalId;
        if (!nombrePorId.has(pid)) {
          return {
            error: {
              status: 403,
              body: {
                success: false, code: 'BOOKING_PROFESSIONAL_NOT_IN_SALON',
                error: 'El profesional seleccionado no pertenece a este salón o no está habilitado.',
                item_idx: i, service_id: String(svc.id), professional_id: pid,
              },
            },
          };
        }
        if (setMapeo && setMapeo.size > 0 && !setMapeo.has(pid)) {
          return {
            error: {
              status: 403,
              body: {
                success: false, code: 'BOOKING_SERVICE_NOT_FOR_PROFESSIONAL',
                error: 'El profesional seleccionado no presta uno de los servicios elegidos.',
                item_idx: i, service_id: String(svc.id), professional_id: pid,
              },
            },
          };
        }
        resueltos.push({ index: i, service: svc, durationMinutes, requestedProfessionalId: pid, candidates: [pid] });
      } else {
        if (permitidos.length === 0) {
          return {
            error: {
              status: 409,
              body: {
                success: false, code: 'ITINERARY_SLOT_UNAVAILABLE',
                error: `Ningún profesional habilitado presta el servicio ${svc.name}.`,
                item_idx: i, service_id: String(svc.id), service_name: svc.name,
                professional_id: null, professional_name: null, reason: 'SIN_PROFESIONAL',
              },
            },
          };
        }
        resueltos.push({
          index: i, service: svc, durationMinutes,
          requestedProfessionalId: null,
          candidates: permitidos.slice().sort((a, b) => a - b),
        });
      }
    }

    const allProIds = [...new Set(resueltos.flatMap((r) => r.candidates))];
    const workerRes = await client.query(
      'SELECT user_id, weekly_schedule FROM salon_worker_horarios WHERE salon_id = $1 AND user_id = ANY($2::int[])',
      [salonId, allProIds]
    );
    const workerSched = new Map((workerRes.rows || []).map((r) => [Number(r.user_id), r.weekly_schedule]));
    const profRes = await client.query(
      'SELECT id, weekly_schedule, active_start_hour, active_end_hour FROM perfiles_prestador WHERE id = ANY($1::int[])',
      [allProIds]
    );
    const profSched = new Map((profRes.rows || []).map((r) => [Number(r.id), r]));

    return { ok: true, salon, items: resueltos, profNames: nombrePorId, workerSched, profSched, allProIds };
  }

  function planearConContexto(ctx, { localDate, dayStartMs, desdeMs, ocupados, now = Date.now() }) {
    let cursor = Number(desdeMs) || 0;
    if (cursor <= now) cursor = now + 60000;
    const plan = [];
    const extra = new Map();
    for (let i = 0; i < ctx.items.length; i++) {
      const item = ctx.items[i];
      let encontrado = null;
      let motivo = 'SIN_AGENDA';
      for (const pid of item.candidates) {
        const windows = ventanaProfesional(pid, {
          salon: ctx.salon, workerSched: ctx.workerSched, profSched: ctx.profSched, localDate, dayStartMs,
        });
        if (!windows.length) {
          if (motivo !== 'SIN_HUECO') motivo = 'SIN_AGENDA';
          continue;
        }
        const busy = [...(ocupados.get(pid) || []), ...(extra.get(pid) || [])];
        const hueco = encontrarHueco({ durationMinutes: item.durationMinutes, windows, busy, desdeMs: cursor });
        if (hueco) {
          encontrado = { professionalId: pid, professionalName: ctx.profNames.get(pid) || 'Profesional', ...hueco };
          break;
        }
        motivo = 'SIN_HUECO';
      }
      if (!encontrado) {
        const esAuto = item.requestedProfessionalId == null;
        const nombre = esAuto ? null : (ctx.profNames.get(item.requestedProfessionalId) || 'El profesional');
        const mensaje = esAuto
          ? (motivo === 'SIN_AGENDA'
            ? `Ningún profesional de este salón tiene horario ese día para ${item.service.name}.`
            : `Ningún profesional tiene un hueco a esa hora para ${item.service.name} (agenda ocupada o no alcanza antes del cierre del salón).`)
          : (motivo === 'SIN_AGENDA'
            ? `${nombre} no tiene horario disponible ese día para ${item.service.name}.`
            : `No hay hueco para ${item.service.name} con ${nombre} a partir de esa hora (agenda ocupada o no alcanza antes del cierre del salón).`);
        return {
          ok: false,
          error: {
            status: 409,
            body: {
              success: false, code: 'ITINERARY_SLOT_UNAVAILABLE', error: mensaje,
              item_idx: item.index, service_id: String(item.service.id), service_name: item.service.name,
              professional_id: item.requestedProfessionalId, professional_name: nombre, reason: motivo,
            },
          },
        };
      }
      if (!extra.has(encontrado.professionalId)) extra.set(encontrado.professionalId, []);
      extra.get(encontrado.professionalId).push({ startMs: encontrado.startMs, endMs: encontrado.endMs });
      plan.push({ item, ...encontrado });
      cursor = encontrado.endMs;
    }
    return { ok: true, plan };
  }

  async function getItineraryAvailability(req, res) {
    try {
      const salonId = enteroPositivo(req.params.salonId);
      if (!salonId) return res.status(400).json({ success: false, error: 'salon_id inválido' });
      const date = String((req.query && req.query.date) || '').trim();
      const range = date ? getColombiaDayRange(`${date}T12:00:00.000Z`) : null;
      if (!range || range.localDate !== date) {
        return res.status(400).json({ success: false, code: 'BOOKING_DATE_INVALID', error: 'date debe tener formato YYYY-MM-DD.' });
      }
      let rawItems = req.query.items;
      if (typeof rawItems === 'string') {
        try { rawItems = JSON.parse(rawItems); } catch (_) { rawItems = null; }
      }
      const localDate = range.localDate;
      const dayStartMs = new Date(`${localDate}T00:00:00-05:00`).getTime();

      const result = await conSistema(async (client) => {
        const ctx = await cargarContextoItinerario(client, { salonId, itemsRaw: rawItems, audience: req.appAudience });
        if (ctx.error) return ctx.error;
        const ocupados = await cargarOcupados(client, {
          salonId, proIds: ctx.allProIds, dayStart: range.start, dayEndExclusive: range.endExclusive,
        });
        const first = ctx.items[0];
        const ventanasFirst = first.candidates.flatMap((pid) => ventanaProfesional(pid, {
          salon: ctx.salon, workerSched: ctx.workerSched, profSched: ctx.profSched, localDate, dayStartMs,
        }));
        if (!ventanasFirst.length) {
          return {
            status: 200,
            body: {
              success: true, date: localDate, starts: [],
              failure: {
                success: false, code: 'ITINERARY_SLOT_UNAVAILABLE', reason: 'SIN_AGENDA',
                error: `No hay horario disponible ese día para ${first.service.name}.`,
                item_idx: 0, service_id: String(first.service.id), service_name: first.service.name,
                professional_id: first.requestedProfessionalId,
              },
            },
          };
        }
        const minStart = Math.min(...ventanasFirst.map((w) => w.startMs));
        const maxEnd = Math.max(...ventanasFirst.map((w) => w.endMs));
        const paso = 15 * 60000;
        const ahora = Date.now();
        let t = Math.max(minStart, ahora + 60000 - minStart > 0
          ? minStart + Math.ceil((ahora + 60000 - minStart) / paso) * paso
          : minStart);
        const starts = [];
        for (; t + first.durationMinutes * 60000 <= maxEnd && starts.length < 48; t += paso) {
          const r = planearConContexto(ctx, { localDate, dayStartMs, desdeMs: t, ocupados, now: ahora });
          if (r.ok) {
            starts.push({
              scheduled_at: new Date(r.plan[0].startMs).toISOString(),
              ends_at: new Date(r.plan[r.plan.length - 1].endMs).toISOString(),
              itinerary: r.plan.map((p) => ({
                service_id: String(p.item.service.id),
                service_name: p.item.service.name,
                professional_id: p.professionalId,
                professional_name: p.professionalName,
                scheduled_at: new Date(p.startMs).toISOString(),
                ends_at: new Date(p.endMs).toISOString(),
                duration_minutes: p.item.durationMinutes,
              })),
            });
          }
        }
        let failure = null;
        if (starts.length === 0) {
          const diag = planearConContexto(ctx, { localDate, dayStartMs, desdeMs: Math.max(minStart, ahora + 60000), ocupados, now: ahora });
          failure = diag.ok ? null : diag.error.body;
        }
        return { status: 200, body: { success: true, date: localDate, starts, failure } };
      });
      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('❌ ERROR getItineraryAvailability:', error.message);
      return res.status(500).json({ success: false, error: 'No se pudo calcular la disponibilidad del itinerario.' });
    }
  }

  async function createSalonItineraryBooking(req, res) {
    try {
      const clientId = req.user.id;
      const body = req.body || {};
      const salonId = enteroPositivo(body.salon_id ?? body.salonId);
      if (!salonId) return res.status(400).json({ success: false, code: 'BOOKING_SALON_INVALID', error: 'salon_id inválido' });
      if (!body.scheduled_at) {
        return res.status(400).json({ success: false, code: 'BOOKING_FIELDS_MISSING', error: 'Falta scheduled_at (hora de inicio del primer servicio).' });
      }
      const newStart = new Date(body.scheduled_at);
      if (Number.isNaN(newStart.getTime())) {
        return res.status(400).json({ success: false, code: 'BOOKING_DATETIME_INVALID', error: 'Fecha de reserva inválida.' });
      }
      const bookingDay = getColombiaDayRange(newStart);
      if (!bookingDay) {
        return res.status(400).json({ success: false, code: 'BOOKING_DATETIME_INVALID', error: 'Fecha de reserva inválida.' });
      }
      if (newStart.getTime() <= Date.now()) {
        return res.status(400).json({ success: false, code: 'BOOKING_DATETIME_PAST', error: 'Selecciona una fecha y hora futura.' });
      }
      const localDate = bookingDay.localDate;
      const dayStartMs = new Date(`${localDate}T00:00:00-05:00`).getTime();

      const result = await conSistema(async (client) => {
        const ctx = await cargarContextoItinerario(client, { salonId, itemsRaw: body.items, audience: req.appAudience });
        if (ctx.error) return ctx.error;
        for (const pid of [...ctx.allProIds].sort((a, b) => a - b)) {
          await client.query('SELECT pg_advisory_xact_lock($1, hashtext($2))', [pid, localDate]);
        }
        const ocupados = await cargarOcupados(client, {
          salonId, proIds: ctx.allProIds, dayStart: bookingDay.start, dayEndExclusive: bookingDay.endExclusive,
        });
        const planRes = planearConContexto(ctx, {
          localDate, dayStartMs, desdeMs: newStart.getTime(), ocupados, now: Date.now(),
        });
        if (!planRes.ok) return planRes.error;
        const plan = planRes.plan;

        // Idempotencia por doble toque (mismo inicio, mismo cliente, últimos 2 min).
        const dupRes = await client.query(
          `SELECT b.id
             FROM bookings b
            WHERE b.client_id = $1 AND b.salon_id = $2
              AND b.scheduled_at = $3 AND b.payment_mode = 'AT_SALON'
              AND b.estado::text NOT IN ('CANCELADA', 'CANCELLED', 'NO_ASISTIO')
              AND COALESCE(b.productos_adicionales->>'is_primary', 'true') = 'true'
              AND b.productos_adicionales->>'group_id' IS NOT NULL
              AND b.created_at > now() - interval '2 minutes'
            LIMIT 1`,
          [clientId, salonId, new Date(plan[0].startMs)]
        );
        if (dupRes.rows.length > 0) {
          return { status: 200, body: { success: true, booking_id: dupRes.rows[0].id, idempotente: true } };
        }

        const fiscalId = Number(ctx.salon.bp_provider_id || ctx.salon.id_dueno || plan[0].professionalId);
        const fiscalRes = await client.query('SELECT responsable_iva, tarifa_iva FROM usuarios WHERE id = $1', [fiscalId]);
        const responsableIva = fiscalRes.rows.length > 0 && fiscalRes.rows[0].responsable_iva === true;
        const tarifaIvaAplicada = responsableIva ? Number(fiscalRes.rows[0].tarifa_iva ?? 0.19) : 0;

        const pin = crypto.randomInt(1000, 10000).toString();
        const ids = plan.map(() => crypto.randomUUID());
        const primaryId = ids[0];
        const direccionSalon = [ctx.salon.direccion, ctx.salon.ciudad].filter(Boolean).join(', ') || null;
        const origin = bookingOriginForAudience(req.appAudience);
        const created = [];
        let total = 0;
        for (let i = 0; i < plan.length; i++) {
          const paso = plan[i];
          const id = ids[i];
          const svc = paso.item.service;
          const metadata = {
            products: [],
            booking_origin: origin,
            payment_mode: 'AT_SALON',
            group_id: primaryId,
            linked_booking_ids: ids.filter((x) => x !== id),
            is_primary: i === 0,
            primary_booking_id: primaryId,
            group_position: i,
          };
          const svcPrice = parseFloat(svc.price);
          const svcIva = discriminarIva(svcPrice, tarifaIvaAplicada);
          const ins = await client.query(
            `INSERT INTO bookings
               (id, client_id, provider_id, service_id, business_profile_id, salon_id, scheduled_at,
                valor_bruto, tarifa_reserva, subtotal_base, iva_valor, tarifa_iva_aplicada,
                service_address, notes, estado, payment_status, payment_mode, pin_verificacion,
                productos_adicionales)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, $9, $10, $11, $12, $13,
                     'CONFIRMADA', 'pending_at_salon', 'AT_SALON', $14, $15::jsonb)
             RETURNING id, scheduled_at, estado, payment_status, payment_mode, valor_bruto, pin_verificacion`,
            [
              id, clientId, paso.professionalId, svc.id,
              svc.business_profile_id || ctx.salon.business_profile_id || null,
              salonId, new Date(paso.startMs), svcPrice, svcIva.subtotalBase, svcIva.ivaValor,
              tarifaIvaAplicada, direccionSalon, body.notes ? String(body.notes) : null, pin,
              JSON.stringify(metadata),
            ]
          );
          total += svcPrice;
          created.push({
            ...ins.rows[0],
            service_id: String(svc.id),
            service_name: svc.name,
            professional_id: paso.professionalId,
            professional_name: paso.professionalName,
            ends_at: new Date(paso.endMs).toISOString(),
            is_primary: i === 0,
            group_position: i,
          });
        }
        return {
          status: 201,
          body: {
            success: true,
            message: 'Reserva confirmada. El pago de cada servicio se realiza en el salón.',
            booking_id: primaryId,
            group_id: primaryId,
            pin_verificacion: pin,
            total,
            bookings: created,
          },
          notify: {
            providerIds: [...new Set(plan.map((p) => p.professionalId))],
            ownerId: Number(ctx.salon.id_dueno),
          },
        };
      });

      if (result.status === 201 && result.notify) {
        try {
          const mensaje = '¡Tienes una nueva reserva en GlowApp! Alerta auditiva: GlowApp';
          for (const pid of result.notify.providerIds || []) await notificar(pid, mensaje);
          const ownerId = result.notify.ownerId;
          if (ownerId && !(result.notify.providerIds || []).includes(ownerId)) await notificar(ownerId, mensaje);
        } catch (notifyErr) {
          console.error('⚠️ Error al notificar itinerario:', notifyErr.message);
        }
      }
      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('❌ ERROR createSalonItineraryBooking:', error.message);
      return res.status(500).json({ success: false, error: 'No se pudo crear la reserva del itinerario.' });
    }
  }

  /** Devolución 100% de una cita cobrada EN CITA (D12/D13.3), dentro de una tx. */
  async function devolverCitaEnCaja(client, { booking, salonId, actorId }) {
    if (String(booking.payment_mode || '') !== 'AT_SALON') return null;
    if (String(booking.payment_status || '') === 'refunded') {
      return { booking_id: booking.id, monto: null, payment_status: 'refunded', ya_devuelta: true };
    }
    if (String(booking.payment_status || '') !== 'paid') return null;
    const ingresoRes = await client.query(
      `SELECT id, tenant_id, monto, metodo_pago, constancia_ref
         FROM caja_movimientos
        WHERE booking_id = $1 AND salon_id = $2
          AND tipo = 'INGRESO' AND concepto = 'SERVICIO'
        ORDER BY fecha_movimiento ASC LIMIT 1`,
      [booking.id, salonId]
    );
    const ingreso = ingresoRes.rows[0];
    if (!ingreso) {
      return { booking_id: booking.id, monto: 0, payment_status: 'paid', error: 'Sin ingreso en caja; corrige la caja antes de devolver.' };
    }
    const monto = Number(ingreso.monto);
    const idempotencyKey = `booking-${booking.id}-refund`;
    const descripcion = `Devolución total de la cita ${String(booking.service_name || '').trim() || 'Servicio'} (cobro en el salón)`;
    const requestHash = crypto.createHash('sha256')
      .update(JSON.stringify({ booking_id: booking.id, salon_id: salonId, monto, tipo: 'DEVOLUCION' }))
      .digest('hex');
    await client.query(
      `INSERT INTO caja_movimientos
         (tenant_id, salon_id, tipo, concepto, descripcion, monto, metodo_pago,
          persona_id, booking_id, constancia_ref, registrado_por, fecha_movimiento,
          idempotency_key, request_hash)
       VALUES ($1, $2, 'GASTO', 'DEVOLUCION', $3, $4, $5, $6, $7, $8, $9, NOW(), $10, $11)
       ON CONFLICT (tenant_id, salon_id, idempotency_key)
         WHERE idempotency_key IS NOT NULL DO NOTHING`,
      [
        ingreso.tenant_id, salonId, descripcion, monto, ingreso.metodo_pago || 'EFECTIVO',
        booking.provider_id || null, booking.id, nuevaConstancia(salonId), actorId,
        idempotencyKey, requestHash,
      ]
    );
    await client.query(
      `UPDATE bookings
          SET payment_status = 'refunded',
              devuelto_en = COALESCE(devuelto_en, NOW()),
              devuelto_por = COALESCE(devuelto_por, $3)
        WHERE id = $1 AND salon_id = $2`,
      [booking.id, salonId, actorId]
    );
    return { booking_id: booking.id, monto, payment_status: 'refunded' };
  }

  /** Cliente: cancelar todo el itinerario (D13.4). Devuelve lo cobrado de cada cita no realizada. */
  async function cancelSalonItinerary(req, res) {
    try {
      const bookingId = String((req.body && (req.body.booking_id || req.body.bookingId)) || '').trim();
      if (!UUID_RE.test(bookingId)) {
        return res.status(400).json({ success: false, code: 'BOOKING_ID_INVALID', error: 'booking_id inválido.' });
      }
      const result = await conSistema(async (client) => {
        const bRes = await client.query(
          `SELECT b.id, b.salon_id, b.client_id, b.provider_id, b.estado, b.payment_mode,
                  b.payment_status, b.productos_adicionales
             FROM bookings b WHERE b.id = $1`,
          [bookingId]
        );
        const base = bRes.rows[0];
        if (!base) return { status: 404, body: { success: false, code: 'BOOKING_NOT_FOUND', error: 'Cita no encontrada.' } };
        if (Number(base.client_id) !== Number(req.user.id)) {
          return { status: 403, body: { success: false, code: 'BOOKING_NOT_OWN', error: 'Esta cita no te pertenece.' } };
        }
        const meta = base.productos_adicionales || {};
        const ids = [...new Set([
          base.id,
          ...(Array.isArray(meta.linked_booking_ids) ? meta.linked_booking_ids : []),
          ...(meta.primary_booking_id ? [meta.primary_booking_id] : []),
          ...(meta.group_id ? [meta.group_id] : []),
        ].map(String))];
        if (ids.length > 20 || ids.some((id) => !UUID_RE.test(id))) {
          return { status: 400, body: { success: false, code: 'ITINERARY_GROUP_INVALID', error: 'Grupo de reserva inválido.' } };
        }
        const groupRes = await client.query(
          `SELECT b.id, b.salon_id, b.provider_id, b.estado, b.payment_mode, b.payment_status,
                  s.name AS service_name
             FROM bookings b LEFT JOIN services s ON s.id = b.service_id
            WHERE b.id = ANY($1::uuid[]) AND b.client_id = $2
            ORDER BY b.scheduled_at`,
          [ids, req.user.id]
        );
        const terminal = new Set(['CANCELADA', 'CANCELLED', 'NO_ASISTIO', 'COMPLETADA', 'COMPLETED']);
        const canceladas = [];
        const yaTerminadas = [];
        const devoluciones = [];
        for (const b of groupRes.rows) {
          const estado = String(b.estado || '').toUpperCase();
          if (terminal.has(estado)) {
            yaTerminadas.push({ booking_id: b.id, estado, service_name: b.service_name });
            continue;
          }
          const upd = await client.query(
            `UPDATE bookings
                SET estado = 'CANCELADA', cancelado_por = 'CLIENTE', cancelado_at = NOW()
              WHERE id = $1 AND estado::text NOT IN ('CANCELADA', 'CANCELLED', 'NO_ASISTIO', 'COMPLETADA', 'COMPLETED')
              RETURNING id`,
            [b.id]
          );
          if (!upd.rows.length) continue;
          canceladas.push({ booking_id: b.id, service_name: b.service_name });
          const dev = await devolverCitaEnCaja(client, { booking: b, salonId: b.salon_id, actorId: req.user.id });
          if (dev) devoluciones.push({ ...dev, service_name: b.service_name });
        }
        return {
          status: 200,
          body: { success: true, booking_id: base.id, canceladas, ya_terminadas: yaTerminadas, devoluciones },
        };
      });
      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('❌ ERROR cancelSalonItinerary:', error.message);
      return res.status(500).json({ success: false, error: 'No se pudo cancelar el itinerario.' });
    }
  }

  return {
    listSalonProfessionals,
    createSalonBooking,
    createSalonItineraryBooking,
    getItineraryAvailability,
    cancelSalonItinerary,
    payBookingAtSalon,
    createWalkInBooking,
    getServiceProfessionals,
    putProfessionalServices,
    cancelMySalonBooking,
    markSalonBookingNoShow,
    refundSalonBooking,
  };
}

module.exports = { ...crearSalonBookingController(), crearSalonBookingController };
