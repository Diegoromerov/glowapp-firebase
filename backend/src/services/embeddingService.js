/**
 * backend/src/services/embeddingService.js
 * Wrapper reutilizable para NVIDIA NIM Embeddings (nvidia/nemotron-3-embed-1b, 2048 dimensiones)
 * Incluye circuit breaker, rate limiting, validación de dimensiones, backoff exponencial
 */

const axios = require('axios');
const { breakers } = require('./circuitBreakerService');

/**
 * Configuración por defecto
 */
const DEFAULT_CONFIG = {
  // Override: NVIDIA_EMBEDDING_MODEL. Se descartaron los retirados
  // (nv-embedqa-e5-v5 EOL 2026-08-25 y nemotron-3-embed-1b EOL 2026-11-23).
  // El proveedor por defecto real es Gemini (ver GEMINI_EMBED_CONFIG y
  // resolverProveedor); NVIDIA solo se usa con EMBEDDING_PROVIDER=nvidia.
  model: process.env.NVIDIA_EMBEDDING_MODEL || 'nvidia/nemotron-3.5-embed-1b',
  baseUrl: (process.env.NVIDIA_EMBED_URL || 'https://integrate.api.nvidia.com/v1').replace(/\/embeddings$/, ''),
  apiKey: process.env.NVIDIA_API_KEY,
  expectedDimension: 2048,
  timeout: 15000,
  maxRetries: 3,
  baseDelayMs: 1000,
  maxDelayMs: 10000,
};

// ── Proveedor alterno: Google Gemini (gemini-embedding-001, 2048 d) ──────────
// NVIDIA retiró nvidia/nemotron-3-embed-1b (EOL 2026-11-23 → HTTP 410) y los
// modelos que quedan en la cuenta (nemotron-3.5-embed-1b/8b) responden
// "DEGRADED function cannot be invoked". Gemini usa la GEMINI_API_KEY ya
// configurada y admite outputDimensionality=2048, así que conserva la columna
// halfvec(2048) y el índice HNSW sin DDL.
const GEMINI_EMBED_CONFIG = {
  baseUrl: (process.env.GEMINI_EMBED_URL || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, ''),
  model: process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-001',
  expectedDimension: 2048,
  timeout: 20000,
  maxRetries: 3,
  baseDelayMs: 1000,
  maxDelayMs: 10000,
  maxChars: 5000,
  batchMax: 50,
};

const GEMINI_TASK_TYPE = { query: 'RETRIEVAL_QUERY', passage: 'RETRIEVAL_DOCUMENT' };

// ── Proveedor primario propuesto: Voyage AI (voyage-3-large, 2048 d) ─────────
// Misma dimensión que halfvec(2048): no requiere DDL. input_type de Voyage es
// 'query' / 'document' (se mapea 'passage' → 'document'). Lote máx. 128 textos
// (límite API) y 120K tokens por request en voyage-3-large.
const VOYAGE_EMBED_CONFIG = {
  baseUrl: (process.env.VOYAGE_EMBED_URL || 'https://api.voyageai.com/v1').replace(/\/$/, ''),
  model: process.env.VOYAGE_MODEL || 'voyage-3-large',
  expectedDimension: 2048,
  timeout: 20000,
  maxRetries: 3,
  baseDelayMs: 1000,
  maxDelayMs: 10000,
  maxChars: 5000,
  batchMax: 100,
};

const VOYAGE_TASK_TYPE = { query: 'query', passage: 'document' };

function voyageApiKey(options = {}) {
  return options.voyageApiKey !== undefined ? options.voyageApiKey : (process.env.VOYAGE_API_KEY || '');
}

function voyageTaskType(inputType) {
  return VOYAGE_TASK_TYPE[inputType] || 'query';
}

function geminiApiKey(options = {}) {
  return options.apiKey !== undefined ? options.apiKey : (process.env.GEMINI_API_KEY || '');
}

function geminiTaskType(inputType) {
  return GEMINI_TASK_TYPE[inputType] || 'RETRIEVAL_QUERY';
}

function esReintentable(error) {
  const status = error && error.response && error.response.status;
  if (status) return [408, 429, 500, 502, 503, 504].includes(status);
  return error && ['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND'].includes(error.code);
}

/**
 * Espera entre reintentos. Para 429 respeta el «Please retry in Xs» que trae
 * Gemini (p. ej. cuota de 100 requests/min del free tier) en vez de reintentar
 * a los pocos segundos y volver a chocar.
 */
function retryDelayMs(error, config, attempt) {
  const status = error && error.response && error.response.status;
  const body = error && error.response && error.response.data;
  const mensaje = body && body.error && body.error.message;
  if (status === 429) {
    if (typeof mensaje === 'string') {
      const m = /Please retry in ([0-9.]+)s/i.exec(mensaje);
      if (m) return Math.min(120000, Math.ceil(parseFloat(m[1]) * 1000) + 1500);
    }
    // Cuota por minuto (ventana fija): esperar a que abra la siguiente ventana.
    return 60000 + Math.floor(Math.random() * 5000);
  }
  const tope = Math.max(Number(config.maxDelayMs) || 10000, 30000);
  return Math.min((Number(config.baseDelayMs) || 1000) * Math.pow(2, attempt - 1) + Math.random() * 1000, tope);
}

/**
 * Genera UN embedding con Gemini (embedContent).
 * @param {string} text
 * @param {'query'|'passage'} inputType
 * @param {Object} options
 * @returns {Promise<number[]>}
 */
async function generateGeminiEmbedding(text, inputType = 'query', options = {}) {
  const config = { ...GEMINI_EMBED_CONFIG, ...options };
  const apiKey = geminiApiKey(options);
  if (!apiKey) throw new Error('GEMINI_API_KEY no configurada en variables de entorno');

  const truncatedText = String(text || '').slice(0, config.maxChars);
  const url = `${config.baseUrl}/models/${config.model}:embedContent`;
  let lastError;

  for (let attempt = 1; attempt <= config.maxRetries; attempt++) {
    try {
      const response = await axios.post(
        url,
        {
          model: `models/${config.model}`,
          content: { parts: [{ text: truncatedText }] },
          taskType: geminiTaskType(inputType),
          outputDimensionality: config.expectedDimension,
        },
        {
          timeout: config.timeout,
          headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
        }
      );
      const embedding = response.data && response.data.embedding && response.data.embedding.values;
      if (!Array.isArray(embedding) || embedding.length === 0) {
        throw new Error('Respuesta Gemini inválida: ' + JSON.stringify(response.data).slice(0, 300));
      }
      validateEmbeddingDimension(embedding, config.expectedDimension);
      return embedding;
    } catch (error) {
      lastError = error;
      if (!esReintentable(error) || attempt === config.maxRetries) throw error;
      const delay = retryDelayMs(error, config, attempt);
      console.warn(`⚠️ Gemini Embedding intento ${attempt}/${config.maxRetries} falló: ${error.message}. Reintentando en ${Math.round(delay)}ms...`);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}

/**
 * Genera embeddings en lote con Gemini (batchEmbedContents): hasta 50 textos
 * por llamada. Devuelve los vectores en el mismo orden de `texts`.
 * @param {string[]} texts
 * @param {'query'|'passage'} inputType
 * @param {Object} options
 * @returns {Promise<number[][]>}
 */
async function generateBatchGeminiEmbeddings(texts, inputType = 'passage', options = {}) {
  const config = { ...GEMINI_EMBED_CONFIG, ...options };
  const apiKey = geminiApiKey(options);
  if (!apiKey) throw new Error('GEMINI_API_KEY no configurada en variables de entorno');

  const lista = Array.isArray(texts) ? texts : [];
  const resultados = [];
  const max = Math.max(1, Number(options.batchMax || config.batchMax || 50));
  const delayMs = options.delayMs !== undefined ? Number(options.delayMs) : 250;

  for (let i = 0; i < lista.length; i += max) {
    const lote = lista.slice(i, i + max);
    const url = `${config.baseUrl}/models/${config.model}:batchEmbedContents`;
    const body = {
      requests: lote.map((t) => ({
        model: `models/${config.model}`,
        content: { parts: [{ text: String(t || '').slice(0, config.maxChars) }] },
        taskType: geminiTaskType(inputType),
        outputDimensionality: config.expectedDimension,
      })),
    };
    let ultimoError;
    let embs = null;
    for (let attempt = 1; attempt <= config.maxRetries; attempt++) {
      try {
        const response = await axios.post(url, body, {
          timeout: config.timeout,
          headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
        });
        const arr = response.data && response.data.embeddings;
        if (!Array.isArray(arr) || arr.length !== lote.length) {
          throw new Error(`Respuesta batch inválida: ${arr ? arr.length : 0} embeddings para ${lote.length} textos`);
        }
        embs = arr.map((e) => e && e.values);
        break;
      } catch (error) {
        ultimoError = error;
        const intentosBatch = Math.max(3, Number(config.maxRetries) || 3);
        if (!esReintentable(error) || attempt === intentosBatch) throw error;
        const delay = retryDelayMs(error, config, attempt);
        console.warn(`⚠️ Gemini batch intento ${attempt}/${intentosBatch} falló: ${error.message}. Reintentando en ${Math.round(delay)}ms...`);
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
    if (!embs) throw ultimoError || new Error('No se pudo generar el lote');
    for (const emb of embs) {
      validateEmbeddingDimension(emb, config.expectedDimension);
      resultados.push(emb);
    }
    if (i + max < lista.length && delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  return resultados;
}

/** Proveedor de embeddings: opción explícita > EMBEDDING_PROVIDER > auto (voyage → gemini → nvidia). */
function resolverProveedor(options = {}) {
  const explicito = String(options.provider || process.env.EMBEDDING_PROVIDER || '').toLowerCase();
  if (['gemini', 'nvidia', 'voyage'].includes(explicito)) return explicito;
  if (process.env.VOYAGE_API_KEY) return 'voyage';
  if (process.env.GEMINI_API_KEY) return 'gemini';
  return 'nvidia';
}

/**
 * Genera UN embedding con Voyage AI (POST /v1/embeddings). output_dimension=2048
 * para encajar con halfvec(2048); input_type: query | document.
 */
async function generateVoyageEmbedding(text, inputType = 'query', options = {}) {
  const config = { ...VOYAGE_EMBED_CONFIG, ...options };
  const apiKey = voyageApiKey(options);
  if (!apiKey) throw new Error('VOYAGE_API_KEY no configurada en variables de entorno');

  const truncatedText = String(text || '').slice(0, config.maxChars);
  const url = `${config.baseUrl}/embeddings`;
  let lastError;

  for (let attempt = 1; attempt <= config.maxRetries; attempt++) {
    try {
      const response = await axios.post(
        url,
        {
          input: [truncatedText],
          model: config.model,
          input_type: voyageTaskType(inputType),
          output_dimension: config.expectedDimension,
          truncation: true,
        },
        {
          timeout: config.timeout,
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        }
      );
      const embedding = response.data && response.data.data && response.data.data[0] && response.data.data[0].embedding;
      if (!Array.isArray(embedding) || embedding.length === 0) {
        throw new Error('Respuesta Voyage inválida: ' + JSON.stringify(response.data).slice(0, 300));
      }
      validateEmbeddingDimension(embedding, config.expectedDimension);
      return embedding;
    } catch (error) {
      lastError = error;
      if (!esReintentable(error) || attempt === config.maxRetries) throw error;
      const delay = retryDelayMs(error, config, attempt);
      console.warn(`⚠️ Voyage Embedding intento ${attempt}/${config.maxRetries} falló: ${error.message}. Reintentando en ${Math.round(delay)}ms...`);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}

/**
 * Genera embeddings en lote con Voyage AI: hasta 100 textos por request
 * (la API admite 128 textos y ~120K tokens por request en voyage-3-large).
 */
async function generateBatchVoyageEmbeddings(texts, inputType = 'passage', options = {}) {
  const config = { ...VOYAGE_EMBED_CONFIG, ...options };
  const apiKey = voyageApiKey(options);
  if (!apiKey) throw new Error('VOYAGE_API_KEY no configurada en variables de entorno');

  const lista = Array.isArray(texts) ? texts : [];
  const resultados = [];
  const max = Math.max(1, Math.min(128, Number(options.batchMax || config.batchMax || 100)));
  const delayMs = options.delayMs !== undefined ? Number(options.delayMs) : 250;
  const url = `${config.baseUrl}/embeddings`;

  for (let i = 0; i < lista.length; i += max) {
    const lote = lista.slice(i, i + max).map((t) => String(t || '').slice(0, config.maxChars));
    const body = {
      input: lote,
      model: config.model,
      input_type: voyageTaskType(inputType),
      output_dimension: config.expectedDimension,
      truncation: true,
    };
    let ultimoError;
    let embs = null;
    for (let attempt = 1; attempt <= config.maxRetries; attempt++) {
      try {
        const response = await axios.post(url, body, {
          timeout: config.timeout,
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        });
        const arr = response.data && response.data.data;
        if (!Array.isArray(arr) || arr.length !== lote.length) {
          throw new Error(`Respuesta Voyage batch inválida: ${arr ? arr.length : 0} embeddings para ${lote.length} textos`);
        }
        embs = arr.map((d) => d && d.embedding);
        break;
      } catch (error) {
        ultimoError = error;
        if (!esReintentable(error) || attempt === config.maxRetries) throw error;
        const delay = retryDelayMs(error, config, attempt);
        console.warn(`⚠️ Voyage batch intento ${attempt}/${config.maxRetries} falló: ${error.message}. Reintentando en ${Math.round(delay)}ms...`);
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
    if (!embs) throw ultimoError || new Error('No se pudo generar el lote');
    for (const emb of embs) {
      validateEmbeddingDimension(emb, config.expectedDimension);
      resultados.push(emb);
    }
    if (i + max < lista.length && delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  return resultados;
}

/**
 * Valida que el embedding tenga la dimensión esperada
 * @param {number[]} embedding - Vector de embedding
 * @param {number} expectedDimension - Dimensión esperada (default 2048)
 * @throws {Error} Si la dimensión no coincide
 */
function validateEmbeddingDimension(embedding, expectedDimension = 2048) {
  if (!Array.isArray(embedding)) {
    throw new Error('Embedding no es un array');
  }
  
  if (embedding.length !== expectedDimension) {
    throw new Error(`Dimensión embedding incorrecta: esperado ${expectedDimension}, recibido ${embedding.length}`);
  }
  
  // Verificar que no sean todos ceros (embedding dummy/fallback)
  const allZeros = embedding.every(v => v === 0);
  if (allZeros) {
    console.warn('⚠️ Embedding consiste solo de ceros');
  }
  
  return true;
}

/**
 * Genera embedding usando NVIDIA NIM API con retry y backoff
 * @param {string} text - Texto a embeddizar
 * @param {'query'|'passage'} inputType - Tipo de entrada (asymmetric models)
 * @param {Object} options - Opciones de configuración
 * @returns {Promise<number[]>} Vector de embedding de 2048 dimensiones
 */
async function generateNvidiaEmbedding(text, inputType = 'query', options = {}) {
  const config = { ...DEFAULT_CONFIG, ...options };
  
  if (!config.apiKey) {
    throw new Error('NVIDIA_API_KEY no configurada en variables de entorno');
  }
  
  const truncatedText = text.slice(0, 8000); // Límite de la API NVIDIA
  
  let lastError;
  
  for (let attempt = 1; attempt <= config.maxRetries; attempt++) {
    try {
      const url = `${config.baseUrl}/embeddings`;
      
      const response = await axios.post(
        url,
        {
          input: [truncatedText],
          model: config.model,
          encoding_format: 'float',
          input_type: inputType,
        },
        {
          timeout: config.timeout,
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${config.apiKey}`,
          },
        }
      );
      
      // Validar estructura de respuesta
      if (!response.data?.data?.[0]?.embedding) {
        throw new Error('Respuesta NVIDIA inválida: ' + JSON.stringify(response.data).slice(0, 500));
      }
      
      const embedding = response.data.data[0].embedding;
      
      // Validar dimensión
      validateEmbeddingDimension(embedding, config.expectedDimension);
      
      return embedding;
      
    } catch (error) {
      lastError = error;
      
      // Determinar si es error reintentable
      const isRetryable = error.response 
        ? [408, 429, 500, 502, 503, 504].includes(error.response.status)
        : error.code === 'ECONNRESET' || error.code === 'ETIMEDOUT' || error.code === 'ENOTFOUND';
      
      if (!isRetryable || attempt === config.maxRetries) {
        throw error;
      }
      
      // Backoff exponencial con jitter
      const delay = Math.min(
        config.baseDelayMs * Math.pow(2, attempt - 1) + Math.random() * 1000,
        config.maxDelayMs
      );
      
      console.warn(`⚠️ NVIDIA Embedding intento ${attempt}/${config.maxRetries} falló: ${error.message}. Reintentando en ${delay}ms...`);
      
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  
  throw lastError;
}

/**
 * Genera embeddings en lote con NVIDIA (input: array de textos), hasta ~50 por
 * llamada. Devuelve los vectores en el mismo orden de `texts`.
 * @param {string[]} texts
 * @param {'query'|'passage'} inputType
 * @param {Object} options
 * @returns {Promise<number[][]>}
 */
async function generateBatchNvidiaEmbeddings(texts, inputType = 'passage', options = {}) {
  const config = { ...DEFAULT_CONFIG, ...options };
  const apiKey = options.apiKey !== undefined ? options.apiKey : (process.env.NVIDIA_API_KEY || config.apiKey);
  if (!apiKey) throw new Error('NVIDIA_API_KEY no configurada en variables de entorno');
  const lista = Array.isArray(texts) ? texts : [];
  const resultados = [];
  const max = Math.max(1, Math.min(64, Number(options.batchMax || 50)));
  const url = `${config.baseUrl}/embeddings`;

  for (let i = 0; i < lista.length; i += max) {
    const lote = lista.slice(i, i + max).map((t) => String(t || '').slice(0, 8000));
    const body = {
      model: config.model,
      input: lote,
      input_type: inputType,
      encoding_format: 'float',
    };
    let ultimoError;
    let embs = null;
    for (let attempt = 1; attempt <= config.maxRetries; attempt++) {
      try {
        const response = await axios.post(url, body, {
          timeout: config.timeout,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        });
        const arr = response.data && response.data.data;
        if (!Array.isArray(arr) || arr.length !== lote.length) {
          throw new Error(`Respuesta NVIDIA batch inválida: ${arr ? arr.length : 0} embeddings para ${lote.length} textos`);
        }
        embs = arr.map((d) => d && d.embedding);
        break;
      } catch (error) {
        ultimoError = error;
        if (!esReintentable(error) || attempt === config.maxRetries) throw error;
        const delay = retryDelayMs(error, config, attempt);
        console.warn(`⚠️ NVIDIA batch intento ${attempt}/${config.maxRetries} falló: ${error.message}. Reintentando en ${Math.round(delay)}ms...`);
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
    if (!embs) throw ultimoError || new Error('No se pudo generar el lote');
    for (const emb of embs) {
      validateEmbeddingDimension(emb, config.expectedDimension);
      resultados.push(emb);
    }
    if (i + max < lista.length) {
      await new Promise((resolve) => setTimeout(resolve, Number(options.delayMs || 0)));
    }
  }
  return resultados;
}

/**
 * Genera embedding con circuit breaker integrado
 * @param {string} text - Texto a embeddizar
 * @param {'query'|'passage'} inputType - Tipo de entrada
 * @param {Object} options - Opciones
 * @returns {Promise<number[]>} Vector de embedding
 */
async function generateEmbedding(text, inputType = 'query', options = {}) {
  // R1-R4: SIN fallback a vectores fabricados. Si el proveedor falla (o su
  // breaker está OPEN) el error se propaga:
  //  - la ingesta falla el chunk afectado en lugar de guardar un vector falso;
  //  - el retrieval (ragService) degrada a búsqueda full-text.
  // Proveedor: voyage (preferido si hay VOYAGE_API_KEY), gemini o nvidia.
  const provider = resolverProveedor(options);
  if (provider === 'voyage') {
    const ejecutar = () => generateVoyageEmbedding(text, inputType, options);
    if (breakers?.voyageEmbeddings) return breakers.voyageEmbeddings.execute(ejecutar);
    return ejecutar();
  }
  if (provider === 'gemini') {
    const ejecutar = () => generateGeminiEmbedding(text, inputType, options);
    if (breakers?.geminiEmbeddings) return breakers.geminiEmbeddings.execute(ejecutar);
    return ejecutar();
  }
  if (breakers?.nvidiaEmbeddings) {
    return breakers.nvidiaEmbeddings.execute(
      () => generateNvidiaEmbedding(text, inputType, options)
    );
  }

  return generateNvidiaEmbedding(text, inputType, options);
}

/**
 * Genera embedding dummy determinístico (fallback)
 * @param {string} text - Texto para generar embedding determinístico
 * @returns {number[]} Vector normalizado de 2048 dimensiones
 */
function generateDummyEmbedding(text) {
  const crypto = require('crypto');
  const hash = crypto.createHash('sha256').update(text).digest();
  const embedding = new Array(2048).fill(0).map((_, i) => {
    return (hash[i % 32] / 255 - 0.5) * 0.01;
  });
  const norm = Math.sqrt(embedding.reduce((sum, v) => sum + v * v, 0));
  return embedding.map(v => v / norm);
}

/**
 * Genera embeddings en lote con rate limiting
 * @param {string[]} texts - Array de textos
 * @param {'query'|'passage'} inputType - Tipo de entrada
 * @param {Object} options - Opciones
 * @returns {Promise<number[][]>} Array de embeddings
 */
async function generateBatchEmbeddings(texts, inputType = 'passage', options = {}) {
  const provider = resolverProveedor(options);
  if (provider === 'voyage') {
    return generateBatchVoyageEmbeddings(texts, inputType, options);
  }
  if (provider === 'gemini') {
    // batchEmbedContents: un solo request por lote (mucho más rápido y con
    // menos riesgo de 429 que N llamadas individuales).
    return generateBatchGeminiEmbeddings(texts, inputType, options);
  }
  // NVIDIA NIM acepta `input` como array: un request por lote de hasta ~50.
  return generateBatchNvidiaEmbeddings(texts, inputType, options);
}

/**
 * Verifica disponibilidad del servicio NVIDIA
 * @returns {Promise<boolean>} True si disponible
 */
async function checkNvidiaAvailability() {
  try {
    await generateNvidiaEmbedding('test', 'query', { maxRetries: 1, timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  generateEmbedding,
  generateNvidiaEmbedding,
  generateGeminiEmbedding,
  generateVoyageEmbedding,
  generateBatchEmbeddings,
  generateBatchGeminiEmbeddings,
  generateBatchNvidiaEmbeddings,
  generateBatchVoyageEmbeddings,
  generateDummyEmbedding,
  validateEmbeddingDimension,
  checkNvidiaAvailability,
  resolverProveedor,
  DEFAULT_CONFIG,
  GEMINI_EMBED_CONFIG,
  VOYAGE_EMBED_CONFIG,
};