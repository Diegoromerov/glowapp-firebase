// backend/src/utils/salonSchedule.js
//
// Horarios de salón y horarios por contexto (D9.2 · D10 · Fase 2).
//
// Dos formatos coexisten en GlowApp:
//   · `salones.horario_atencion` y `salon_worker_horarios.weekly_schedule`
//     (horario “de salón”): { lunes: { open: true, start: '09:00', end: '18:00' } }
//   · `perfiles_prestador.weekly_schedule` (horario del independiente):
//     { lunes: { activo: true, inicio: 9, fin: 19 } }  (horas enteras)
//
// Regla D10: el horario de atención del salón es OBLIGATORIO y es la base de
// todo. El horario de la trabajadora en cada salón se precarga igual al del
// salón y SOLO puede acotarse dentro de él.

'use strict';

const DIAS_SEMANA = Object.freeze(['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo']);

// Default acordado (D10.1 · “1 ok”): lunes a sábado 08:00–18:00, domingo cerrado.
const DEFAULT_HORARIO_ATENCION = Object.freeze({
  lunes: { open: true, start: '08:00', end: '18:00' },
  martes: { open: true, start: '08:00', end: '18:00' },
  miercoles: { open: true, start: '08:00', end: '18:00' },
  jueves: { open: true, start: '08:00', end: '18:00' },
  viernes: { open: true, start: '08:00', end: '18:00' },
  sabado: { open: true, start: '08:00', end: '18:00' },
  domingo: { open: false },
});

function esHoraValida(valor) {
  return typeof valor === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(valor);
}

function aMinutos(hhmm) {
  return Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
}

function parseObjeto(raw) {
  let obj = raw;
  if (typeof obj === 'string') {
    try { obj = JSON.parse(obj); } catch (_) { return null; }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  return obj;
}

/**
 * Normaliza y valida un horario en formato “de salón”.
 * Días ausentes se interpretan como cerrados.
 * @returns {{ok: true, horario: object} | {ok: false, error: string}}
 */
function normalizarHorarioSalon(raw, { requerirDiaAbierto = true } = {}) {
  const obj = parseObjeto(raw);
  if (!obj) return { ok: false, error: 'El horario debe ser un objeto por días de la semana.' };
  const horario = {};
  let abiertos = 0;
  for (const dia of DIAS_SEMANA) {
    const valor = obj[dia];
    if (valor === undefined) { horario[dia] = { open: false }; continue; }
    if (!valor || typeof valor !== 'object' || typeof valor.open !== 'boolean') {
      return { ok: false, error: `El horario de ${dia} no es válido.` };
    }
    if (!valor.open) { horario[dia] = { open: false }; continue; }
    if (!esHoraValida(valor.start) || !esHoraValida(valor.end) || valor.start >= valor.end) {
      return { ok: false, error: `Indica una hora de apertura y cierre válidas para ${dia}.` };
    }
    horario[dia] = { open: true, start: valor.start, end: valor.end };
    abiertos += 1;
  }
  if (requerirDiaAbierto && abiertos === 0) {
    return { ok: false, error: 'Agrega al menos un día abierto al horario.' };
  }
  return { ok: true, horario };
}

/**
 * Valida que el horario de la trabajadora esté contenido en el del salón.
 * @returns {{ok: true, horario: object} | {ok: false, code?: string, error: string, dia?: string}}
 */
function validarContencionHorario(horarioTrabajadora, horarioSalon) {
  const w = normalizarHorarioSalon(horarioTrabajadora, { requerirDiaAbierto: true });
  if (!w.ok) return w;
  const s = normalizarHorarioSalon(horarioSalon, { requerirDiaAbierto: false });
  if (!s.ok) return { ok: false, code: 'SALON_SCHEDULE_INVALID', error: 'El salón no tiene un horario de atención válido.' };
  for (const dia of DIAS_SEMANA) {
    const d = w.horario[dia];
    if (!d.open) continue;
    const sd = s.horario[dia];
    if (!sd.open) {
      return { ok: false, code: 'SCHEDULE_OUTSIDE_SALON_HOURS', error: `El salón no atiende el ${dia}.`, dia };
    }
    if (aMinutos(d.start) < aMinutos(sd.start) || aMinutos(d.end) > aMinutos(sd.end)) {
      return {
        ok: false,
        code: 'SCHEDULE_OUTSIDE_SALON_HOURS',
        error: `El horario del ${dia} debe estar dentro del horario del salón (${sd.start}–${sd.end}).`,
        dia,
      };
    }
  }
  return { ok: true, horario: w.horario };
}

/**
 * Convierte un horario “de salón” al `providerSchedule` que entiende
 * `intersectColombiaSchedules` para un día local dado (YYYY-MM-DD).
 * El motor de slots trabaja en horas enteras: apertura se redondea hacia
 * arriba y cierre hacia abajo, así nunca se ofrece un slot fuera del rango.
 */
function diaScheduleDesdeHorario(horario, localDate) {
  const obj = parseObjeto(horario);
  if (!obj || !/^\d{4}-\d{2}-\d{2}$/.test(String(localDate || ''))) return { isActive: false };
  const nombres = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
  const dow = new Date(`${localDate}T12:00:00.000Z`).getUTCDay();
  const cfg = obj[nombres[dow]];
  if (!cfg || cfg.open !== true) return { isActive: false };
  if (!esHoraValida(cfg.start) || !esHoraValida(cfg.end) || cfg.start >= cfg.end) return { isActive: false };
  const startHour = Math.ceil(aMinutos(cfg.start) / 60);
  const endHour = Math.floor(aMinutos(cfg.end) / 60);
  if (endHour <= startHour) return { isActive: false };
  return { isActive: true, startHour, endHour };
}

/**
 * Transforma el `weekly_schedule` del independiente (activo/inicio/fin enteros)
 * al formato de salón. Se usa para precargar el horario del salón con el del
 * dueño (D10.1) y para valores por defecto en creación de salón.
 */
function horarioSalonDesdeWeeklySchedule(weekly) {
  const obj = parseObjeto(weekly);
  if (!obj) return null;
  const out = {};
  let abiertos = 0;
  for (const dia of DIAS_SEMANA) {
    const cfg = obj[dia];
    const activo = cfg && typeof cfg === 'object' && (cfg.activo === true);
    const inicio = Number(cfg && cfg.inicio);
    const fin = Number(cfg && cfg.fin);
    if (activo && Number.isInteger(inicio) && Number.isInteger(fin) && inicio >= 0 && fin <= 24 && fin > inicio) {
      out[dia] = {
        open: true,
        start: `${String(inicio).padStart(2, '0')}:00`,
        end: `${String(fin).padStart(2, '0')}:00`,
      };
      abiertos += 1;
    } else {
      out[dia] = { open: false };
    }
  }
  return abiertos > 0 ? out : null;
}

function defaultHorarioAtencion() {
  return JSON.parse(JSON.stringify(DEFAULT_HORARIO_ATENCION));
}

/**
 * Decide el `horario_atencion` al crear un salón: body validado → horario del
 * dueño (weekly_schedule) → default L–S 08:00–18:00.
 */
function resolverHorarioInicialSalon({ horario_atencion: horarioBody, weekly_schedule_dueno: weeklyDueno } = {}) {
  if (horarioBody !== undefined && horarioBody !== null) {
    const n = normalizarHorarioSalon(horarioBody);
    if (!n.ok) return { ok: false, error: n.error };
    return { ok: true, horario: n.horario, origen: 'body' };
  }
  const delDueno = horarioSalonDesdeWeeklySchedule(weeklyDueno);
  if (delDueno) return { ok: true, horario: delDueno, origen: 'dueno' };
  return { ok: true, horario: defaultHorarioAtencion(), origen: 'default' };
}

module.exports = {
  DIAS_SEMANA,
  DEFAULT_HORARIO_ATENCION,
  esHoraValida,
  normalizarHorarioSalon,
  validarContencionHorario,
  diaScheduleDesdeHorario,
  horarioSalonDesdeWeeklySchedule,
  defaultHorarioAtencion,
  resolverHorarioInicialSalon,
};
