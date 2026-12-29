// backend/src/services/salonWorkerScheduleService.js
//
// Horario de la trabajadora POR SALÓN (D9.2 · Fase 2 · T2.2).
// Tabla `salon_worker_horarios` (migración 240): una fila por (salon_id, user_id)
// con el horario en formato “de salón” (open/start/end). Sin fila = horario
// por defecto = horario_atencion del salón.

'use strict';

const { normalizarHorarioSalon } = require('../utils/salonSchedule');

/** Devuelve { personalizado, horario, actualizado_en }. horario=null si no hay fila. */
async function obtenerHorarioTrabajadora(client, { salonId, userId }) {
  const res = await client.query(
    `SELECT weekly_schedule, actualizado_en
       FROM salon_worker_horarios
      WHERE salon_id = $1 AND user_id = $2`,
    [salonId, userId]
  );
  const row = res.rows && res.rows[0];
  if (!row) return { personalizado: false, horario: null, actualizado_en: null };
  const normalizado = normalizarHorarioSalon(row.weekly_schedule, { requerirDiaAbierto: false });
  return {
    personalizado: true,
    horario: normalizado.ok ? normalizado.horario : null,
    actualizado_en: row.actualizado_en || null,
  };
}

/** Inserta o actualiza el horario por salón de la trabajadora. */
async function guardarHorarioTrabajadora(client, { tenantId, salonId, userId, horario }) {
  await client.query(
    `INSERT INTO salon_worker_horarios (tenant_id, salon_id, user_id, weekly_schedule)
     VALUES ($1, $2, $3, $4::jsonb)
     ON CONFLICT (salon_id, user_id)
     DO UPDATE SET weekly_schedule = EXCLUDED.weekly_schedule, actualizado_en = NOW()`,
    [tenantId, salonId, userId, JSON.stringify(horario)]
  );
}

module.exports = { obtenerHorarioTrabajadora, guardarHorarioTrabajadora };
