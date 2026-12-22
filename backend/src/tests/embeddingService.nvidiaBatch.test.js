/**
 * backend/src/tests/embeddingService.nvidiaBatch.test.js
 * Lote de embeddings NVIDIA (nvidia/nemotron-3.5-embed-1b, 2048 d nativas).
 * Axios se mockea: no se llama a NVIDIA en tests.
 */

'use strict';

jest.mock('axios');
const axios = require('axios');
const {
  generateBatchNvidiaEmbeddings,
  generateBatchEmbeddings,
  resolverProveedor,
} = require('../services/embeddingService');

const vec = (v = 0.01) => new Array(2048).fill(v);

describe('embeddingService · lote NVIDIA (nemotron-3.5-embed-1b)', () => {
  const envOriginal = {
    key: process.env.NVIDIA_API_KEY,
    model: process.env.NVIDIA_EMBEDDING_MODEL,
    provider: process.env.EMBEDDING_PROVIDER,
    gemini: process.env.GEMINI_API_KEY,
  };

  beforeEach(() => {
    axios.post.mockReset();
    process.env.NVIDIA_API_KEY = 'clave-prueba';
    process.env.NVIDIA_EMBEDDING_MODEL = 'nvidia/nemotron-3.5-embed-1b';
    process.env.EMBEDDING_PROVIDER = 'nvidia';
    delete process.env.GEMINI_API_KEY;
  });

  afterAll(() => {
    const restaurar = (k, v) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };
    restaurar('NVIDIA_API_KEY', envOriginal.key);
    restaurar('NVIDIA_EMBEDDING_MODEL', envOriginal.model);
    restaurar('EMBEDDING_PROVIDER', envOriginal.provider);
    restaurar('GEMINI_API_KEY', envOriginal.gemini);
  });

  test('un solo request por lote con input array, model e input_type', async () => {
    axios.post.mockImplementation(async (_url, body) => ({
      data: { data: body.input.map(() => ({ embedding: vec() })) },
    }));
    const out = await generateBatchNvidiaEmbeddings(['a', 'b', 'c'], 'passage', { batchMax: 3 });
    expect(out).toHaveLength(3);
    expect(out[0]).toHaveLength(2048);
    expect(axios.post).toHaveBeenCalledTimes(1);
    const [url, body, cfg] = axios.post.mock.calls[0];
    expect(url).toBe('https://integrate.api.nvidia.com/v1/embeddings');
    expect(body.model).toBe('nvidia/nemotron-3.5-embed-1b');
    expect(body.input).toEqual(['a', 'b', 'c']);
    expect(body.input_type).toBe('passage');
    expect(cfg.headers.Authorization).toBe('Bearer clave-prueba');
  });

  test('divide en lotes cuando hay más textos que batchMax', async () => {
    axios.post.mockImplementation(async (_url, body) => ({
      data: { data: body.input.map(() => ({ embedding: vec() })) },
    }));
    const out = await generateBatchNvidiaEmbeddings(['1', '2', '3', '4', '5'], 'query', { batchMax: 2, delayMs: 0 });
    expect(out).toHaveLength(5);
    expect(axios.post).toHaveBeenCalledTimes(3);
  });

  test('falla si el número de embeddings no coincide con los textos', async () => {
    axios.post.mockResolvedValue({ data: { data: [{ embedding: vec() }] } });
    await expect(generateBatchNvidiaEmbeddings(['a', 'b'], 'passage')).rejects.toThrow('Respuesta NVIDIA batch inválida');
  });

  test('propaga el 400 DEGRADED de NVIDIA (no se reintenta en bucle)', async () => {
    const degraded = {
      response: { status: 400, data: { detail: 'DEGRADED function cannot be invoked' } },
    };
    axios.post.mockRejectedValue(degraded);
    await expect(generateBatchNvidiaEmbeddings(['a'], 'passage')).rejects.toBe(degraded);
    expect(axios.post).toHaveBeenCalledTimes(1);
  });

  test('generateBatchEmbeddings usa la rama NVIDIA cuando el proveedor es nvidia', async () => {
    axios.post.mockImplementation(async (_url, body) => ({
      data: { data: body.input.map(() => ({ embedding: vec() })) },
    }));
    const out = await generateBatchEmbeddings(['x', 'y'], 'passage', { batchMax: 2 });
    expect(out).toHaveLength(2);
    expect(String(axios.post.mock.calls[0][0])).toContain('integrate.api.nvidia.com');
  });

  test('resolverProveedor respeta EMBEDDING_PROVIDER=nvidia', () => {
    expect(resolverProveedor()).toBe('nvidia');
  });
});
