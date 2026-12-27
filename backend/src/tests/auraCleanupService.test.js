// backend/src/tests/auraCleanupService.test.js
//
// Fase 5 — retención de 90 días: SQL por lotes con INTERVAL y LIMIT.

'use strict';

const { limpiaRetencion } = require('../services/auraCleanupService');

function clienteFalso() {
  const llamadas = [];
  return {
    llamadas,
    query: async (sql, params = []) => {
      llamadas.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params });
      return { rowCount: 3, rows: [{}, {}, {}] };
    },
  };
}

describe('auraCleanupService.limpiaRetencion', () => {
  test('borra consultas y acciones resueltas con INTERVAL 90 days y LIMIT 500', async () => {
    const client = clienteFalso();
    const res = await limpiaRetencion(client);
    expect(res).toEqual({ consultas: 3, acciones: 3 });
    expect(client.llamadas).toHaveLength(2);

    const [consultas, acciones] = client.llamadas;
    expect(consultas.sql).toContain('DELETE FROM salon_aura_queries');
    expect(consultas.sql).toContain("INTERVAL '90 days'");
    expect(consultas.sql).toContain('LIMIT $1');
    expect(consultas.params).toEqual([500]);

    expect(acciones.sql).toContain('DELETE FROM salon_aura_actions');
    expect(acciones.sql).toContain("INTERVAL '90 days'");
    expect(acciones.sql).toContain('LIMIT $1');
    expect(acciones.params).toEqual([500]);
    // Solo estados resueltos: nunca borra PROPUESTA ni EN_CURSO.
    expect(acciones.sql).toContain("estado IN ('EJECUTADA','RECHAZADA','ERROR')");
    expect(acciones.sql).not.toContain("'PROPUESTA'");
    expect(acciones.sql).not.toContain("'EN_CURSO'");
  });

  test('respeta dias y limite personalizados', async () => {
    const client = clienteFalso();
    await limpiaRetencion(client, { dias: 30, limite: 100 });
    expect(client.llamadas[0].sql).toContain("INTERVAL '30 days'");
    expect(client.llamadas[0].params).toEqual([100]);
  });

  test('dias y limite fuera de rango se acotan (1..3650, 1..5000)', async () => {
    const c1 = clienteFalso();
    await limpiaRetencion(c1, { dias: 99999, limite: 999999 });
    expect(c1.llamadas[0].sql).toContain("INTERVAL '3650 days'");
    expect(c1.llamadas[0].params).toEqual([5000]);

    const c2 = clienteFalso();
    await limpiaRetencion(c2, { dias: 0, limite: 0 });
    expect(c2.llamadas[0].sql).toContain("INTERVAL '90 days'");
    expect(c2.llamadas[0].params).toEqual([500]);
  });
});
