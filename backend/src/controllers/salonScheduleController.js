// backend/src/controllers/salonScheduleController.js
//
// Horario de la trabajadora en un salón (Fase 2 · T2.2 · D9.2 · D10).
//   GET  /api/salon/:salonId/me/schedule  → su horario efectivo en ese salón
//   PUT  /api/salon/:salonId/me/schedule  → guarda un horario contenido en el
//                                           horario_atencion del salón
//
// Sin fila en salon_worker_horarios el horario efectivo = horario_atencion
// del salón (precargado, D10.2); guardar solo puede acotarlo.

'use strict';

const { pool, systemPool } = require('../config/db');
const { runAsSystem } = require('../config/tenantRouting');
const { normalizarHorarioSalon, validarContencionHorario } = require('../utils/salonSchedule');
const { obtenerHorarioTrabajadora, guardarHorarioTrabajadora } = require('../services/salonWorkerScheduleService');

function enteroPositivo(valor) {
  const texto = String(valor ?? '').trim();
  if (!/^\d+$/.test(texto)) return null;
  const n = Number(texto);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function conSistema(fn) {
  return runAsSystem({ pool, systemPool }, fn);
}

async function cargarSalonConHorario(client, salonId) {
  const res = await client.query(
    `SELECT s.id, s.horario_atencion, bp.tenant_id
       FROM salones s
       JOIN business_profiles bp ON bp.id = s.business_profile_id
      WHERE s.id = $1`,
    [salonId]
  );
  return res.rows[0] || null;
}

exports.getMySchedule = async (req, res) => {
  try {
    const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
    const userId = enteroPositivo(req.user && req.user.id);
    if (!salonId) return res.status(400).json({ success: false, error: 'salon_id inválido' });
    if (!userId) return res.status(401).json({ success: false, error: 'Usuario no autenticado.' });

    const result = await conSistema(async (client) => {
      const salon = await cargarSalonConHorario(client, salonId);
      if (!salon) {
        return { status: 404, body: { success: false, code: 'SALON_NOT_FOUND', error: 'Salón no encontrado.' } };
      }
      const salonNorm = normalizarHorarioSalon(salon.horario_atencion, { requerirDiaAbierto: false });
      const horarioSalon = salonNorm.ok ? salonNorm.horario : null;
      const propio = await obtenerHorarioTrabajadora(client, { salonId, userId });
      return {
        status: 200,
        body: {
          success: true,
          salon_id: salonId,
          personalizado: propio.personalizado,
          horario: propio.horario || horarioSalon,
          horario_salon: horarioSalon,
          actualizado_en: propio.actualizado_en,
        },
      };
    });

    return res.status(result.status).json(result.body);
  } catch (error) {
    console.error('❌ ERROR getMySchedule:', error.message);
    return res.status(500).json({ success: false, error: 'No se pudo cargar tu horario en el salón.' });
  }
};

exports.putMySchedule = async (req, res) => {
  try {
    const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
    const userId = enteroPositivo(req.user && req.user.id);
    if (!salonId) return res.status(400).json({ success: false, error: 'salon_id inválido' });
    if (!userId) return res.status(401).json({ success: false, error: 'Usuario no autenticado.' });

    const body = req.body || {};
    const horarioEntrada = body.horario !== undefined
      ? body.horario
      : (body.weekly_schedule !== undefined ? body.weekly_schedule : body);
    if (!horarioEntrada || typeof horarioEntrada !== 'object' || Array.isArray(horarioEntrada)) {
      return res.status(400).json({
        success: false,
        code: 'SCHEDULE_INVALID',
        error: 'Envía el horario semanal por días (lunes…domingo).',
      });
    }

    const result = await conSistema(async (client) => {
      const salon = await cargarSalonConHorario(client, salonId);
      if (!salon) {
        return { status: 404, body: { success: false, code: 'SALON_NOT_FOUND', error: 'Salón no encontrado.' } };
      }
      const salonNorm = normalizarHorarioSalon(salon.horario_atencion, { requerirDiaAbierto: false });
      if (!salonNorm.ok) {
        return {
          status: 409,
          body: { success: false, code: 'SALON_SCHEDULE_INVALID', error: 'El salón no tiene un horario de atención válido.' },
        };
      }
      const contencion = validarContencionHorario(horarioEntrada, salon.horario_atencion);
      if (!contencion.ok) {
        return {
          status: 400,
          body: {
            success: false,
            code: contencion.code || 'SCHEDULE_INVALID',
            error: contencion.error,
            dia: contencion.dia || null,
          },
        };
      }
      await guardarHorarioTrabajadora(client, {
        tenantId: salon.tenant_id,
        salonId,
        userId,
        horario: contencion.horario,
      });
      return {
        status: 200,
        body: {
          success: true,
          salon_id: salonId,
          personalizado: true,
          horario: contencion.horario,
          horario_salon: salonNorm.horario,
        },
      };
    });

    return res.status(result.status).json(result.body);
  } catch (error) {
    console.error('❌ ERROR putMySchedule:', error.message);
    return res.status(500).json({ success: false, error: 'No se pudo guardar tu horario en el salón.' });
  }
};
