const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

pool.query("SELECT email, nombre, rol, onboarding_completo, is_active FROM usuarios WHERE email IN ('proveedor.test@glowapp.test', 'salon.test@glowapp.test', 'cliente.test@glowapp.test')")
  .then(r => {
    console.table(r.rows);
    console.log('Total:', r.rows.length);
  })
  .catch(e => console.error(e))
  .finally(() => pool.end());