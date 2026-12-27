// backend/src/tests/auraTelefonoPrivacidad.test.js
//
// Fase 5 — privacidad: el teléfono del cliente se guarda enmascarado en las
// propuestas de Aura; al confirmar una cita, un teléfono enmascarado se envía
// como null al booking.

'use strict';

const { enmascararTelefono } = require('../services/salonActionService');

describe('enmascararTelefono', () => {
  test('deja solo los 4 últimos dígitos', () => {
    expect(enmascararTelefono('3001234567')).toBe('***4567');
    expect(enmascararTelefono('+57 300 123 4567')).toBe('***4567');
    expect(enmascararTelefono(' 310 555 8899 ')).toBe('***8899');
  });

  test('vacío o nulo → null', () => {
    expect(enmascararTelefono(null)).toBeNull();
    expect(enmascararTelefono('')).toBeNull();
    expect(enmascararTelefono('   ')).toBeNull();
    expect(enmascararTelefono(undefined)).toBeNull();
  });

  test('texto sin dígitos conserva los últimos 4 caracteres', () => {
    expect(enmascararTelefono('abcde')).toBe('***bcde');
  });
});
