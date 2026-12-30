'use strict';

// backend/src/tests/auraInsightNarrator.test.js
// Tests unitarios para auraInsightNarrator (LLM mockeado, cache y fallback ante error)

const { narrarInsights, limpiarCacheNarrativas } = require('../services/auraInsightNarrator');

describe('auraInsightNarrator', () => {
  beforeEach(() => {
    limpiarCacheNarrativas();
  });

  const sampleInsights = [
    {
      id: 10,
      tipo: 'revenue',
      severidad: 'oportunidad',
      hallazgo: '"Balayage" deja $45k/hora pero la ocupación es 25%',
      impacto_estimado_cop: 1980000,
      accion_propuesta: { labelBoton: 'Bloquear 2h/día para Balayage' },
    },
  ];

  test('con respuesta válida del LLM → usa narrativa IA y cachea segunda llamada', async () => {
    const llmCall = jest.fn().mockResolvedValue({
      resumen_ejecutivo: 'Tu servicio estrella es Balayage; conviene darle más espacio en agenda.',
      narrativas: [
        {
          idx: 0,
          hallazgo_llm: 'Balayage genera $45k por hora, pero solo ocupas el 25% de tu agenda.',
          siguiente_accion: 'Reserva 2 horas diarias en horas valle para Balayage.',
        },
      ],
    });

    const res1 = await narrarInsights(sampleInsights, { llmCall });
    expect(res1.generado_con_ia).toBe(true);
    expect(res1.narrativas[0].hallazgo_llm).toContain('Balayage genera $45k por hora');
    expect(res1.narrativas[0].siguiente_accion).toContain('Reserva 2 horas');
    expect(llmCall).toHaveBeenCalledTimes(1);

    // Segunda llamada con el mismo insight id debe salir de cache
    const res2 = await narrarInsights(sampleInsights, { llmCall });
    expect(res2.desde_cache).toBe(true);
    expect(res2.generado_con_ia).toBe(true);
    expect(llmCall).toHaveBeenCalledTimes(1);
  });

  test('si el LLM falla → hace fallback al hallazgo heurístico sin lanzar', async () => {
    const llmCall = jest.fn().mockRejectedValue(new Error('API down'));

    const res = await narrarInsights(sampleInsights, { llmCall });
    expect(res.generado_con_ia).toBe(false);
    expect(res.narrativas[0].hallazgo_llm).toBe(sampleInsights[0].hallazgo);
    expect(res.narrativas[0].siguiente_accion).toBe('Bloquear 2h/día para Balayage');
  });
});
