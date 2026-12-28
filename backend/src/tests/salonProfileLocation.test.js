jest.mock('../config/db', () => ({ pool: { query: jest.fn() } }));
jest.mock('../config/tenantRouting', () => ({
  runAsSystem: jest.fn((_context, callback) => callback({ query: jest.fn() })),
}));

const tenantRouting = require('../config/tenantRouting');
const { getSalonProfile, updateSalonProfile } = require('../controllers/salonProfileController');

function response() {
  const res = { statusCode: 200, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  return res;
}

describe('perfil de salón: ubicación del mapa', () => {
  let client;

  beforeEach(() => {
    client = { query: jest.fn() };
    tenantRouting.runAsSystem.mockImplementation((_context, callback) => callback(client));
  });

  it('devuelve el estado de ubicación para explicar la elegibilidad del mapa', async () => {
    client.query.mockResolvedValue({ rows: [{ id: 17, location_enabled: false, location_public: true }] });
    const res = response();

    await getSalonProfile({ salonId: 17 }, res);

    expect(res.statusCode).toBe(200);
    expect(client.query.mock.calls[0][0]).toMatch(/location_enabled, location_public/);
  });

  it('guarda coordenadas confirmadas, punto PostGIS y visibilidad elegida', async () => {
    const llamadas = [];
    client.query.mockImplementation(async (sql, params = []) => {
      llamadas.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params });
      if (/pg_advisory_xact_lock/.test(sql)) return { rows: [] };
      if (/FOR UPDATE/.test(sql)) {
        return { rows: [{ id: 17, business_profile_id: null, nombre_salon: 'Salón', ciudad: 'Bogotá', latitude: null, longitude: null }] };
      }
      if (/UPDATE salones/.test(sql)) {
        return { rows: [{ id: 17, business_profile_id: null, nombre_salon: 'Salón', latitude: 4.65, longitude: -74.1, location_enabled: true, location_public: true }] };
      }
      if (/FROM salones WHERE id = \$1/.test(sql)) {
        return { rows: [{ id: 17, business_profile_id: null, nombre_salon: 'Salón', latitude: 4.65, longitude: -74.1, location_enabled: true, location_public: true }] };
      }
      if (/salon_name_history/.test(sql)) return { rows: [] };
      return { rows: [] };
    });
    const res = response();

    await updateSalonProfile({
      salonId: 17,
      body: { latitude: 4.65, longitude: -74.1, location_public: true },
    }, res);

    expect(res.statusCode).toBe(200);
    const update = llamadas.find((l) => /^UPDATE salones/.test(l.sql));
    expect(update).toBeTruthy();
    expect(update.sql).toMatch(/ST_SetSRID\(ST_MakePoint/);
    expect(update.sql).toMatch(/location_enabled =/);
    expect(update.params).toEqual([17, 4.65, -74.1, true]);
  });

  it('rechaza coordenadas fuera de rango sin escribir', async () => {
    const res = response();

    await updateSalonProfile({
      salonId: 17,
      body: { latitude: 91, longitude: -74.1, location_public: true },
    }, res);

    expect(res.statusCode).toBe(400);
    expect(client.query).not.toHaveBeenCalled();
  });

  it('no permite publicar una sede sin coordenadas existentes o nuevas', async () => {
    const llamadas = [];
    client.query.mockImplementation(async (sql) => {
      llamadas.push(String(sql).replace(/\s+/g, ' ').trim());
      if (/pg_advisory_xact_lock/.test(sql)) return { rows: [] };
      if (/FOR UPDATE/.test(sql)) {
        return { rows: [{ id: 17, business_profile_id: null, nombre_salon: 'Salón', ciudad: null, latitude: null, longitude: null }] };
      }
      // El UPDATE condicionado por latitude IS NOT NULL no toca filas.
      return { rows: [] };
    });
    const res = response();

    await updateSalonProfile({ salonId: 17, body: { location_public: true } }, res);

    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/Confirma una ubicación/);
    const update = llamadas.find((sql) => /^UPDATE salones/.test(sql));
    expect(update).toMatch(/latitude IS NOT NULL AND longitude IS NOT NULL/);
  });

  it('requiere que latitud y longitud se envíen juntas', async () => {
    const res = response();

    await updateSalonProfile({ salonId: 17, body: { latitude: 4.65 } }, res);

    expect(res.statusCode).toBe(400);
    expect(client.query).not.toHaveBeenCalled();
  });
});
