const { pool, systemPool } = require('../config/db');
const { runAsSystem } = require('../config/tenantRouting');
const { deleteFirebaseUser } = require('../services/firebaseAuthService');

async function procesarBorradosFirebasePendientes({ limit = 20 } = {}) {
  const deps = { pool, systemPool };
  const jobs = await runAsSystem(deps, (client) => client.query(
    `SELECT id, firebase_uid
       FROM public.firebase_account_deletion_outbox
      ORDER BY id
      LIMIT $1`,
    [limit]
  ));

  let deleted = 0;
  let deferred = 0;
  for (const job of jobs.rows || []) {
    try {
      await deleteFirebaseUser(job.firebase_uid);
      await runAsSystem(deps, (client) => client.query(
        'DELETE FROM public.firebase_account_deletion_outbox WHERE id = $1',
        [job.id]
      ));
      deleted++;
    } catch (error) {
      // Guardar solo el código del error, nunca UID, correo ni respuesta SDK.
      const code = /^[a-z0-9/_-]{1,80}$/i.test(String(error?.code || ''))
        ? String(error.code)
        : 'firebase-auth-unavailable';
      await runAsSystem(deps, (client) => client.query(
        `UPDATE public.firebase_account_deletion_outbox
            SET attempts = attempts + 1, last_error_code = $2, updated_at = now()
          WHERE id = $1`,
        [job.id, code]
      ));
      deferred++;
    }
  }

  return { scanned: jobs.rows?.length || 0, deleted, deferred };
}

function iniciarBorradosFirebasePendientes() {
  const run = () => procesarBorradosFirebasePendientes()
    .catch((error) => console.error('❌ Falló el worker de borrado Firebase:', error.message));
  // Ejecutar pronto al arrancar y luego reintentar periódicamente.
  run();
  return setInterval(run, 60 * 1000);
}

module.exports = { procesarBorradosFirebasePendientes, iniciarBorradosFirebasePendientes };
