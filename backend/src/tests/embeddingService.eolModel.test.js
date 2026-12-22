/**
 * backend/src/tests/embeddingService.eolModel.test.js
 * Regresión P0 — modelos de embeddings retirados (EOL) y proveedor vigente.
 *
 * Historia:
 *  - `nvidia/nv-embedqa-e5-v5`  → EOL 2026-08-25 (HTTP 410 Gone).
 *  - `nvidia/nemotron-3-embed-1b` → EOL 2026-11-23 (HTTP 410 Gone).
 *  - `nvidia/nemotron-3.5-embed-1b/8b` → únicos del catálogo, pero responden
 *    "DEGRADED function cannot be invoked" en la cuenta.
 *  - Proveedor vigente: Google Gemini `gemini-embedding-001` con
 *    `outputDimensionality = 2048` (misma columna halfvec(2048), sin DDL).
 *
 * TEST ROJO  (antes): generateEmbedding dependía solo de NVIDIA.
 * TEST VERDE (ahora): el proveedor por defecto es Gemini (2048 d) y ningún
 *                     default apunta a un modelo retirado.
 */

const fs = require('fs');
const path = require('path');

const MODELOS_RETIRADOS = [
  'nvidia/nv-embedqa-e5-v5',
  'nvidia/nemotron-3-embed-1b',
  'nvidia/llama-3.2-nv-embedqa-1b-v2',
  'baai/bge-m3',
  'nvidia/nv-embed-v1',
];
const SRC_PATH = path.join(__dirname, '..', 'services', 'embeddingService.js');
const SOURCE = fs.readFileSync(SRC_PATH, 'utf8');

function servicioFresco(env = {}) {
  const guardados = {};
  const claves = ['NVIDIA_EMBEDDING_MODEL', 'GEMINI_EMBEDDING_MODEL', 'GEMINI_API_KEY', 'EMBEDDING_PROVIDER', 'VOYAGE_API_KEY', 'VOYAGE_MODEL'];
  for (const k of claves) guardados[k] = process.env[k];
  for (const k of claves) delete process.env[k];
  Object.assign(process.env, env);
  jest.resetModules();
  const mod = require('../services/embeddingService');
  return { mod, restaurar: () => {
    for (const k of claves) {
      if (guardados[k] === undefined) delete process.env[k];
      else process.env[k] = guardados[k];
    }
  } };
}

describe('embeddingService · proveedor vigente y modelos retirados (P0)', () => {
  test('el proveedor por defecto con GEMINI_API_KEY es gemini y usa gemini-embedding-001 (2048 d)', () => {
    const { mod, restaurar } = servicioFresco({ GEMINI_API_KEY: 'clave-de-prueba' });
    try {
      expect(mod.resolverProveedor()).toBe('gemini');
      expect(mod.GEMINI_EMBED_CONFIG.model).toBe('gemini-embedding-001');
      expect(mod.GEMINI_EMBED_CONFIG.expectedDimension).toBe(2048);
    } finally {
      restaurar();
    }
  });

  test('sin claves el proveedor cae a nvidia pero su modelo por defecto no está retirado', () => {
    const { mod, restaurar } = servicioFresco({});
    try {
      expect(mod.resolverProveedor()).toBe('nvidia');
      expect(MODELOS_RETIRADOS).not.toContain(mod.DEFAULT_CONFIG.model);
      expect(SOURCE).not.toMatch(/NVIDIA_EMBEDDING_MODEL\s*\|\|\s*['"]nvidia\/nemotron-3-embed-1b['"]/);
      expect(SOURCE).not.toMatch(/model:\s*['"]nvidia\/nv-embedqa-e5-v5['"]/);
    } finally {
      restaurar();
    }
  });

  test('EMBEDDING_PROVIDER explícito manda sobre la detección automática', () => {
    const { mod, restaurar } = servicioFresco({ GEMINI_API_KEY: 'x', EMBEDDING_PROVIDER: 'nvidia' });
    try {
      expect(mod.resolverProveedor()).toBe('nvidia');
      process.env.EMBEDDING_PROVIDER = 'gemini';
      expect(mod.resolverProveedor()).toBe('gemini');
    } finally {
      restaurar();
    }
  });

  test('ambos proveedores son configurables por entorno', () => {
    const { mod, restaurar } = servicioFresco({
      NVIDIA_EMBEDDING_MODEL: 'nvidia/nemotron-3.5-embed-1b',
      GEMINI_EMBEDDING_MODEL: 'gemini-embedding-001',
    });
    try {
      expect(mod.DEFAULT_CONFIG.model).toBe('nvidia/nemotron-3.5-embed-1b');
      expect(mod.GEMINI_EMBED_CONFIG.model).toBe('gemini-embedding-001');
      expect(SOURCE).toMatch(/process\.env\.GEMINI_EMBEDDING_MODEL/);
      expect(SOURCE).toMatch(/process\.env\.NVIDIA_EMBEDDING_MODEL/);
    } finally {
      restaurar();
    }
  });
});
