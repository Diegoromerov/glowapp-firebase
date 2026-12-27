#!/usr/bin/env node
/**
 * backend/scripts/limpiaAura.js
 *
 * Mantenimiento de Aura en dos modos:
 *   · Vencidas (por defecto): marca como RECHAZADA las propuestas que pasaron
 *     su `expira_en` y como ERROR las ejecuciones EN_CURSO colgadas
 *     (ver auraCleanupService.limpiarAuraVencidas).
 *   · Retención (--retencion o --dias N): borra en lotes las consultas de Aura
 *     y las propuestas resueltas con más de N días (default 90)
 *     (ver auraCleanupService.limpiaRetencion).
 *
 * Uso local / Railway:
 *   node scripts/limpiaAura.js                                  → limpia vencidas
 *   node scripts/limpiaAura.js --conteo                         → solo cuenta vencidas
 *   node scripts/limpiaAura.js --dias 90 --dry-run              → cuenta lo que borraría la retención
 *   node scripts/limpiaAura.js --dias 90                        → aplica retención en lotes
 *
 * Es idempotente: se puede correr a mano o desde un cron.
 */

const { Client } = require('pg');
const { limpiarAuraVencidas, limpiaRetencion } = require('../src/services/auraCleanupService');

const LOTE = 500;

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error('Falta DATABASE_URL');
    process.exit(1);
  }
  const args = process.argv.slice(2);
  const soloConteo = args.includes('--conteo');
  const dryRun = args.includes('--dry-run') || soloConteo;
  const iDias = args.indexOf('--dias');
  const retencion = args.includes('--retencion') || iDias >= 0;
  let dias = 90;
  if (iDias >= 0) {
    dias = Math.floor(Number(args[iDias + 1]));
    if (!Number.isFinite(dias) || dias < 1 || dias > 3650) {
      console.error('--dias debe ser un entero entre 1 y 3650');
      process.exit(1);
    }
  }
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    if (retencion) {
      if (dryRun) {
        const r = await client.query(`
          SELECT
            (SELECT COUNT(*) FROM salon_aura_queries
              WHERE creado_en < NOW() - INTERVAL '${dias} days')::int AS consultas,
            (SELECT COUNT(*) FROM salon_aura_actions
              WHERE estado IN ('EJECUTADA','RECHAZADA','ERROR')
                AND COALESCE(ejecutado_en, creado_en) < NOW() - INTERVAL '${dias} days')::int AS acciones`);
        console.log('RETENCION_DRY_RUN', JSON.stringify({ ...r.rows[0], dias }));
        return;
      }
      const total = { consultas: 0, acciones: 0 };
      for (let vuelta = 0; vuelta < 40; vuelta += 1) {
        await client.query('BEGIN');
        await client.query('SET LOCAL ROLE app_system');
        const res = await limpiaRetencion(client, { dias, limite: LOTE });
        await client.query('COMMIT');
        total.consultas += res.consultas;
        total.acciones += res.acciones;
        if (res.consultas < LOTE && res.acciones < LOTE) break;
      }
      console.log('RETENCION', JSON.stringify({ ...total, dias }));
      return;
    }
    if (soloConteo) {
      const r = await client.query(`
        SELECT
          COUNT(*) FILTER (WHERE estado = 'PROPUESTA' AND expira_en IS NOT NULL AND expira_en < NOW())::int AS expiradas,
          COUNT(*) FILTER (WHERE estado IN ('PROPUESTA','EN_CURSO'))::int AS pendientes,
          COUNT(*) FILTER (WHERE estado = 'EN_CURSO' AND en_curso_desde IS NOT NULL AND en_curso_desde < NOW() - INTERVAL '2 minutes')::int AS colgadas
          FROM salon_aura_actions`);
      console.log('CONTEOS', JSON.stringify(r.rows[0]));
      return;
    }
    await client.query('BEGIN');
    const res = await limpiarAuraVencidas(client);
    await client.query('COMMIT');
    console.log('LIMPIADAS', JSON.stringify(res));
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    console.error('ERROR:', e.message);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error('ERROR:', e.message);
  process.exit(1);
});
