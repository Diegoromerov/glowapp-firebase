#!/usr/bin/env node
/**
 * backend/scripts/checkSalonesMapa.js
 *
 * Diagnóstico SOLO LECTURA: qué salones pueden aparecer en el mapa público del
 * cliente (`GET /api/providers`) y cuáles quedan fuera por datos que faltan.
 * No modifica nada.
 *
 * Uso local:  DATABASE_URL=postgres://... node scripts/checkSalonesMapa.js
 * Uso en Railway: railway ssh ... (ver README/plan) o
 *   railway run node scripts/checkSalonesMapa.js
 */

const { Client } = require('pg');

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error('Falta DATABASE_URL');
    process.exit(1);
  }
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const { rows } = await client.query(`
      SELECT s.id,
             s.nombre_salon,
             s.ciudad,
             (s.ubicacion IS NOT NULL) AS tiene_geometria,
             s.latitude,
             s.longitude,
             s.location_enabled,
             s.location_public,
             COALESCE(bp.saas_plan, s.plan_saas, 'FREEMIUM') AS plan,
             (s.ubicacion IS NOT NULL
               OR (s.latitude IS NOT NULL AND s.longitude IS NOT NULL)) AS tiene_punto,
             (u.is_active = true
               AND COALESCE(u.visibilidad_suspendida, false) = false) AS dueno_activo
        FROM salones s
        JOIN usuarios u ON u.id = s.id_dueno
        LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
       ORDER BY s.id
    `);
    if (!rows.length) {
      console.log('No hay salones en la base.');
      return;
    }
    const filas = rows.map((r) => ({
      id: r.id,
      nombre: r.nombre_salon,
      ciudad: r.ciudad || '',
      geometria: r.tiene_geometria ? 'sí' : 'no',
      lat: r.latitude === null ? '-' : Number(r.latitude).toFixed(5),
      lng: r.longitude === null ? '-' : Number(r.longitude).toFixed(5),
      enabled: r.location_enabled ? 'sí' : 'no',
      publico: r.location_public ? 'sí' : 'no',
      plan: r.plan,
      dueno: r.dueno_activo ? 'activo' : 'inactivo',
      aparece: r.tiene_punto && r.location_enabled && r.location_public && r.dueno_activo ? 'SÍ' : 'NO',
    }));
    console.table(filas);
    const visibles = filas.filter((f) => f.aparece === 'SÍ').length;
    console.log(`\nSalones visibles en el mapa: ${visibles}/${filas.length}`);
    const ocultos = filas.filter((f) => f.aparece === 'NO');
    if (ocultos.length) {
      console.log('\nOcultos y por qué:');
      for (const f of ocultos) {
        const motivos = [];
        if (f.geometria === 'no' && (f.lat === '-' || f.lng === '-')) motivos.push('sin ubicación ni lat/lng');
        if (f.enabled === 'no') motivos.push('location_enabled=false');
        if (f.publico === 'no') motivos.push('location_public=false');
        if (f.dueno !== 'activo') motivos.push('dueño inactivo/suspendido');
        console.log(`  - salón ${f.id} "${f.nombre}": ${motivos.join(', ')}`);
      }
    }
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error('ERROR:', e.message);
  process.exit(1);
});
