/**
 * backend/src/tests/embeddingService.voyage.test.js
 * Proveedor Voyage AI (voyage-3-large, 2048 d). Axios mockeado.
 */

'use strict';

jest.mock('axios');
const axios = require('axios');
const {
  generateVoyageEmbedding,
  generateBatchVoyageEmbeddings,
  generateEmbedding,
  generateBatchEmbeddings,
  resolverProveedor,
  VOYAGE_EMBED_CONFIG,
} = require('../services/embeddingService');

const vec = (v = 0.01) => new Array(2048).fill(v);

describe('embeddingService · proveedor Voyage AI', () => {
  const envOriginal = {
    v: process.env.VOYAGE_API_KEY,
    g: process.env.GEMINI_API_KEY,
    p: process.env.EMBEDDING_PROVIDER,
  };

  beforeEach(() => {
    axios.post.mockReset();
    process.env.VOYAGE_API_KEY = 'pa-clave-prueba';
    delete process.env.EMBEDDING_PROVIDER;
    delete process.env.GEMINI_API_KEY;
  });

  afterAll(() => {
    const r = (k, v) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };
    r('VOYAGE_API_KEY', envOriginal.v);
    r('GEMINI_API_KEY', envOriginal.g);
    r('EMBEDDING_PROVIDER', envOriginal.p);
  });

  test('config por defecto: voyage-3-large, 2048 dims, baseUrl de Voyage', () => {
    expect(VOYAGE_EMBED_CONFIG.model).toBe('voyage-3-large');
    expect(VOYAGE_EMBED_CONFIG.expectedDimension).toBe(2048);
    expect(VOYAGE_EMBED_CONFIG.baseUrl).toContain('api.voyageai.com');
  });

  test('embedContent: POST /v1/embeddings con output_dimension=2048, input_type query/document', async () => {
    axios.post.mockResolvedValue({ data: { data: [{ embedding: vec() }] } });

    const out = await generateVoyageEmbedding('ácido hialurónico', 'query');
    expect(out).toHaveLength(2048);
    const [url1, body1, cfg1] = axios.post.mock.calls[0];
    expect(url1).toBe('https://api.voyageai.com/v1/embeddings');
    expect(body1.input).toEqual(['ácido hialurónico']);
    expect(body1.model).toBe('voyage-3-large');
    expect(body1.input_type).toBe('query');
    expect(body1.output_dimension).toBe(2048);
    expect(cfg1.headers.Authorization).toBe('Bearer pa-clave-prueba');

    await generateVoyageEmbedding('chunk del corpus', 'passage');
    expect(axios.post.mock.calls[1][1].input_type).toBe('document');
  });

  test('rechaza dimensión incorrecta', async () => {
    axios.post.mockResolvedValue({ data: { data: [{ embedding: new Array(1024).fill(0.1) }] } });
    await expect(generateVoyageEmbedding('x', 'query')).rejects.toThrow('Dimensión embedding incorrecta');
  });

  test('sin VOYAGE_API_KEY lanza error', async () => {
    delete process.env.VOYAGE_API_KEY;
    await expect(generateVoyageEmbedding('x')).rejects.toThrow('VOYAGE_API_KEY no configurada');
  });

  test('reintenta en 429 y luego devuelve el embedding', async () => {
    axios.post
      .mockRejectedValueOnce({ response: { status: 429, data: { error: { message: 'Rate limit. Please retry in 0.01s.' } } } })
      .mockResolvedValueOnce({ data: { data: [{ embedding: vec() }] } });
    const out = await generateVoyageEmbedding('x', 'query', { baseDelayMs: 1, maxDelayMs: 2 });
    expect(out).toHaveLength(2048);
    expect(axios.post).toHaveBeenCalledTimes(2);
  });

  test('batch: un request por lote de hasta batchMax, en orden y con document', async () => {
    axios.post.mockImplementation(async (_url, body) => ({
      data: { data: body.input.map(() => ({ embedding: vec() })) },
    }));
    const out = await generateBatchVoyageEmbeddings(['a', 'b', 'c'], 'passage', { batchMax: 3, delayMs: 0 });
    expect(out).toHaveLength(3);
    expect(axios.post).toHaveBeenCalledTimes(1);
    const [url, body] = axios.post.mock.calls[0];
    expect(url).toContain('api.voyageai.com');
    expect(body.input).toEqual(['a', 'b', 'c']);
    expect(body.input_type).toBe('document');
    expect(body.output_dimension).toBe(2048);
  });

  test('batch: falla si la cantidad de embeddings no coincide', async () => {
    axios.post.mockResolvedValue({ data: { data: [{ embedding: vec() }] } });
    await expect(generateBatchVoyageEmbeddings(['a', 'b'], 'passage')).rejects.toThrow('Respuesta Voyage batch inválida');
  });

  test('resolverProveedor: Voyage tiene prioridad si hay VOYAGE_API_KEY', () => {
    expect(resolverProveedor()).toBe('voyage');
    process.env.EMBEDDING_PROVIDER = 'gemini';
    expect(resolverProveedor()).toBe('gemini');
    delete process.env.EMBEDDING_PROVIDER;
    delete process.env.VOYAGE_API_KEY;
    process.env.GEMINI_API_KEY = 'x';
    expect(resolverProveedor()).toBe('gemini');
  });

  test('generateEmbedding y generateBatchEmbeddings enrutan a Voyage', async () => {
    axios.post.mockImplementation(async (_url, body) => ({
      data: { data: (Array.isArray(body.input) ? body.input : [body.input]).map(() => ({ embedding: vec() })) },
    }));
    const uno = await generateEmbedding('hola', 'query');
    expect(uno).toHaveLength(2048);
    const lote = await generateBatchEmbeddings(['a', 'b'], 'passage', { batchMax: 2, delayMs: 0 });
    expect(lote).toHaveLength(2);
    expect(String(axios.post.mock.calls[0][0])).toContain('api.voyageai.com');
  });
});
