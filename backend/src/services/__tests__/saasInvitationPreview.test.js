// backend/src/services/__tests__/saasInvitationPreview.test.js
//
// Fase 5 — previewInvitation(token): vista pública de la invitación.

'use strict';

jest.mock('../../config/db', () => ({ pool: {} }));
jest.mock('../../config/redis', () => ({ get: jest.fn(), set: jest.fn(), del: jest.fn(), on: jest.fn() }));
jest.mock('../../config/tenantRouting', () => ({
  runAsSystem: async (_deps, fn) => fn(global.__previewClient),
}));
jest.mock('../emailService', () => ({ sendEmail: jest.fn() }));

const { previewInvitation, roleLabel } = require('../saasMembershipService');

const TOKEN = 'c355c4d5c2d16c1c98d44e8bf71d7dcd';

describe('previewInvitation', () => {
  test('invitación pendiente vigente → salón, rol legible y correo', async () => {
    const seen = [];
    global.__previewClient = {
      query: async (sql, params) => {
        seen.push({ sql: String(sql).replace(/\s+/g, ' '), params });
        return { rows: [{
          status: 'PENDING', role: 'MEMBER', sub_rol: null,
          invite_email: 'glowappcolombia@outlook.com',
          invite_expires_at: new Date(Date.now() + 86400000),
          salon_nombre: 'salon prueba adrian',
        }] };
      },
    };
    const res = await previewInvitation(TOKEN);
    expect(res).toMatchObject({
      valid: true, status: 'pending', salon_nombre: 'salon prueba adrian',
      role: 'MEMBER', role_label: 'Empleado',
      invited_email: 'glowappcolombia@outlook.com',
      invited_email_masked: 'gl*************@outlook.com',
    });
    expect(seen[0].params[0]).toHaveLength(64); // sha256 del token
    expect(seen[0].sql).toContain("status IN ('PENDING','INVITED')");
    // business_profiles no tiene columna business_name (producción): la vista
    // previa no debe volver a referenciarla (provocaba 500).
    expect(seen[0].sql).not.toContain('business_name');
  });

  test('invitación vencida → valid false, status expired', async () => {
    global.__previewClient = {
      query: async () => ({ rows: [{
        status: 'PENDING', role: 'MEMBER', sub_rol: 'EMPLEADO',
        invite_email: 'a@b.co', invite_expires_at: new Date(Date.now() - 1000),
        salon_nombre: 'X',
      }] }),
    };
    await expect(previewInvitation(TOKEN)).resolves.toEqual({ valid: false, status: 'expired' });
  });

  test('token inexistente o ya aceptado → valid false, status not_found', async () => {
    global.__previewClient = { query: async () => ({ rows: [] }) };
    await expect(previewInvitation(TOKEN)).resolves.toEqual({ valid: false, status: 'not_found' });
  });

  test('formato inválido → 400', async () => {
    await expect(previewInvitation('abc')).rejects.toMatchObject({ status: 400 });
  });

  test('roleLabel traduce códigos internos a español', () => {
    expect(roleLabel('MEMBER')).toBe('Empleado');
    expect(roleLabel('MEMBER', 'EMPLEADO')).toBe('Empleado');
    expect(roleLabel('ADMIN', 'ADMINISTRADOR')).toBe('Administrador');
    expect(roleLabel('MANAGER', 'RECEPCIONISTA')).toBe('Recepción');
    expect(roleLabel('VIEWER')).toBe('Solo lectura');
    expect(roleLabel('OTRO')).toBe('Miembro del equipo');
  });
});
