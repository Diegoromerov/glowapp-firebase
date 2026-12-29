#!/usr/bin/env node
/**
 * repairAtSalonPaidWithoutCaja.js
 *
 * D3.4 · D11 (aprobado por Diego) — Repara citas AT_SALON que quedaron
 * `payment_status='paid'` SIN movimiento en `caja_movimientos` (casos conocidos
 * en producción: citas #21 y #23 de Sonia en salon-21), y las deja en
 * `estado='COMPLETADA'` con `completed_at`.
 *
 * Uso:
 *   node backend/scripts/repairAtSalonPaidWithoutCaja.js            (simulación)
 *   node backend/scripts/repairAtSalonPaidWithoutCaja.js --apply    (escribe)
 *   node backend/scripts/repairAtSalonPaidWithoutCaja.js --apply --salon=21
 *
 * Seguro de repetir: el ingreso se inserta con idempotency_key
 * `booking-<id>-pay-at-salon-backfill` y ON CONFLICT DO NOTHING.
 */
'use strict';

require('dotenv').config();

const crypto = require('crypto');
const { nuevaConstancia } = require('../src/controllers/cajaController');

/**
 * Citas AT_SALON pagadas sin ingreso en caja (excluye canceladas/no-asistió).
 * @returns {Promise<Array<object>>}
 */
async function encontrarCitasSinCaja(client, { salonId = null } = {}) {
  const res = await client.query(
    `SELECT b.id AS booking_id, b.salon_id, b.provider_id, b.valor_bruto,
            b.scheduled_at, b.completed_at, b.estado, b.payment_status,
            s.name AS service_name, sal.id_dueno, bp.tenant_id
       FROM bookings b
       JOIN salones sal ON sal.id = b.salon_id
       JOIN business_profiles bp ON bp.id = sal.business_profile_id
       LEFT JOIN services s ON s.id = b.service_id
      WHERE b.payment_mode = 'AT_SALON'
        AND b.payment_status = 'paid'
        AND b.estado::text NOT IN ('CANCELADA', 'CANCELLED', 'NO_ASISTIO')
        AND ($1::int IS NULL OR b.salon_id = $1)
        AND NOT EXISTS (
          SELECT 1 FROM caja_movimientos cm WHERE cm.booking_id = b.id
        )
      ORDER BY b.scheduled_at ASC, b.id ASC`,
    [salonId]
  );
  return res.rows || [];
}

async function repararCitasSinCaja(client, { dryRun = true, salonId = null } = {}) {
  const pendientes = await encontrarCitasSinCaja(client, { salonId });
  const detalle = [];

  for (const cita of pendientes) {
    const bookingId = String(cita.booking_id);
    const monto = Number(cita.valor_bruto);
    if (!Number.isFinite(monto) || monto <= 0) {
      detalle.push({ booking_id: bookingId, salon_id: cita.salon_id, accion: 'omitida', motivo: 'valor_bruto inválido' });
      continue;
    }
    const entrada = {
      booking_id: bookingId,
      salon_id: cita.salon_id,
      provider_id: cita.provider_id,
      servicio: cita.service_name || 'Servicio',
      monto,
      scheduled_at: cita.scheduled_at,
    };
    if (dryRun) {
      detalle.push({ ...entrada, accion: 'simulada' });
      continue;
    }

    const idempotencyKey = `booking-${bookingId}-pay-at-salon-backfill`;
    const descripcion = `Cita ${cita.service_name || 'Servicio'} marcada como pagada en el salón (reparación caja)`;
    const requestHash = crypto
      .createHash('sha256')
      .update(JSON.stringify({ booking_id: bookingId, salon_id: cita.salon_id, monto, motivo: 'backfill-caja' }))
      .digest('hex');
    const registradoPor = Number(cita.id_dueno || cita.provider_id || 0);

    const mov = await client.query(
      `INSERT INTO caja_movimientos
         (tenant_id, salon_id, tipo, concepto, descripcion, monto, metodo_pago,
          persona_id, booking_id, constancia_ref, registrado_por, fecha_movimiento,
          idempotency_key, request_hash)
       VALUES ($1, $2, 'INGRESO', 'SERVICIO', $3, $4, 'EFECTIVO', $5, $6, $7, $8,
               COALESCE($9::timestamptz, NOW()), $10, $11)
       ON CONFLICT (tenant_id, salon_id, idempotency_key)
         WHERE idempotency_key IS NOT NULL DO NOTHING
       RETURNING id, constancia_ref, monto`,
      [
        cita.tenant_id, cita.salon_id, descripcion, monto, cita.provider_id || null,
        bookingId, nuevaConstancia(cita.salon_id), registradoPor, cita.scheduled_at,
        idempotencyKey, requestHash,
      ]
    );
    await client.query(
      `UPDATE bookings
          SET estado = 'COMPLETADA',
              completed_at = COALESCE(completed_at, scheduled_at, NOW()),
              updated_at = NOW()
        WHERE id = $1 AND salon_id = $2`,
      [bookingId, cita.salon_id]
    );
    detalle.push({
      ...entrada,
      accion: mov.rows[0] ? 'reparada' : 'ya_existia',
      movimiento_id: mov.rows[0] ? mov.rows[0].id : null,
    });
  }

  return {
    dry_run: dryRun,
    total_pendientes: pendientes.length,
    reparadas: detalle.filter((d) => d.accion === 'reparada').length,
    simuladas: detalle.filter((d) => d.accion === 'simulada').length,
    detalle,
  };
}

async function main() {
  const argv = process.argv.slice(2);
  const apply = argv.includes('--apply');
  const salonArg = argv.find((a) => a.startsWith('--salon='));
  const salonId = salonArg ? Number(salonArg.split('=')[1]) : null;
  if (salonArg && (!Number.isSafeInteger(salonId) || salonId <= 0)) {
    console.error('❌ --salon debe ser un entero positivo');
    process.exit(1);
  }

  const { pool, systemPool } = require('../src/config/db');
  const { runAsSystem } = require('../src/config/tenantRouting');

  const result = await runAsSystem({ pool, systemPool }, (client) =>
    repararCitasSinCaja(client, { dryRun: !apply, salonId })
  );

  console.log(`Modo: ${result.dry_run ? 'SIMULACIÓN (usa --apply para escribir)' : 'APLICADO'}`);
  console.log(`Citas AT_SALON pagadas sin caja: ${result.total_pendientes}`);
  for (const d of result.detalle) {
    console.log(`  · ${d.booking_id} (salon ${d.salon_id}) ${d.servicio} $${Number(d.monto).toLocaleString('es-CO')} → ${d.accion}${d.motivo ? ` (${d.motivo})` : ''}`);
  }
  console.log(`Resumen: reparadas=${result.reparadas} simuladas=${result.simuladas}`);
  process.exit(0);
}

if (require.main === module) {
  main().catch((error) => {
    console.error('❌ Error en la reparación:', error.message);
    process.exit(1);
  });
}

module.exports = { encontrarCitasSinCaja, repararCitasSinCaja };
