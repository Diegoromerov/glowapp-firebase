// backend/src/utils/bookingStates.js
//
// Estados de cita que NO bloquean la agenda.
//
// Regla D11.2: una cita CANCELADA (por cualquier vía) o marcada como NO_ASISTIO
// libera su bloque de tiempo. Toda consulta de solape/disponibilidad debe usar
// esta lista para que el comportamiento sea idéntico en todos los flujos
// (cliente, salón, walk-in, disponibilidad pública).

'use strict';

const ESTADOS_QUE_NO_BLOQUEAN = Object.freeze(['CANCELADA', 'CANCELLED', 'NO_ASISTIO']);

// Estados terminales: la cita ya no está activa (no se cancela/reprograma/cobra).
const ESTADOS_TERMINALES = Object.freeze([...ESTADOS_QUE_NO_BLOQUEAN, 'COMPLETADA', 'COMPLETED']);

function normalizarEstado(estado) {
  return String(estado || '').trim().toUpperCase();
}

function estadoNoBloquea(estado) {
  return ESTADOS_QUE_NO_BLOQUEAN.includes(normalizarEstado(estado));
}

function esEstadoTerminal(estado) {
  return ESTADOS_TERMINALES.includes(normalizarEstado(estado));
}

module.exports = {
  ESTADOS_QUE_NO_BLOQUEAN,
  ESTADOS_TERMINALES,
  normalizarEstado,
  estadoNoBloquea,
  esEstadoTerminal,
};
