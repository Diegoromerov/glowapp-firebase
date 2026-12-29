// backend/src/tests/invitationPreview.test.js
//
// Fase 5 — Flujo de invitación simplificado:
//   · GET /api/salon/invitation/:token (público) muestra salón, rol y correo.
//   · aceptar devuelve salón y rol legible para la pantalla de bienvenida.

'use strict';

const mockPreview = jest.fn();
const mockAccept = jest.fn();
const mockAcceptLegacy = jest.fn();

jest.mock('../config/db', () => ({ pool: { query: jest.fn() }, systemPool: {} }));
jest.mock('../config/redis', () => ({ get: jest.fn(), set: jest.fn(), del: jest.fn(), on: jest.fn() }));
jest.mock('../models', () => ({ Membership: {}, BusinessProfile: {}, Booking: {}, Service: {}, User: {}, Transaction: {} }));
jest.mock('../middleware/auth', () => ({
  authMiddleware: (req, res, next) => {
    const id = req.headers['x-test-user-id'];
    if (id) req.user = { id: parseInt(id, 10), email: req.headers['x-test-user-email'] };
    next();
  },
}));
jest.mock('../services/saasMembershipService', () => ({
  previewInvitation: (...args) => mockPreview(...args),
  accept: (...args) => mockAccept(...args),
  acceptLegacySalonInvitation: (...args) => mockAcceptLegacy(...args),
  roleLabel: (role, subRol) => (String(subRol || role || '').toUpperCase() === 'EMPLEADO' ? 'Empleado' : 'Miembro'),
}));
jest.mock('../services/salonMembership', () => ({
  withBusinessProfileContext: async (_pool, _bp, _userId, fn) => fn({
    query: async () => ({ rows: [{ id: 21, nombre_salon: 'salon prueba adrian' }] }),
  }),
  listSalonMembers: jest.fn(),
  getMemberRole: jest.fn(),
  getMembershipForSalonUser: jest.fn(),
  canAdminSalon: jest.fn(),
  roleForSubRol: jest.fn(),
}));
jest.mock('../services/emailService', () => ({ sendEmail: jest.fn() }));

const request = require('supertest');
const express = require('express');
const salonRoutes = require('../routes/salonRoutes');

const app = express();
app.use(express.json());
app.use('/api/salon', salonRoutes);

const TOKEN = 'c355c4d5c2d16c1c98d44e8bf71d7dcd';

describe('GET /api/salon/invitation/:token (vista previa pública)', () => {
  beforeEach(() => mockPreview.mockReset());

  test('muestra salón, rol y correo invitado sin sesión', async () => {
    mockPreview.mockResolvedValue({
      valid: true, status: 'pending', salon_nombre: 'salon prueba adrian',
      role: 'MEMBER', sub_rol: null, role_label: 'Empleado',
      invited_email: 'glowappcolombia@outlook.com', invited_email_masked: 'gl********@outlook.com',
    });
    const res = await request(app).get(`/api/salon/invitation/${TOKEN}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      success: true, valid: true, salon_nombre: 'salon prueba adrian',
      role_label: 'Empleado', invited_email: 'glowappcolombia@outlook.com',
    });
    expect(mockPreview).toHaveBeenCalledWith(TOKEN);
  });

  test('invitación ya usada o inexistente → valid false (200)', async () => {
    mockPreview.mockResolvedValue({ valid: false, status: 'not_found' });
    const res = await request(app).get(`/api/salon/invitation/${TOKEN}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, valid: false, status: 'not_found' });
  });

  test('token con formato inválido → 400', async () => {
    mockPreview.mockRejectedValue(Object.assign(new Error('Código de invitación inválido'), { status: 400 }));
    const res = await request(app).get('/api/salon/invitation/malo');
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ success: false, valid: false });
  });
});

describe('POST /api/salon/accept-invitation (respuesta enriquecida)', () => {
  beforeEach(() => {
    mockAccept.mockReset();
    mockAcceptLegacy.mockReset();
  });

  test('devuelve salón y rol legible al aceptar', async () => {
    mockAccept.mockResolvedValue({ business_profile_id: 'salon-21', role: 'MEMBER', sub_rol: 'EMPLEADO' });
    const res = await request(app)
      .post('/api/salon/accept-invitation')
      .set('x-test-user-id', '201')
      .set('x-test-user-email', 'glowappcolombia@outlook.com')
      .send({ token: TOKEN });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      success: true, salon_id: 21, salon_nombre: 'salon prueba adrian',
      sub_rol: 'EMPLEADO', sub_rol_label: 'Empleado',
    });
  });

  test('correo de la sesión distinto → 403 con el mensaje del servicio', async () => {
    mockAccept.mockRejectedValue(Object.assign(
      new Error('Inicia sesión con el correo al que se envió la invitación'), { status: 403 }));
    const res = await request(app)
      .post('/api/salon/accept-invitation')
      .set('x-test-user-id', '201')
      .set('x-test-user-email', 'otro@correo.com')
      .send({ token: TOKEN });
    expect(res.status).toBe(403);
    expect(res.body.error).toContain('correo');
  });
});
