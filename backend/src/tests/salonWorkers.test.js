// Trabajadores del salón: comisión, adelantos y liquidación.
// Controlador con base falsa: interesan las reglas (comisión, adelantos, tipo de
// egreso en caja NOMINA/COMISION y que un movimiento se liquide una sola vez).

const {
  crearSalonWorkersController,
  periodoActual,
  rangoTimestamps,
} = require('../controllers/salonWorkersController');

function resMock() {
  const r = { statusCode: 200, body: null };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
}

function reqMock({ salonId = 21, workerId = 7, userId = 152, body = {}, query = {}, params = {} } = {}) {
  return {
    user: { id: userId },
    salonId,
    appAudience: 'salon',
    body,
    query,
    params: { salonId: String(salonId), workerId: String(workerId), ...params },
  };
}

function clientMock(opts = {}) {
  const llamadas = [];
  const ctx = opts.ctx || {
    id: 21,
    business_profile_id: 'salon-21',
    tenant_id: 'tenant-21',
    periodo_liquidacion: 'QUINCENA',
  };
  const membresia = opts.membresia || {
    user_id: 7,
    role: 'MEMBER',
    sub_rol: 'PRESTADOR_INDEPENDIENTE',
    comision_porcentaje: '40.00',
    recibe_pagos: true,
  };
  const base = {
    llamadas,
    query: async (sql, params) => {
      const limpio = sql.replace(/\s+/g, ' ').trim();
      llamadas.push({ sql: limpio, params: params || [] });
      if (/^SELECT s\.id, s\.business_profile_id, bp\.tenant_id/.test(limpio)) return { rows: [ctx] };
      if (/WHERE m\.business_profile_id = \$1 AND m\.user_id = \$2 AND m\.status = 'ACTIVE'/.test(limpio)) {
        return { rows: opts.sinMembresia ? [] : [membresia] };
      }
      if (/FROM memberships m LEFT JOIN usuarios u ON u\.id = m\.user_id/.test(limpio)) {
        return { rows: opts.miembros || [
          { user_id: 7, nombre: 'Sonia Herrera', role: 'MEMBER', sub_rol: 'EMPLEADO', comision_porcentaje: '60.00', recibe_pagos: true },
        ] };
      }
      if (/FROM salon_worker_payouts p WHERE p\.salon_id = \$1 AND p\.worker_id = \$2 AND p\.estado = 'PAGADA'/.test(limpio)) {
        return { rows: opts.liquidado ? [{
          liquidaciones: 1,
          id: 99, monto_bruto: '560000.00', comision_porcentaje: '60.00',
          monto_comision: '336000.00', monto_adelantos: '0.00', monto_neto: '336000.00', servicios: 2,
        }] : [{ liquidaciones: 0, servicios: 0 }] };
      }
      if (/^SELECT COUNT\(\*\)::int AS n, COALESCE\(SUM\(m\.monto\), 0\)::numeric AS bruto/.test(limpio)) {
        return { rows: [{ n: opts.serviciosPeriodo ?? 2, bruto: opts.brutoPeriodo || '560000.00' }] };
      }
      if (/SELECT COALESCE\(SUM\(monto\), 0\)::numeric AS total FROM salon_worker_advances/.test(limpio)) {
        return { rows: [{ total: '0' }] };
      }
      if (/pg_advisory_xact_lock/.test(limpio)) return { rows: [] };
      if (/SELECT COUNT\(\*\)::int AS n FROM salon_worker_payouts\s+WHERE salon_id = \$1 AND worker_id = \$2 AND estado = 'PAGADA'/.test(limpio)) {
        return { rows: [{ n: opts.yaLiquidado ? 1 : 0 }] };
      }
      if (/^SELECT m\.id, m\.monto FROM caja_movimientos m/.test(limpio)) {
        return { rows: opts.movimientos || [
          { id: 'mov-1', monto: '50000.00' },
          { id: 'mov-2', monto: '30000.00' },
        ] };
      }
      if (/SELECT id, monto FROM salon_worker_advances/.test(limpio)) {
        return { rows: opts.adelantos || [{ id: 11, monto: '20000.00' }] };
      }
      if (/^INSERT INTO salon_worker_payouts/.test(limpio)) {
        return { rows: [{ id: 7, voucher_ref: 'LP-21-20261216-AB12', pagado_en: new Date() }] };
      }
      if (/^INSERT INTO caja_movimientos/.test(limpio)) {
        return { rows: [{ id: 'caja-1', tipo: 'GASTO', monto: '1', metodo_pago: 'EFECTIVO', constancia_ref: 'CJ-21-1' }] };
      }
      if (/^INSERT INTO |^UPDATE /.test(limpio)) return { rows: [] };
      return { rows: [] };
    },
  };
  return base;
}

function ctl(client) {
  return crearSalonWorkersController({
    pool: { connect: async () => client },
    systemPool: null,
    runAsSystem: async (fn) => fn(client),
  });
}

describe('periodoActual — cortes de liquidación (hora Colombia)', () => {
  test('SEMANA: lunes a domingo', () => {
    const ref = new Date('2026-12-16T15:00:00Z'); // miércoles 10:00 Colombia
    const p = periodoActual('SEMANA', ref);
    expect(p.tipo).toBe('SEMANA');
    expect(new Date(`${p.desde}T12:00:00Z`).getUTCDay()).toBe(1); // lunes
    expect(new Date(`${p.hasta}T12:00:00Z`).getUTCDay()).toBe(0); // domingo
    expect(p.desde <= '2026-12-16' && p.hasta >= '2026-12-16').toBe(true);
  });

  test('QUINCENA: 1-15 y 16-fin de mes', () => {
    expect(periodoActual('QUINCENA', new Date('2026-12-05T15:00:00Z')))
      .toMatchObject({ desde: '2026-12-01', hasta: '2026-12-15' });
    expect(periodoActual('QUINCENA', new Date('2026-12-20T15:00:00Z')))
      .toMatchObject({ desde: '2026-12-16', hasta: '2026-12-31' });
    // 03:00 UTC del 16 es todavía 15 en Colombia (22:00) → primera quincena.
    expect(periodoActual('QUINCENA', new Date('2026-12-16T03:00:00Z')))
      .toMatchObject({ desde: '2026-12-01', hasta: '2026-12-15' });
  });

  test('MES: calendario completo', () => {
    expect(periodoActual('MES', new Date('2026-12-16T15:00:00Z')))
      .toMatchObject({ desde: '2026-12-01', hasta: '2026-12-31' });
  });

  test('rangoTimestamps valida formato', () => {
    expect(rangoTimestamps('2026-12-01', '2026-12-15')).toMatchObject({
      inicio: '2026-12-01T00:00:00.000-05:00',
      fin: '2026-12-15T23:59:59.999-05:00',
    });
    expect(rangoTimestamps('01/12/2026', '2026-12-15')).toBeNull();
  });
});

describe('POST /api/salon/:id/workers/:workerId/payouts', () => {
  test('PRESTADOR_INDEPENDIENTE: comisión 40% y egreso COMISION en caja por el neto', async () => {
    const client = clientMock();
    const res = resMock();
    await ctl(client).createPayout(
      reqMock({ body: { metodo_pago: 'EFECTIVO', periodo_desde: '2026-12-01', periodo_hasta: '2026-12-15' } }),
      res
    );

    expect(res.statusCode).toBe(201);
    // bruto 80.000 × 40% = 32.000; adelanto 20.000; neto 12.000
    expect(res.body.payout).toMatchObject({
      monto_bruto: 80000,
      comision_porcentaje: 40,
      monto_comision: 32000,
      monto_adelantos: 20000,
      monto_neto: 12000,
      concepto_caja: 'COMISION',
    });

    const insertCaja = client.llamadas.find((c) => c.sql.startsWith('INSERT INTO caja_movimientos'));
    expect(insertCaja).toBeTruthy();
    expect(insertCaja.sql).toContain("'GASTO'");
    // params: tenant, salon, concepto, descripcion, monto, metodo, persona, constancia, registrado_por, idem
    expect(insertCaja.params[2]).toBe('COMISION');
    expect(insertCaja.params[4]).toBe(12000);
    expect(insertCaja.params[6]).toBe(7);

    const insertItems = client.llamadas.filter((c) => c.sql.startsWith('INSERT INTO salon_worker_payout_items'));
    expect(insertItems).toHaveLength(2);
    // 50.000×40% = 20.000 y 30.000×40% = 12.000
    expect(insertItems.map((c) => c.params[3])).toEqual([20000, 12000]);

    const advUpdate = client.llamadas.find((c) => c.sql.startsWith("UPDATE salon_worker_advances SET estado = 'DESCONTADO'"));
    expect(advUpdate).toBeTruthy();
  });

  test('EMPLEADO: el egreso en caja es NOMINA', async () => {
    const client = clientMock({
      membresia: { user_id: 7, role: 'MEMBER', sub_rol: 'EMPLEADO', comision_porcentaje: '50.00', recibe_pagos: true },
      adelantos: [],
    });
    const res = resMock();
    await ctl(client).createPayout(
      reqMock({ body: { metodo_pago: 'TRANSFERENCIA', periodo_desde: '2026-12-01', periodo_hasta: '2026-12-15' } }),
      res
    );
    expect(res.statusCode).toBe(201);
    expect(res.body.payout).toMatchObject({
      monto_bruto: 80000, monto_comision: 40000, monto_adelantos: 0, monto_neto: 40000,
      concepto_caja: 'NOMINA',
    });
    const insertCaja = client.llamadas.find((c) => c.sql.startsWith('INSERT INTO caja_movimientos'));
    expect(insertCaja.params[2]).toBe('NOMINA');
    expect(insertCaja.params[4]).toBe(40000);
  });

  test('periodo ya liquidado con servicios nuevos → permite complemento por los pendientes (sin ALREADY_SETTLED)', async () => {
    const client = clientMock({
      yaLiquidado: true,
      movimientos: [{ id: 'mov-9', monto: '36000.00' }],
      adelantos: [],
    });
    const res = resMock();
    await ctl(client).createPayout(
      reqMock({ body: { periodo_desde: '2026-12-16', periodo_hasta: '2026-12-31' } }), res
    );
    expect(res.statusCode).toBe(201);
    expect(res.body.payout).toMatchObject({
      complemento: true,
      monto_bruto: 36000,
      monto_comision: 14400,
      monto_neto: 14400,
    });
    const insertPayout = client.llamadas.find((c) => c.sql.startsWith('INSERT INTO salon_worker_payouts'));
    expect(insertPayout.params[15]).toContain('Complemento');
    expect(insertPayout.params[16]).toBe('payout-21-7-2026-12-16-2026-12-31-mmov-9');
  });

  test('rechaza si no hay servicios por liquidar (aunque el periodo ya esté liquidado)', async () => {
    const res = resMock();
    await ctl(clientMock({ yaLiquidado: true, movimientos: [] })).createPayout(
      reqMock({ body: { periodo_desde: '2026-12-16', periodo_hasta: '2026-12-31' } }), res
    );
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('NO_SERVICES');
  });

  test('rechaza si no hay servicios por liquidar', async () => {
    const res = resMock();
    await ctl(clientMock({ movimientos: [] })).createPayout(
      reqMock({ body: { periodo_desde: '2026-12-01', periodo_hasta: '2026-12-15' } }), res
    );
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('NO_SERVICES');
  });

  test('rechaza si los adelantos cubren la comisión (neto <= 0) y no registra caja', async () => {
    const client = clientMock({ adelantos: [{ id: 11, monto: '20000.00' }, { id: 12, monto: '12000.00' }] });
    const res = resMock();
    await ctl(client).createPayout(
      reqMock({ body: { periodo_desde: '2026-12-01', periodo_hasta: '2026-12-15' } }), res
    );
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('NET_ZERO');
    expect(client.llamadas.find((c) => c.sql.startsWith('INSERT INTO caja_movimientos'))).toBeFalsy();
  });

  test('un adelanto mayor que la comisión no se aplica (queda pendiente)', async () => {
    const client = clientMock({ adelantos: [{ id: 11, monto: '40000.00' }] });
    const res = resMock();
    await ctl(client).createPayout(
      reqMock({ body: { periodo_desde: '2026-12-01', periodo_hasta: '2026-12-15' } }), res
    );
    expect(res.statusCode).toBe(201);
    expect(res.body.payout.monto_adelantos).toBe(0);
    expect(res.body.payout.monto_neto).toBe(32000);
  });
});

describe('PUT /api/salon/:id/workers/payout-period', () => {
  test('valida periodo', async () => {
    const res = resMock();
    await ctl(clientMock()).updatePayoutPeriod(reqMock({ body: { periodo: 'DIARIO' } }), res);
    expect(res.statusCode).toBe(400);
  });

  test('guarda SEMANA/QUINCENA/MES', async () => {
    const client = clientMock();
    const res = resMock();
    await ctl(client).updatePayoutPeriod(reqMock({ body: { periodo: 'mes' } }), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.periodo).toBe('MES');
    const upd = client.llamadas.find((c) => c.sql.startsWith('UPDATE business_profiles SET periodo_liquidacion'));
    expect(upd.params).toEqual(['MES', 'salon-21']);
  });
});

describe('PUT /api/salon/:id/workers/:workerId/config', () => {
  test('valida comisión 0-100', async () => {
    const res = resMock();
    await ctl(clientMock()).updateWorkerConfig(reqMock({ body: { comision_porcentaje: 120 } }), res);
    expect(res.statusCode).toBe(400);
  });

  test('rechaza si el usuario no es miembro activo', async () => {
    const res = resMock();
    await ctl(clientMock({ sinMembresia: true })).updateWorkerConfig(
      reqMock({ body: { comision_porcentaje: 40 } }), res
    );
    expect(res.statusCode).toBe(404);
  });
});

describe('GET /api/salon/:id/workers/liquidaciones', () => {
  test('periodo sin liquidar: calcula bruto, comisión y neto', async () => {
    const res = resMock();
    await ctl(clientMock()).getLiquidaciones(
      reqMock({ query: { desde: '2026-12-01', hasta: '2026-12-15' } }), res
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.workers).toHaveLength(1);
    expect(res.body.workers[0]).toMatchObject({
      nombre: 'Sonia Herrera', servicios: 2, bruto: 560000,
      comision: 336000, neto: 336000, ya_liquidado: false,
    });
    expect(res.body.totales).toMatchObject({ bruto: 560000, comision: 336000, neto: 336000 });
  });

  test('periodo ya pagado: conserva las cifras reales de la liquidación (no queda en 0)', async () => {
    const res = resMock();
    await ctl(clientMock({ liquidado: true, serviciosPeriodo: 0, brutoPeriodo: '0' })).getLiquidaciones(
      reqMock({ query: { desde: '2026-12-01', hasta: '2026-12-15' } }), res
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.workers[0]).toMatchObject({
      servicios: 2, bruto: 560000, comision: 336000, neto: 336000, ya_liquidado: true,
    });
    expect(res.body.totales).toMatchObject({ bruto: 560000, comision: 336000, neto: 336000 });
  });

  test('incluye al dueño con worker_type de prestador/empleado', async () => {
    const res = resMock();
    const client = clientMock({
      brutoPeriodo: '0', serviciosPeriodo: 0,
      miembros: [
        { user_id: 1, nombre: 'Diego Dueño', role: 'OWNER', sub_rol: 'DUEÑO', comision_porcentaje: null, recibe_pagos: false, worker_type: 'PRESTADOR_SERVICIO' },
        { user_id: 9, nombre: 'Recep', role: 'MANAGER', sub_rol: 'RECEPCIONISTA', comision_porcentaje: null, recibe_pagos: false, worker_type: null },
      ],
    });
    await ctl(client).getLiquidaciones(
      reqMock({ query: { desde: '2026-12-01', hasta: '2026-12-15' } }), res
    );
    expect(res.statusCode).toBe(200);
    const nombres = res.body.workers.map((w) => w.nombre);
    expect(nombres).toContain('Diego Dueño');
    expect(nombres).not.toContain('Recep');
  });

  test('incluye al dueño con servicios aunque recibe_pagos=false y worker_type null', async () => {
    const res = resMock();
    const client = clientMock({
      miembros: [
        { user_id: 152, nombre: 'Adrian Romero', role: 'OWNER', sub_rol: 'DUEÑO', comision_porcentaje: null, recibe_pagos: false, worker_type: null },
      ],
    });
    await ctl(client).getLiquidaciones(
      reqMock({ query: { desde: '2026-12-01', hasta: '2026-12-15' } }), res
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.workers).toHaveLength(1);
    expect(res.body.workers[0]).toMatchObject({
      nombre: 'Adrian Romero', bruto: 560000, comision: 560000, neto: 560000, ya_liquidado: false,
    });
  });

  test('periodo YA liquidado pero con servicios cobrados después: muestra snapshot + pendientes', async () => {
    const res = resMock();
    await ctl(clientMock({
      liquidado: true,
      serviciosPeriodo: 7,
      brutoPeriodo: '379000.00',
      miembros: [
        { user_id: 64, nombre: 'Sonia Herrera', role: 'MEMBER', sub_rol: 'EMPLEADO', comision_porcentaje: '60.00', recibe_pagos: true },
      ],
    })).getLiquidaciones(
      reqMock({ query: { desde: '2026-12-16', hasta: '2026-12-31' } }), res
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.workers[0]).toMatchObject({
      servicios: 2, bruto: 560000, comision: 336000, neto: 336000, ya_liquidado: true,
      tiene_pendientes: true,
      pendientes: { servicios: 7, bruto: 379000, comision: 227400, neto: 227400 },
    });
    expect(res.body.totales_pendientes).toMatchObject({ servicios: 7, bruto: 379000, comision: 227400, neto: 227400 });
  });
});
