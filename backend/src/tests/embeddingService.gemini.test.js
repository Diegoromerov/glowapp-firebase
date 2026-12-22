/**
 * backend/src/tests/embeddingService.gemini.test.js
 * Proveedor Gemini de embeddings (gemini-embedding-001, 2048 d).
 * Axios se mockea: no se llama a Google en tests.
 */

'use strict';

jest.mock('axios');
const axios = require('axios');
const {
  generateGeminiEmbedding,
  generateBatchGeminiEmbeddings,
  generateEmbedding,
  generateBatchEmbeddings,
  resolverProveedor,
} = require('../services/embeddingService');

const vec = (v = 0.01) => new Array(2048).fill(v);

describe('embeddingService · proveedor Gemini', () => {
  const envOriginal = {
    key: process.env.GEMINI_API_KEY,
    provider: process.env.EMBEDDING_PROVIDER,
  };

  beforeEach(() => {
    axios.post.mockReset();
    process.env.GEMINI_API_KEY = 'clave-prueba';
    delete process.env.EMBEDDING_PROVIDER;
  });

  afterAll(() => {
    if (envOriginal.key === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = envOriginal.key;
    if (envOriginal.provider === undefined) delete process.env.EMBEDDING_PROVIDER;
    else process.env.EMBEDDING_PROVIDER = envOriginal.provider;
  });

  test('embedContent: URL, taskType query y passage, 2048 dims y header x-goog-api-key', async () => {
    axios.post.mockResolvedValue({ data: { embedding: { values: vec() } } });

    const out = await generateGeminiEmbedding('ácido hialurónico', 'query');
    expect(out).toHaveLength(2048);
    const [url1, body1, cfg1] = axios.post.mock.calls[0];
    expect(url1).toContain('/models/gemini-embedding-001:embedContent');
    expect(body1.taskType).toBe('RETRIEVAL_QUERY');
    expect(body1.outputDimensionality).toBe(2048);
    expect(cfg1.headers['x-goog-api-key']).toBe('clave-prueba');

    await generateGeminiEmbedding('chunk del corpus', 'passage');
    expect(axios.post.mock.calls[1][1].taskType).toBe('RETRIEVAL_DOCUMENT');
  });

  test('rechaza dimensión incorrecta', async () => {
    axios.post.mockResolvedValue({ data: { embedding: { values: new Array(768).fill(0.1) } } });
    await expect(generateGeminiEmbedding('x', 'query')).rejects.toThrow('Dimensión embedding incorrecta');
  });

  test('sin GEMINI_API_KEY lanza error', async () => {
    delete process.env.GEMINI_API_KEY;
    await expect(generateGeminiEmbedding('x')).rejects.toThrow('GEMINI_API_KEY no configurada');
  });

  test('reintenta en 429 y luego devuelve el embedding', async () => {
    const retryable = {
      response: {
        status: 429,
        data: { error: { message: 'Quota exceeded. Please retry in 0.01s.' } },
      },
    };
    axios.post
      .mockRejectedValueOnce(retryable)
      .mockResolvedValueOnce({ data: { embedding: { values: vec() } } });
    const out = await generateGeminiEmbedding('x', 'query', { baseDelayMs: 1, maxDelayMs: 2 });
    expect(out).toHaveLength(2048);
    expect(axios.post).toHaveBeenCalledTimes(2);
  });

  test('batch: un request por lote, conserva el orden y usa RETRIEVAL_DOCUMENT', async () => {
    axios.post.mockImplementation(async (_url, body) => ({
      data: { embeddings: body.requests.map(() => ({ values: vec() })) },
    }));
    const out = await generateBatchGeminiEmbeddings(['a', 'b', 'c'], 'passage', { batchMax: 3, delayMs: 0 });
    expect(out).toHaveLength(3);
    expect(axios.post).toHaveBeenCalledTimes(1);
    const [url, body] = axios.post.mock.calls[0];
    expect(url).toContain(':batchEmbedContents');
    expect(body.requests).toHaveLength(3);
    expect(body.requests[0].taskType).toBe('RETRIEVAL_DOCUMENT');
    expect(body.requests[0].outputDimensionality).toBe(2048);
  });

  test('batch: falla si la cantidad de embeddings no coincide con los textos', async () => {
    axios.post.mockResolvedValue({ data: { embeddings: [{ values: vec() }] } });
    await expect(
      generateBatchGeminiEmbeddings(['a', 'b'], 'passage', { batchMax: 2, delayMs: 0 })
    ).rejects.toThrow('Respuesta batch inválida');
  });

  test('resolverProveedor: EMBEDDING_PROVIDER manda; si no, gemini cuando hay GEMINI_API_KEY', () => {
    expect(resolverProveedor()).toBe('gemini');
    expect(resolverProveedor({ provider: 'nvidia' })).toBe('nvidia');
    delete process.env.GEMINI_API_KEY;
    expect(resolverProveedor()).toBe('nvidia');
  });

  test('generateEmbedding usa Gemini (no NVIDIA) cuando EMBEDDING_PROVIDER=gemini', async () => {
    process.env.EMBEDDING_PROVIDER = 'gemini';
    axios.post.mockResolvedValue({ data: { embedding: { values: vec() } } });
    const out = await generateEmbedding('consulta', 'query');
    expect(out).toHaveLength(2048);
    expect(axios.post).toHaveBeenCalledTimes(1);
    expect(String(axios.post.mock.calls[0][0])).toContain('generativelanguage.googleapis.com');
  });

  test('generateBatchEmbeddings rutea a Gemini cuando el proveedor es gemini', async () => {
    process.env.EMBEDDING_PROVIDER = 'gemini';
    axios.post.mockImplementation(async (_url, body) => ({
      data: { embeddings: body.requests.map(() => ({ values: vec() })) },
    }));
    const out = await generateBatchEmbeddings(['x', 'y'], 'passage', { batchMax: 2, delayMs: 0 });
    expect(out).toHaveLength(2);
    expect(String(axios.post.mock.calls[0][0])).toContain(':batchEmbedContents');
  });
});
