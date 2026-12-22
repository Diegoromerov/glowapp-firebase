#!/usr/bin/env node
/**
 * backend/scripts/reembedCorpusGemini.js
 * Re-embebe TODO el corpus de `beauty_knowledge_embeddings` con Google Gemini
 * (gemini-embedding-001, 2048 dims) y reconstruye el índice HNSW.
 *
 * Contexto: el modelo NVIDIA que generó los vectores originales
 * (nvidia/nemotron-3-embed-1b) quedó EOL (HTTP 410, 2026-11-23). Los vectores
 * viejos NO son comparables con consultas de otro modelo, así que hay que
 * re-embebir cada chunk antes de activar el proveedor Gemini en producción.
 *
 * Uso:
 *   node scripts/reembedCorpusGemini.js [--dry-run] [--limit=N] [--batch=50] [--no-reindex]
 *
 * Requisitos en el entorno: GEMINI_API_KEY y RAG_DATABASE_URL (ragPool).
 */

require('dotenv').config();
const { ragPool } = require('../src/config/db');
const { generateBatchEmbeddings, resolverProveedor } = require('../src/services/embeddingService');

const MAX_EMBED_CHARS = 1400; // mismo límite que ingestCanonicalCorpus.js (unidad de embedding)
const MAX_CONTENT_CHARS = 4000; // content[0:4000] antes de truncar, igual que la ingesta canónica

function parseArgs(argv) {
  const out = { dryRun: false, limit: null, batch: 50, reindex: true, delayMs: 36000, startAfter: 0 };
  for (const a of argv) {
    if (a === '--dry-run') out.dryRun = true;
    else if (a === '--no-reindex') out.reindex = false;
    else if (a.startsWith('--limit=')) out.limit = Math.max(1, parseInt(a.split('=')[1], 10) || 50);
    else if (a.startsWith('--batch=')) out.batch = Math.max(1, Math.min(100, parseInt(a.split('=')[1], 10) || 50));
    else if (a.startsWith('--delay=')) out.delayMs = Math.max(0, parseInt(a.split('=')[1], 10) || 0);
    else if (a.startsWith('--start-after=')) out.startAfter = Math.max(0, parseInt(a.split('=')[1], 10) || 0);
  }
  return out;
}

function textoEmbedding(title, content) {
  const base = `${title || ''}\n\n${String(content || '').substring(0, MAX_CONTENT_CHARS)}`;
  return base.length > MAX_EMBED_CHARS ? base.substring(0, MAX_EMBED_CHARS) : base;
}

function vectorLiteral(emb) {
  return '[' + emb.map((v) => Number(v).toFixed(6)).join(',') + ']';
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const provider = resolverProveedor();
  console.log(`[reembed] proveedor=${provider} dryRun=${args.dryRun} limit=${args.limit || 'todos'} batch=${args.batch} delay=${args.delayMs}ms startAfter=${args.startAfter}`);

  const totalRes = await ragPool.query('SELECT count(*)::int AS n FROM beauty_knowledge_embeddings WHERE deleted_at IS NULL');
  const total = totalRes.rows[0].n;
  console.log(`[reembed] chunks activos: ${total}`);

  // Leer filas en bloques ordenados por id (keyset pagination para no depender de OFFSET).
  let ultimoId = args.startAfter;
  let procesados = 0;
  const objetivo = args.limit || total;

  while (procesados < objetivo) {
    const tomar = Math.min(args.batch, objetivo - procesados);
    const { rows } = await ragPool.query(
      `SELECT id, title, content
         FROM beauty_knowledge_embeddings
        WHERE deleted_at IS NULL AND id > $1
        ORDER BY id ASC
        LIMIT $2`,
      [ultimoId, tomar]
    );
    if (rows.length === 0) break;

    const textos = rows.map((r) => textoEmbedding(r.title, r.content));
    const vectores = await generateBatchEmbeddings(textos, 'passage', {
      batchMax: args.batch,
      delayMs: 0,
    });
    if (vectores.length !== rows.length) {
      throw new Error(`Se esperaban ${rows.length} vectores y llegaron ${vectores.length}`);
    }

    if (!args.dryRun) {
      const ids = rows.map((r) => r.id);
      const literales = vectores.map(vectorLiteral);
      await ragPool.query(
        `UPDATE beauty_knowledge_embeddings b
            SET embedding = v.emb::halfvec, updated_at = NOW()
           FROM (SELECT unnest($1::bigint[]) AS id, unnest($2::text[]) AS emb) v
          WHERE b.id = v.id`,
        [ids, literales]
      );
    }

    procesados += rows.length;
    ultimoId = rows[rows.length - 1].id;
    console.log(`[reembed] progreso ${procesados}/${objetivo} (último id ${ultimoId})`);

    // Cuota free tier de Gemini: 100 requests/min → se pausa entre lotes.
    if (procesados < objetivo && rows.length === tomar && args.delayMs > 0) {
      await new Promise((r) => setTimeout(r, args.delayMs));
    }
  }

  if (!args.dryRun && args.reindex && procesados > 0) {
    console.log('[reembed] REINDEX índice HNSW...');
    const t0 = Date.now();
    await ragPool.query('REINDEX INDEX idx_beauty_knowledge_embedding_hnsw');
    await ragPool.query('ANALYZE beauty_knowledge_embeddings');
    console.log(`[reembed] REINDEX listo en ${Date.now() - t0} ms`);
  }

  console.log(`[reembed] OK ${args.dryRun ? '(dry-run)' : ''} procesados=${procesados}`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error('[reembed] ERROR', e.message);
    process.exit(1);
  });
