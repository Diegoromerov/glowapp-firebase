// backend/src/tests/noShowReleasesAgenda.test.js
//
// Fase 1 (D11.2) — “No asistió” libera el bloque de tiempo.
// Regla: NINGUNA consulta de solape/disponibilidad del backend puede usar la
// lista vieja NOT IN ('CANCELADA', 'CANCELLED') sin 'NO_ASISTIO'.
// También verifica el guard de pasarela para reservas de salón (D3.3 · T1.2).

'use strict';

const fs = require('fs');
const path = require('path');
const { ESTADOS_QUE_NO_BLOQUEAN, estadoNoBloquea, esEstadoTerminal } = require('../utils/bookingStates');

const SRC_DIR = path.join(__dirname, '..');

function listarJs(dir) {
  const out = [];
  for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entrada.name);
    if (entrada.isDirectory()) {
      if (['tests', '__tests__', 'node_modules'].includes(entrada.name)) continue;
      out.push(...listarJs(full));
    } else if (entrada.isFile() && entrada.name.endsWith('.js')) {
      out.push(full);
    }
  }
  return out;
}

describe('bookingStates util', () => {
  test('NO_ASISTIO no bloquea la agenda y es terminal', () => {
    expect(ESTADOS_QUE_NO_BLOQUEAN).toEqual(['CANCELADA', 'CANCELLED', 'NO_ASISTIO']);
    expect(estadoNoBloquea('NO_ASISTIO')).toBe(true);
    expect(estadoNoBloquea('cancelada')).toBe(true);
    expect(estadoNoBloquea('CONFIRMADA')).toBe(false);
    expect(esEstadoTerminal('NO_ASISTIO')).toBe(true);
    expect(esEstadoTerminal('COMPLETADA')).toBe(true);
    expect(esEstadoTerminal('CONFIRMADA')).toBe(false);
  });
});

describe('ninguna consulta de conflicto ignora NO_ASISTIO', () => {
  test("no queda NOT IN ('CANCELADA', 'CANCELLED') sin NO_ASISTIO en el backend", () => {
    const ofensores = [];
    for (const file of listarJs(SRC_DIR)) {
      const contenido = fs.readFileSync(file, 'utf8');
      if (/NOT IN\s*\(\s*'CANCELADA'\s*,\s*'CANCELLED'\s*\)/i.test(contenido)) {
        ofensores.push(path.relative(SRC_DIR, file));
      }
    }
    expect(ofensores).toEqual([]);
  });

  test("la lista de WhatsApp tampoco deja pasar NO_ASISTIO al vigente", () => {
    const wa = fs.readFileSync(path.join(SRC_DIR, 'services', 'whatsappReminderService.js'), 'utf8');
    expect(wa).toContain("'NO_SHOW', 'NO_ASISTIO'");
  });
});

describe('T1.2 — guard de pasarela para reservas de salón', () => {
  test('createBooking rechaza reservas con alcance de sede (BOOKING_SALON_PAY_AT_SALON_ONLY)', () => {
    const src = fs.readFileSync(path.join(SRC_DIR, 'controllers', 'bookingController.js'), 'utf8');
    const idxGuard = src.indexOf('BOOKING_SALON_PAY_AT_SALON_ONLY');
    const idxPrecio = src.indexOf('const totalServicesPrice');
    expect(idxGuard).toBeGreaterThan(-1);
    expect(idxPrecio).toBeGreaterThan(-1);
    // El guard va antes de calcular precios / crear la cita.
    expect(idxGuard).toBeLessThan(idxPrecio);
  });
});
