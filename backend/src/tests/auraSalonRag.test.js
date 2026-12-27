// backend/src/tests/auraSalonRag.test.js
//
// Fase 4 — RAG fuera de la transacción con timeout, y RAG solo para
// conocimiento (las preguntas de negocio no reciben un artículo de belleza).

'use strict';

const { crearAuraSalonController } = require('../controllers/auraSalonController');

const SALON_ID = 17;
const OWNER_ID = 10;

function resMock() {
  const r = { statusCode: 200, body: null };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
}

function reqMock(extra = {}) {
  return {
    user: { id: OWNER_ID, tenant_id: 'tenant-1' },
    salonId: SALON_ID,
    salonMembership: { sub_rol: 'DUEÑO' },
    params: { salonId: String(SALON_ID) },
    query: {},
    body: {},
    ...extra,
  };
}

function clienteFalso(reglas, eventos) {
  return {
    query: async (sql, params = []) => {
      const limpio = String(sql).replace(/\s+/g, ' ').trim();
      if (eventos && limpio.startsWith('INSERT INTO salon_aura_queries')) eventos.push('insert');
      for (const [re, valor] of reglas) {
        if (re.test(limpio)) return typeof valor === 'function' ? valor(params, limpio) : valor;
      }
      return { rows: [] };
    },
  };
}

const RE_CTX = /FROM salones s LEFT JOIN business_profiles bp ON bp\.id = s\.business_profile_id WHERE s\.id = \$1/;
const CTX = { rows: [{ id: SALON_ID, business_profile_id: 'bp-1', tenant_id: 'tenant-1', plan_saas: 'GROWTH' }] };

const chunk = {
  title: 'Norma de bioseguridad para manicure',
  similarity: 0.78,
  content: 'Texto del protocolo',
};

function controlador(client, extra = {}) {
  return crearAuraSalonController({
    runAsSystem: async (fn) => fn(client),
    consumirAura: async () => ({ allowed: true, limit: null, current: 0, remaining: null }),
    ragService: { searchBeautyKnowledge: async () => [], formatKnowledgeContext: () => '' },
    ...extra,
  });
}

describe('Aura — RAG fuera de transacción y con timeout (F4)', () => {
  test('RAG colgado (10 s) con timeout 50 ms → desconocido con sugerencias en < 500 ms', async () => {
    const client = clienteFalso([[RE_CTX, CTX]]);
    const rag = {
      searchBeautyKnowledge: () => new Promise(() => {}),
      formatKnowledgeContext: () => '',
    };
    const res = resMock();
    const inicio = Date.now();
    await controlador(client, { ragService: rag, timeoutRagMs: 50 }).askAura(
      reqMock({ body: { question: '¿qué es la keratina?' } }),
      res
    );
    const ms = Date.now() - inicio;
    expect(res.statusCode).toBe(200);
    expect(res.body.intent).toBe('desconocido');
    expect(res.body.texto).toContain('Todavía no puedo responder');
    expect(Array.isArray(res.body.sugerencias)).toBe(true);
    expect(ms).toBeLessThan(500);
  });

  test('el RAG se consulta FUERA de la transacción (no hay conexión retenida)', async () => {
    let enTransaccion = false;
    let ragEnTransaccion = null;
    const eventos = [];
    const client = clienteFalso([[RE_CTX, CTX]], eventos);
    const rag = {
      searchBeautyKnowledge: async () => {
        ragEnTransaccion = enTransaccion;
        eventos.push('rag');
        return [chunk];
      },
      formatKnowledgeContext: () => 'Protocolo: usar guantes y esterilizar.',
    };
    const res = resMock();
    await controlador(client, {
      ragService: rag,
      runAsSystem: async (fn) => {
        enTransaccion = true;
        try {
          return await fn(client);
        } finally {
          enTransaccion = false;
        }
      },
    }).askAura(reqMock({ body: { question: '¿qué dice la norma de bioseguridad para manicure?' } }), res);

    expect(res.body.intent).toBe('conocimiento_belleza');
    expect(ragEnTransaccion).toBe(false);
    expect(eventos.indexOf('rag')).toBeGreaterThanOrEqual(0);
    expect(eventos).toContain('insert');
  });

  test('el RAG lanza error → desconocido sin 500', async () => {
    const client = clienteFalso([[RE_CTX, CTX]]);
    const rag = {
      searchBeautyKnowledge: async () => { throw new Error('Voyage 503'); },
      formatKnowledgeContext: () => '',
    };
    const res = resMock();
    await controlador(client, { ragService: rag }).askAura(
      reqMock({ body: { question: '¿qué es el retinol?' } }),
      res
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.intent).toBe('desconocido');
  });

  test('texto del RAG se recorta a 1200 caracteres conservando fuentes', async () => {
    const client = clienteFalso([[RE_CTX, CTX]]);
    const rag = {
      searchBeautyKnowledge: async () => [chunk],
      formatKnowledgeContext: () => 'x'.repeat(3000),
    };
    const res = resMock();
    await controlador(client, { ragService: rag }).askAura(
      reqMock({ body: { question: '¿cómo cuidar uñas con acrílico?' } }),
      res
    );
    expect(res.body.intent).toBe('conocimiento_belleza');
    expect(res.body.texto.length).toBeLessThanOrEqual(1201);
    expect(res.body.texto.endsWith('…')).toBe(true);
    expect(res.body.detalle[0]).toContain('Norma de bioseguridad para manicure');
  });
});

describe('Aura — RAG solo para conocimiento (F4)', () => {
  test('"cuánto vendí ayer de maquillaje" NO consulta el RAG', async () => {
    const client = clienteFalso([[RE_CTX, CTX]]);
    let llamado = false;
    const rag = {
      searchBeautyKnowledge: async () => { llamado = true; return [chunk]; },
      formatKnowledgeContext: () => 'artículo de belleza',
    };
    const res = resMock();
    await controlador(client, { ragService: rag }).askAura(
      reqMock({ body: { question: 'cuánto vendí ayer de maquillaje' } }),
      res
    );
    expect(llamado).toBe(false);
    expect(res.body.intent).not.toBe('conocimiento_belleza');
  });

  test('señal de negocio con intención desconocida → desconocido, sin RAG', async () => {
    const client = clienteFalso([[RE_CTX, CTX]]);
    let llamado = false;
    const rag = {
      searchBeautyKnowledge: async () => { llamado = true; return [chunk]; },
      formatKnowledgeContext: () => 'artículo de belleza',
    };
    const res = resMock();
    await controlador(client, { ragService: rag }).askAura(
      reqMock({ body: { question: '¿cuál es mi rentabilidad de ayer?' } }),
      res
    );
    expect(llamado).toBe(false);
    expect(res.body.intent).toBe('desconocido');
    expect(Array.isArray(res.body.sugerencias)).toBe(true);
  });

  test.each([
    '¿cómo cuidar uñas con acrílico?',
    '¿qué dice la norma de bioseguridad para manicure?',
  ])('%s → conocimiento_belleza con fuentes', async (pregunta) => {
    const client = clienteFalso([[RE_CTX, CTX]]);
    let opts = null;
    const rag = {
      searchBeautyKnowledge: async (_q, o) => { opts = o; return [chunk]; },
      formatKnowledgeContext: () => 'Según el protocolo: usar guantes.',
    };
    const res = resMock();
    await controlador(client, { ragService: rag }).askAura(reqMock({ body: { question: pregunta } }), res);
    expect(res.body.intent).toBe('conocimiento_belleza');
    expect(res.body.fuente).toBe('Conocimiento de belleza (RAG)');
    expect(res.body.detalle.length).toBeGreaterThan(0);
    expect(opts.topK).toBe(2);
    expect(opts.threshold).toBe(0.35);
  });
});
