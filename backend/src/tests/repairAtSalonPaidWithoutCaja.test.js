// backend/src/tests/repairAtSalonPaidWithoutCaja.test.js
//
// Fase 1 (T1.3) — script de reparación de citas AT_SALON pagadas sin caja.

'use strict';

const { encontrarCitasSinCaja, repararCitasSinCaja } = require('../../scripts/repairAtSalonPaidWithoutCaja');

const BOOKING_ID = '11111111-2222-4333-8444-555555555555';

const citaHuerfana = {
  booking_id: BOOKING_ID,
  salon_id: 21,
  provider_id: 64,
  valor_bruto: '85000.00',
  scheduled_at: new Date('2026-12-17T15:00:00-05:00'),
  completed_at: null,
  estado: 'CONFIRMADA',
  payment_status: 'paid',
  service_name: 'Alisado',
  id_dueno: 10,
  tenant_id: 'tenant-1',
};

function clienteFalso(reglas) {
  const llamadas = [];
  return {
    llamadas,
    query: async (sql, params = []) => {
      const limpio = String(sql).replace(/\s+/g, ' ').trim();
      llamadas.push({ sql: limpio, params });
      for (const [re, valor] of reglas) {
        if (re.test(limpio)) return typeof valor === 'function' ? valor(params, limpio) : valor;
      }
      return { rows: [] };
    },
  };
}

describe('repairAtSalonPaidWithoutCaja', () => {
  test('encuentra solo citas AT_SALON pagadas sin movimiento en caja', async () => {
    const client = clienteFalso([
      [/FROM bookings b JOIN salones sal/, { rows: [citaHuerfana] }],
    ]);
    const rows = await encontrarCitasSinCaja(client);
    expect(rows).toHaveLength(1);
    expect(client.llamadas[0].sql).toContain("b.payment_mode = 'AT_SALON'");
    expect(client.llamadas[0].sql).toContain("b.payment_status = 'paid'");
    expect(client.llamadas[0].sql).toContain('NOT EXISTS ( SELECT 1 FROM caja_movimientos');
  });

  test('dry-run: reporta la cita sin escribir nada', async () => {
    const client = clienteFalso([
      [/FROM bookings b JOIN salones sal/, { rows: [citaHuerfana] }],
    ]);
    const res = await repararCitasSinCaja(client, { dryRun: true });
    expect(res).toMatchObject({ dry_run: true, total_pendientes: 1, reparadas: 0, simuladas: 1 });
    expect(client.llamadas.some((c) => c.sql.startsWith('INSERT') || c.sql.startsWith('UPDATE'))).toBe(false);
  });

  test('--apply: registra el ingreso (idempotente) y completa la cita', async () => {
    const client = clienteFalso([
      [/FROM bookings b JOIN salones sal/, { rows: [citaHuerfana] }],
      [/INSERT INTO caja_movimientos/, { rows: [{ id: 'mov-1', constancia_ref: 'CJ-21-X', monto: '85000.00' }] }],
    ]);
    const res = await repararCitasSinCaja(client, { dryRun: false });
    expect(res).toMatchObject({ dry_run: false, total_pendientes: 1, reparadas: 1 });
    const ins = client.llamadas.find((c) => c.sql.startsWith('INSERT INTO caja_movimientos'));
    expect(ins.sql).toContain("'INGRESO', 'SERVICIO'");
    expect(ins.params[3]).toBe(85000);
    expect(ins.params[9]).toBe(`booking-${BOOKING_ID}-pay-at-salon-backfill`);
    expect(ins.params[7]).toBe(10); // registrado_por = dueño del salón
    const upd = client.llamadas.find((c) => c.sql.startsWith('UPDATE bookings'));
    expect(upd.sql).toContain("estado = 'COMPLETADA'");
    expect(upd.sql).toContain('completed_at = COALESCE(completed_at, scheduled_at, NOW())');
  });
});
