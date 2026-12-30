'use strict';

// backend/src/services/auraInsightNarrator.js
// Capa narrativa LLM sobre insights heurísticos (guardrails + timeout 8s + cache + fallback)

const axios = require('axios');

const NARRATIVE_CACHE = new Map();
const DEFAULT_TIMEOUT_MS = 8000;
const MODEL_NAME = 'gemini-3.1-flash-lite';

function cacheKey(insight, version = 'v1') {
  const id = insight.id != null ? String(insight.id) : `${insight.tipo}:${insight.hallazgo}`;
  return `${id}:${version}`;
}

async function defaultLlmCall(prompt, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.includes('tu_api_key_aqui')) {
    return null;
  }
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL_NAME}:generateContent?key=${apiKey}`;
  const resp = await axios.post(
    url,
    {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 512,
        responseMimeType: 'application/json',
      },
    },
    { timeout: timeoutMs }
  );
  const text = resp.data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Respuesta vacía del LLM');
  return JSON.parse(text);
}

function buildPrompt(insights) {
  const items = insights.map((ins, idx) => ({
    idx,
    tipo: ins.tipo,
    severidad: ins.severidad,
    hallazgo: ins.hallazgo,
    resumen_evidencia: ins.evidencia?.resumen || ins.evidencia_json?.resumen || '',
    impacto_cop: ins.impactoEstimadoCop ?? ins.impacto_estimado_cop ?? 0,
    accion_sugerida: ins.accionPropuesta?.labelBoton || ins.accion_propuesta?.labelBoton || '',
  }));

  return [
    'Eres Aura, asesora ejecutiva de salones de belleza.',
    'REGLAS ESTRICTAS:',
    '- NO inventes cifras ni porcentajes nuevos; usa SOLO los números presentes en los datos.',
    '- Reformula cada hallazgo en español claro para un gerente no técnico (máximo 2 frases).',
    '- Propón 1 siguiente acción concreta y práctica por hallazgo.',
    '- Devuelve ÚNICAMENTE JSON válido con la estructura:',
    '{"resumen_ejecutivo":"...","narrativas":[{"idx":0,"hallazgo_llm":"...","siguiente_accion":"..."}]}',
    '',
    'Insights:',
    JSON.stringify(items),
  ].join('\n');
}

function fallbackNarrativa(insights) {
  return {
    resumen_ejecutivo: insights[0]?.hallazgo || 'Sin insights activos.',
    generado_con_ia: false,
    narrativas: insights.map((ins, idx) => ({
      idx,
      hallazgo_llm: ins.hallazgo,
      siguiente_accion:
        ins.accionPropuesta?.labelBoton ||
        ins.accion_propuesta?.labelBoton ||
        'Revisar detalle del insight',
      generado_con_ia: false,
    })),
  };
}

/**
 * Genera narrativa gerencial con LLM + cache + fallback determinista.
 * @param {Object[]} insights
 * @param {Object} [opts] - { version, llmCall, timeoutMs, skipCache }
 */
async function narrarInsights(insights, opts = {}) {
  if (!Array.isArray(insights) || insights.length === 0) {
    return { resumen_ejecutivo: '', generado_con_ia: false, narrativas: [] };
  }

  const version = opts.version || 'v1';
  const skipCache = opts.skipCache === true;

  // Verificar si todos están en cache
  if (!skipCache) {
    const cachedAll = insights.map(ins => NARRATIVE_CACHE.get(cacheKey(ins, version)));
    if (cachedAll.every(Boolean)) {
      return {
        resumen_ejecutivo: cachedAll[0].resumen_ejecutivo || cachedAll[0].hallazgo_llm,
        generado_con_ia: cachedAll.some(c => c.generado_con_ia),
        narrativas: cachedAll.map((c, idx) => ({ idx, ...c })),
        desde_cache: true,
      };
    }
  }

  const llmCall = opts.llmCall || defaultLlmCall;
  const timeoutMs = opts.timeoutMs || DEFAULT_TIMEOUT_MS;

  try {
    const prompt = buildPrompt(insights);
    const parsed = await Promise.race([
      llmCall(prompt, timeoutMs),
      new Promise((_, reject) => setTimeout(() => reject(new Error('LLM timeout')), timeoutMs)),
    ]);

    if (!parsed || !Array.isArray(parsed.narrativas)) {
      return fallbackNarrativa(insights);
    }

    const byIdx = new Map(parsed.narrativas.map(n => [Number(n.idx), n]));
    const narrativas = insights.map((ins, idx) => {
      const n = byIdx.get(idx);
      const item = {
        idx,
        hallazgo_llm: (n && typeof n.hallazgo_llm === 'string' && n.hallazgo_llm.trim())
          ? n.hallazgo_llm.trim()
          : ins.hallazgo,
        siguiente_accion: (n && typeof n.siguiente_accion === 'string' && n.siguiente_accion.trim())
          ? n.siguiente_accion.trim()
          : (ins.accionPropuesta?.labelBoton || ins.accion_propuesta?.labelBoton || 'Revisar detalle'),
        generado_con_ia: Boolean(n && n.hallazgo_llm),
      };
      if (!skipCache && item.generado_con_ia) {
        NARRATIVE_CACHE.set(cacheKey(ins, version), {
          ...item,
          resumen_ejecutivo: parsed.resumen_ejecutivo || item.hallazgo_llm,
        });
      }
      return item;
    });

    return {
      resumen_ejecutivo: parsed.resumen_ejecutivo || narrativas[0].hallazgo_llm,
      generado_con_ia: narrativas.some(n => n.generado_con_ia),
      narrativas,
    };
  } catch (_) {
    return fallbackNarrativa(insights);
  }
}

function limpiarCacheNarrativas() {
  NARRATIVE_CACHE.clear();
}

module.exports = {
  narrarInsights,
  limpiarCacheNarrativas,
  buildPrompt,
};
