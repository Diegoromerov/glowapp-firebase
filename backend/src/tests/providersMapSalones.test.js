const mockPool = { query: jest.fn() };

jest.mock('../config/db', () => ({
  pool: mockPool,
  systemPool: mockPool,
  getDbStatus: () => ({
    servingFabricatedData: false,
    pgAvailable: true,
    memoryFallbackAllowed: true,
  }),
}));

jest.mock('../config/tenantRouting', () => ({
  runAsSystem: jest.fn((_deps, cb) => cb(mockPool)),
  runInTenantTransaction: jest.fn(),
}));

const providerController = require('../controllers/providerController');

function resMock() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => {
    res.statusCode = c;
    return res;
  };
  res.json = (b) => {
    res.body = b;
    return res;
  };
  return res;
}

const Q = { lat: '4.65', lon: '-74.05', radius: '20000' };

describe('GET /api/providers — salones y prestadores en el mapa', () => {
  beforeEach(() => {
    mockPool.query.mockReset();
  });

  test('la consulta de salones acepta geometría o lat/lng (no exige s.ubicacion)', async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [] });
    const res = resMock();

    await providerController.getProviders({ query: Q }, res);

    expect(mockPool.query).toHaveBeenCalledTimes(1);
    const sql = mockPool.query.mock.calls[0][0];
    expect(sql).toContain('CROSS JOIN LATERAL');
    expect(sql).toContain(
      'ST_MakePoint(s.longitude::double precision, s.latitude::double precision)'
    );
    expect(sql).toContain('pt.punto IS NOT NULL');
    expect(sql).toContain('ST_DWithin(\n              pt.punto');
    expect(sql).not.toContain('AND s.ubicacion IS NOT NULL');
    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
  });

  test('mapea salones con is_salon y coordenadas numéricas redondeadas', async () => {
    mockPool.query.mockResolvedValueOnce({
      rows: [
        {
          id: 'salon_21',
          full_name: 'Salón Prueba',
          business_name: 'Salón Prueba',
          is_salon: true,
          latitude: '4.66123',
          longitude: '-74.11234',
          distance_meters: '1234.6',
          rating_avg: null,
          rating_count: 0,
          can_receive_bookings: true,
        },
      ],
    });
    const res = resMock();

    await providerController.getProviders({ query: Q }, res);

    expect(res.body.count).toBe(1);
    const salon = res.body.data[0];
    expect(salon.is_salon).toBe(true);
    expect(salon.latitude).toBeCloseTo(4.66123, 5);
    expect(salon.longitude).toBeCloseTo(-74.11234, 5);
    expect(salon.distance_meters).toBe(1235);
  });

  test('no inventa un pin en Bogotá cuando una fila llega sin coordenadas', async () => {
    mockPool.query.mockResolvedValueOnce({
      rows: [
        {
          id: 'salon_99',
          full_name: 'Salón sin punto',
          is_salon: true,
          latitude: null,
          longitude: null,
          distance_meters: 0,
        },
        {
          id: 'salon_21',
          full_name: 'Salón con punto',
          is_salon: true,
          latitude: 4.66,
          longitude: -74.11,
          distance_meters: 900,
        },
      ],
    });
    const res = resMock();

    await providerController.getProviders({ query: Q }, res);

    expect(res.body.count).toBe(1);
    expect(res.body.data[0].id).toBe('salon_21');
    expect(res.body.data.some((p) => p.latitude === 4.6097)).toBe(false);
  });

  test('prestador individual conserva su distancia y coordenadas', async () => {
    mockPool.query
      .mockResolvedValueOnce({
        rows: [
          {
            id: '77',
            full_name: 'Ana Prestadora',
            business_name: 'Ana Studio',
            is_salon: false,
            latitude: 4.6505,
            longitude: -74.0502,
            distance_meters: 250.4,
            rating_avg: 4.8,
            rating_count: 10,
            can_receive_bookings: true,
          },
        ],
      })
      .mockResolvedValue({ rows: [] });
    const res = resMock();

    await providerController.getProviders({ query: Q }, res);

    expect(res.body.count).toBe(1);
    expect(res.body.data[0]).toEqual(
      expect.objectContaining({
        id: '77',
        is_salon: false,
        distance_meters: 250,
      })
    );
    expect(res.body.data[0].latitude).toBeCloseTo(4.6505, 4);
  });
});
