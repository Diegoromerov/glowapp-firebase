const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
pool.query("SELECT email, rol, onboarding_completo, is_active FROM usuarios WHERE rol IN ('ADMIN', 'SUPERADMIN') AND is_active = true")
  .then(r => console.table(r.rows))
  .catch(e => console.error(e))
  .finally(() => pool.end());