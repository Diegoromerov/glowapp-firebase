const fs = require('fs');
const content = fs.readFileSync('scripts/prepareRlsDatabase.js', 'utf8');

const marker = "for (const nombre of migracionesPara(baseVacia)) {";
const idx = content.indexOf(marker);
if (idx === -1) {
  console.log('Marker not found');
  process.exit(1);
}

const beforeMigrations = content.substring(0, idx);
const lastBrace = beforeMigrations.lastIndexOf('    }\n');
if (lastBrace === -1) {
  console.log('Last brace not found');
  process.exit(1);
}

const insertCode = `
    // ── 2. Roles RLS y GRANTs (ANTES de migrar) ───────────────────────────────
    // setupRlsRole.sql otorga permisos a app_rls_user y app_system sobre TODAS las
    // tablas existentes y configura ALTER DEFAULT PRIVILEGES para que las tablas
    // creadas por las migraciones (que corren como postgres) hereden los GRANTs.
    console.log('\\n👤 Creando los roles RLS y aplicando GRANTs antes de migrar...');
    const fs2 = require('fs');
    const path2 = require('path');
    const setupRlsPath = path2.join(__dirname, 'setupRlsRole.sql');
    if (fs2.existsSync(setupRlsPath)) {
      await cliente.query(fs2.readFileSync(setupRlsPath, 'utf8'));
    } else {
      await cliente.query(\`
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rls_user') THEN
            CREATE ROLE app_rls_user LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
          END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_system') THEN
            CREATE ROLE app_system NOLOGIN NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
          END IF;
        END $$;
      \`);
    }

    await cliente.query(\`
      DO $$
      BEGIN
         IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_owner') THEN
           CREATE ROLE app_owner LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
         END IF;
       END $$;
    \`);
    for (const rol of ['app_rls_user', 'app_owner']) {
      await cliente.query(\`ALTER ROLE \${rol} WITH LOGIN PASSWORD '\${PASSWORD.replace(/'/g, "''")}'\`);
    }
    console.log('   [OK] app_rls_user (aplicación), app_system (BYPASSRLS), app_owner (propietario de prueba)');

`;

const newContent = content.slice(0, lastBrace + 4) + insertCode + content.slice(lastBrace + 4);
fs.writeFileSync('scripts/prepareRlsDatabase.js', newContent, 'utf8');
console.log('Done');