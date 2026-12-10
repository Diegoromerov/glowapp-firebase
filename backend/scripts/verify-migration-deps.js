#!/usr/bin/env node
/**
 * backend/scripts/verify-migration-deps.js
 *
 * Verifica SOLO las dependencias críticas del brief (H-01, H-02):
 * Los prerequisitos deben estar en MIGRACIONES_BASE_NUEVA y en orden correcto.
 * Los targets (132, 133, 134, 093, 186) se aplican en el barrido ≥131 posterior.
 *
 * Uso: node scripts/verify-migration-deps.js
 * Exit code: 0 = OK, 1 = dependencias rotas
 */

const fs = require('fs');
const path = require('path');

const PREPARE_RLS_PATH = path.join(__dirname, 'prepareRlsDatabase.js');
const prepareRlsContent = fs.readFileSync(PREPARE_RLS_PATH, 'utf8');

const match = prepareRlsContent.match(/const MIGRACIONES_BASE_NUEVA = \[([\s\S]*?)\];/);
if (!match) {
  console.error('[ERROR] No se encontró MIGRACIONES_BASE_NUEVA en prepareRlsDatabase.js');
  process.exit(1);
}

const listContent = match[1];
const migrationFiles = listContent
  .split('\n')
  .map(l => l.trim())
  .filter(l => l.startsWith("'") && l.endsWith("',"))
  .map(l => l.slice(1, -2));

console.log(`🔍 Verificando prerequisitos en MIGRACIONES_BASE_NUEVA...`);

const index = (file) => migrationFiles.indexOf(file);

const prereqs = [
  { file: '007_soporte_y_pqrsf.sql', desc: 'crea tickets (req. por 134 en barrido ≥131)' },
  { file: '023_glow_academy_pro.sql', desc: 'crea analytics_events (req. por 133 en barrido ≥131)' },
  { file: '044_create_user_preferences.sql', desc: 'crea user_preferences (req. por 132 en barrido ≥131)' },
  { file: '083_user_delivery_addresses.sql', desc: 'crea user_delivery_addresses (req. por 093 en barrido ≥131 / H-01)' },
  { file: '085_add_titular_identity_to_provider_wallet.sql', desc: 'agrega titular_nombre (req. por 186 en barrido ≥131)' },
];

let errors = 0;
for (const { file, desc } of prereqs) {
  const idx = index(file);
  if (idx === -1) {
    console.error(`  ❌ FALTA prerequisito: ${file} (${desc})`);
    errors++;
  } else {
    console.log(`  ✅ ${file} (idx ${idx}) - ${desc}`);
  }
}

// Verificar H-03: 165 y 220
const extraChecks = [
  '165_add_email_verificado_to_usuarios.sql',
  '220_fix_auth_lookup_email_verificado.sql',
];
for (const f of extraChecks) {
  if (index(f) === -1) {
    console.error(`  ❌ FALTA migración H-03: ${f}`);
    errors++;
  } else {
    console.log(`  ✅ Migración H-03 presente: ${f} (idx ${index(f)})`);
  }
}

// Verificar que 165 está ANTES de 220 (165 crea columna, 220 la usa en función)
const idx165 = index('165_add_email_verificado_to_usuarios.sql');
const idx220 = index('220_fix_auth_lookup_email_verificado.sql');
if (idx165 !== -1 && idx220 !== -1 && idx165 >= idx220) {
  console.error(`  ❌ ORDEN H-03: 165 (idx ${idx165}) debe ir ANTES de 220 (idx ${idx220})`);
  errors++;
} else if (idx165 !== -1 && idx220 !== -1) {
  console.log(`  ✅ Orden H-03 correcto: 165 (idx ${idx165}) antes de 220 (idx ${idx220})`);
}

if (errors === 0) {
  console.log('\n✅ Todas las dependencias críticas (H-01, H-02, H-03) son válidas');
  process.exit(0);
} else {
  console.error(`\n❌ ${errors} error(es) en dependencias críticas`);
  process.exit(1);
}
