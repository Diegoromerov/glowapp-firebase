#!/usr/bin/env node
/**
 * backend/scripts/limpiaAura.js
 *
 * Marca como vencidas las propuestas de Aura que pasaron su `expira_en` y como
 * error las ejecuciones EN_CURSO colgadas (ver auraCleanupService.js).
 *
 * Uso local / Railway:
 *   node scripts/limpiaAura.js            → ejecuta y muestra conteos
 *   node scripts/limpiaAura.js --conteo   → solo cuenta (no modifica nada)
 *
 * Es idempotente: se puede correr a mano o desde un cron.
 */

const { Client } = require('pg');
const { limpiarAuraVencidas } = require('../src/services/auraCleanupService');

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error('Falta DATABASE_URL');
    process.exit(1);
  }
  const soloConteo = process.argv.includes('--conteo');
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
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
