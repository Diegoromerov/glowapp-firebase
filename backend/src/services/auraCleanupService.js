// backend/src/services/auraCleanupService.js
//
// Mantenimiento de las propuestas de escritura de Aura:
//   · limpiarAuraVencidas: una PROPUESTA que pasó su `expira_en` no debe poder
//     confirmarse días después; se marca RECHAZADA con motivo "expirada".
//   · Una fila en EN_CURSO sin cierre (el proceso murió entre el reclamo y el
//     UPDATE final) se marca ERROR con motivo "timeout" tras 2 minutos, para
//     que el usuario pueda volver a pedir la acción.

'use strict';

const VENTANA_EN_CURSO_MS = 2 * 60 * 1000;

/**
 * @param {object} client Cliente pg dentro de una transacción de sistema.
 * @param {{ahora?: Date, limite?: number}} [opts]
 * @returns {Promise<{expiradas: number, colgadas: number}>}
 */
async function limpiarAuraVencidas(client, opts = {}) {
  const ahora = opts.ahora || new Date();
  const limite = Math.min(Math.max(Number(opts.limite) || 500, 1), 1000);

  const expiradas = await client.query(
    `UPDATE salon_aura_actions
        SET estado = 'RECHAZADA',
            ejecutado_en = NOW(),
            resultado = COALESCE(resultado, '{}'::jsonb) || '{"motivo":"expirada"}'::jsonb
      WHERE id IN (
        SELECT id FROM salon_aura_actions
         WHERE estado = 'PROPUESTA'
           AND expira_en IS NOT NULL
           AND expira_en < $1
         ORDER BY id
         LIMIT $2
         FOR UPDATE SKIP LOCKED
      )
      RETURNING id`,
    [ahora, limite]
  );

  const corte = new Date(ahora.getTime() - VENTANA_EN_CURSO_MS);
  const colgadas = await client.query(
    `UPDATE salon_aura_actions
        SET estado = 'ERROR',
            ejecutado_en = NOW(),
            resultado = COALESCE(resultado, '{}'::jsonb) || '{"motivo":"timeout"}'::jsonb
      WHERE id IN (
        SELECT id FROM salon_aura_actions
         WHERE estado = 'EN_CURSO'
           AND en_curso_desde IS NOT NULL
           AND en_curso_desde < $1
         ORDER BY id
         LIMIT $2
         FOR UPDATE SKIP LOCKED
      )
      RETURNING id`,
    [corte, limite]
  );

  const n = (r) => Number(r && (r.rowCount ?? (r.rows && r.rows.length))) || 0;
  return { expiradas: n(expiradas), colgadas: n(colgadas) };
}

module.exports = { limpiarAuraVencidas, VENTANA_EN_CURSO_MS };
