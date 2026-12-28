'use strict';

// Nombre comercial visible del salón: reglas (3..60, sin URLs/teléfonos,
// único entre salones, 2 cambios aprobados por año, sospechoso → revisión) e
// historial. Endpoint: PATCH /api/salon/:salonId/profile

jest.mock('../config/db', () => ({ pool: { query: jest.fn() } }));
jest.mock('../config/tenantRouting', () => ({
  runAsSystem: jest.fn((_context, callback) => callback({ query: jest.fn() })),
}));

const tenantRouting = require('../config/tenantRouting');
const { updateSalonProfile } = require('../controllers/salonProfileController');
const svc = require('../services/salonNameService');

function response() {
  const res = { statusCode: 200, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  return res;
}

const BASE_CURRENT = {
  id: 17, business_profile_id: 'bp-1', nombre_salon: 'Salón Actual',
  ciudad: 'Bogotá', latitude: 4.6, longitude: -74.1,
};

function fakeClient(opts = {}) {
  const estado = { current: { ...BASE_CURRENT, ...(opts.current || {}) }, llamadas: [] };
  estado.query = jest.fn(async (sql, params = []) => {
    const limpio = String(sql).replace(/\s+/g, ' ').trim();
    estado.llamadas.push({ sql: limpio, params });
    if (/pg_advisory_xact_lock/.test(sql)) return { rows: [] };
    if (/FROM salones WHERE id = \$1 FOR UPDATE/.test(sql)) return { rows: [estado.current] };
    if (/^UPDATE salones/.test(limpio)) {
      const m = limpio.match(/nombre_salon = \$(\d+)/);
      if (m && params[Number(m[1]) - 1]) estado.current.nombre_salon = params[Number(m[1]) - 1];
      return { rows: [estado.current] };
    }
    if (/^UPDATE business_profiles/.test(limpio)) return { rows: [] };
    if (/salon_name_history/.test(sql)) {
      if (/INSERT INTO salon_name_history/.test(sql)) return { rows: [{ id: 'hist-1' }] };
      if (/estado = 'pendiente'/.test(sql)) return { rows: opts.pending || [] };
      if (/estado = 'aprobado'/.test(sql)) return { rows: opts.approved || [] };
      return { rows: opts.history || [] };
    }
    if (/SELECT id, nombre_salon FROM salones WHERE id <> \$1/.test(sql)) return { rows: opts.others || [] };
    if (/SELECT id, business_profile_id, nombre_salon, nit, direccion/.test(sql)) return { rows: [estado.current] };
    return { rows: [] };
  });
  return estado;
}

async function patch(body, opts = {}) {
  const client = fakeClient(opts);
  tenantRouting.runAsSystem.mockImplementation((_context, callback) => callback(client));
  const res = response();
  await updateSalonProfile({ salonId: 17, user: { id: 152 }, body }, res);
  return { res, client };
}

describe('salonNameService (reglas puras)', () => {
  test('validateDisplayName: normaliza espacios y rechaza vacío/corto/largo/URLs/teléfonos', () => {
    expect(svc.validateDisplayName('  Salón   Bella  ')).toEqual({ ok: true, value: 'Salón Bella' });
    expect(svc.validateDisplayName('   ').ok).toBe(false);
    expect(svc.validateDisplayName('ab').ok).toBe(false);
    expect(svc.validateDisplayName('x'.repeat(61)).ok).toBe(false);
    expect(svc.validateDisplayName('www.mi-salon.com').ok).toBe(false);
    expect(svc.validateDisplayName('salon@correo.com').ok).toBe(false);
    expect(svc.validateDisplayName('llama al 320 455 2842').ok).toBe(false);
    expect(svc.validateDisplayName('Salón 21').ok).toBe(true);
  });

  test('nameKey ignora mayúsculas, tildes y signos', () => {
    expect(svc.nameKey('Salón Bella Peluquería')).toBe('salon bella peluqueria');
    expect(svc.nameKey('  SALON   bella- peluqueria ')).toBe('salon bella peluqueria');
  });

  test('detectSuspiciousName: marcas/oficial/mayúsculas sostenidas/símbolos van a revisión', () => {
    expect(svc.detectSuspiciousName('Salón Bella').suspicious).toBe(false);
    expect(svc.detectSuspiciousName('Salón Oficial GlowApp').suspicious).toBe(true);
    expect(svc.detectSuspiciousName('NIKE STORE').suspicious).toBe(true);
    expect(svc.detectSuspiciousName('TODO EN MAYUSCULAS').suspicious).toBe(true);
    expect(svc.detectSuspiciousName('Salón ✨💅🔥 Bella').suspicious).toBe(true);
  });
});

describe('PATCH perfil: nombre comercial', () => {
  test('cambio normal se aprueba: actualiza salones y business_profiles y deja historial', async () => {
    const { res, client } = await patch({ nombre_salon: 'Salón Bella' });
    expect(res.statusCode).toBe(200);
    expect(res.body.name_status).toBe('aprobado');
    expect(res.body.salon.nombre_salon).toBe('Salón Bella');

    const insert = client.llamadas.find((l) => /INSERT INTO salon_name_history/.test(l.sql));
    expect(insert).toBeTruthy();
    expect(insert.params).toEqual([17, 'Salón Actual', 'Salón Bella', 152]);
    expect(insert.sql).toContain("'aprobado'");
    expect(insert.sql).toContain("'dueno'");

    const updateSalon = client.llamadas.find((l) => /^UPDATE salones/.test(l.sql));
    expect(updateSalon.sql).toContain('nombre_salon =');
    expect(updateSalon.params).toContain('Salón Bella');

    const updateBp = client.llamadas.find((l) => /^UPDATE business_profiles/.test(l.sql));
    expect(updateBp).toBeTruthy();
    expect(updateBp.params).toEqual(['bp-1', 'Salón Bella']);
  });

  test('nombre sospechoso queda pendiente y NO cambia el salón', async () => {
    const { res, client } = await patch({ nombre_salon: 'Salón OFICIAL GlowApp' });
    expect(res.statusCode).toBe(200);
    expect(res.body.name_status).toBe('pendiente');
    expect(res.body.name_message).toMatch(/revisión/);
    expect(res.body.salon.nombre_salon).toBe('Salón Actual');

    const insert = client.llamadas.find((l) => /INSERT INTO salon_name_history/.test(l.sql));
    expect(insert.sql).toContain("'pendiente'");
    expect(insert.params[2]).toBe('Salón OFICIAL GlowApp');
    expect(insert.params[3]).toMatch(/oficial|mayúsculas/);
    expect(client.llamadas.some((l) => /^UPDATE salones/.test(l.sql) && /nombre_salon/.test(l.sql))).toBe(false);
  });

  test('rechaza nombre ya usado por otro salón (sin distinguir mayúsculas/tildes)', async () => {
    const { res, client } = await patch(
      { nombre_salon: 'Salón Bella' },
      { others: [{ id: 18, nombre_salon: 'salon bella' }] }
    );
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('SALON_NAME_TAKEN');
    expect(client.llamadas.some((l) => /INSERT INTO salon_name_history/.test(l.sql))).toBe(false);
  });

  test('rechaza cuando ya usó los 2 cambios aprobados del año', async () => {
    const hace = (dias) => new Date(Date.now() - dias * 86400000).toISOString();
    const { res } = await patch(
      { nombre_salon: 'Salón Nuevo' },
      { approved: [{ creado_en: hace(40) }, { creado_en: hace(10) }] }
    );
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('SALON_NAME_CHANGE_LIMIT');
    expect(res.body.proximo_cambio_permitido).toBeTruthy();
    expect(res.body.error).toMatch(/2 cambios de nombre permitidos/);
  });

  test('rechaza si ya hay una solicitud pendiente de revisión', async () => {
    const { res } = await patch(
      { nombre_salon: 'Salón Nuevo' },
      { pending: [{ id: 'h1', nombre_nuevo: 'Otro', motivo_revision: 'x', creado_en: new Date() }] }
    );
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('SALON_NAME_CHANGE_PENDING');
  });

  test('rechaza nombres inválidos (vacío, corto, URL, teléfono) sin escribir historial', async () => {
    for (const nombre of ['   ', 'ab', 'www.misalon.com', 'llama al 320 455 2842']) {
      const { res, client } = await patch({ nombre_salon: nombre });
      expect(res.statusCode).toBe(400);
      expect(res.body.code).toBe('SALON_NAME_INVALID');
      expect(client.llamadas.some((l) => /INSERT INTO salon_name_history/.test(l.sql))).toBe(false);
    }
  });

  test('si el nombre no cambió no consume cupo ni crea historial', async () => {
    const { res, client } = await patch({ nombre_salon: '  Salón   Actual ' });
    expect(res.statusCode).toBe(200);
    expect(res.body.name_status).toBe('sin_cambio');
    expect(client.llamadas.some((l) => /INSERT INTO salon_name_history/.test(l.sql))).toBe(false);
  });
});
