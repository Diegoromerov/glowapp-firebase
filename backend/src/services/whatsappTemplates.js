// backend/src/services/whatsappTemplates.js
//
// Plantillas de WhatsApp (F1): nombres configurables por entorno, idioma,
// normalización de teléfonos a E.164 (Colombia por defecto), formato de fecha
// en hora de Colombia y armado de los componentes de Meta para los
// recordatorios de cita con botones rápidos Confirmar / Cancelar.
//
// Las plantillas se crean/aprueban en WhatsApp Manager (categoría UTILIDAD) con
// este cuerpo (5 variables en orden) y dos botones de respuesta rápida:
//   {{1}} nombre del cliente · {{2}} servicio · {{3}} profesional
//   {{4}} fecha y hora · {{5}} salón
//   Botón 0: Confirmar (payload lo pone la API) · Botón 1: Cancelar

'use strict';

const PLANTILLAS = Object.freeze({
  APPOINTMENT_24H: { envName: 'META_WHATSAPP_TEMPLATE_24H', porDefecto: 'recordatorio_cita_24h' },
  APPOINTMENT_2H: { envName: 'META_WHATSAPP_TEMPLATE_2H', porDefecto: 'recordatorio_cita_2h' },
});

const LARGO_MAX_PARAM = 1000;
const ZONA_HORARIA = 'America/Bogota';

function nombrePlantilla(kind, env = process.env) {
  const def = PLANTILLAS[kind];
  if (!def) return null;
  const valor = env[def.envName];
  return valor && String(valor).trim() ? String(valor).trim() : def.porDefecto;
}

function idiomaPlantilla(env = process.env) {
  const v = env.META_WHATSAPP_TEMPLATE_LANG;
  return v && String(v).trim() ? String(v).trim() : 'es_CO';
}

/**
 * Normaliza a E.164 sin '+' (formato que espera la Cloud API en `to`).
 * 10 dígitos → Colombia (+57). 12 dígitos que empiezan por 57 → tal cual.
 * Cualquier otro caso → null (no se envía nada).
 */
function normalizarTelefono(tel) {
  const digitos = String(tel == null ? '' : tel).replace(/\D/g, '');
  if (digitos.length === 10 && digitos.startsWith('3')) return `57${digitos}`;
  if (digitos.length === 12 && digitos.startsWith('57')) return digitos;
  return null;
}

/** Últimos 10 dígitos, para comparar teléfonos escritos distinto. */
function sufijoTelefono(tel) {
  return String(tel == null ? '' : tel).replace(/\D/g, '').slice(-10);
}

function limpiarParam(valor, porDefecto = '-') {
  const s = String(valor == null ? '' : valor)
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return porDefecto;
  return s.length > LARGO_MAX_PARAM ? s.slice(0, LARGO_MAX_PARAM) : s;
}

/** Fecha/hora legible en hora de Colombia, p. ej. "lunes, 28 de diciembre, 03:30 p. m." */
function formatearFechaHora(fecha) {
  const d = fecha instanceof Date ? fecha : new Date(fecha);
  if (Number.isNaN(d.getTime())) return '';
  const partes = new Intl.DateTimeFormat('es-CO', {
    timeZone: ZONA_HORARIA,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(d);
  const get = (t) => (partes.find((p) => p.type === t) || {}).value || '';
  const hora = get('hour').replace(/\u00a0/g, ' ');
  const ampm = get('dayPeriod').replace(/\./g, '').toLowerCase();
  const sufijo = ampm.startsWith('p') ? 'p. m.' : 'a. m.';
  return `${get('weekday')}, ${get('day')} de ${get('month')}, ${hora}:${get('minute')} ${sufijo}`;
}

/**
 * Componentes de Meta para un recordatorio con botones rápidos.
 * Devuelve null si falta bookingId (los payloads de botón lo necesitan).
 */
function construirComponentesRecordatorio({
  bookingId,
  clienteNombre,
  servicio,
  profesional,
  fechaHora,
  salon,
} = {}) {
  if (bookingId == null || !Number.isFinite(Number(bookingId))) return null;
  const id = Number(bookingId);
  return [
    {
      type: 'body',
      parameters: [
        { type: 'text', text: limpiarParam(clienteNombre, 'Hola') },
        { type: 'text', text: limpiarParam(servicio, 'tu servicio') },
        { type: 'text', text: limpiarParam(profesional, 'tu profesional') },
        { type: 'text', text: limpiarParam(fechaHora, 'la hora acordada') },
        { type: 'text', text: limpiarParam(salon, 'el salón') },
      ],
    },
    {
      type: 'button',
      sub_type: 'quick_reply',
      index: '0',
      parameters: [{ type: 'payload', payload: `CONFIRM:${id}` }],
    },
    {
      type: 'button',
      sub_type: 'quick_reply',
      index: '1',
      parameters: [{ type: 'payload', payload: `CANCEL:${id}` }],
    },
  ];
}

module.exports = {
  PLANTILLAS,
  ZONA_HORARIA,
  nombrePlantilla,
  idiomaPlantilla,
  normalizarTelefono,
  sufijoTelefono,
  formatearFechaHora,
  limpiarParam,
  construirComponentesRecordatorio,
};
