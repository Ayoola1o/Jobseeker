import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const DEFAULT_LOCAL_EMBEDDING_MODEL = 'Xenova/all-MiniLM-L6-v2';

const VALID_PROVIDERS = new Set(['local', 'auto', 'huggingface', 'gemini']);

let cachedModelId = '';
let cachedExtractorPromise = null;
let lastLoadError = '';
let lastReadyAt = null;
let lastLatencyMs = null;

function cleanStr(value) {
  return String(value ?? '').trim();
}

export function resolveLocalEmbeddingConfig(env = process.env) {
  const rawProvider = cleanStr(env.EMBEDDING_PROVIDER).toLowerCase();
  const provider = VALID_PROVIDERS.has(rawProvider) ? rawProvider : 'local';
  const model = cleanStr(env.LOCAL_EMBEDDING_MODEL) || DEFAULT_LOCAL_EMBEDDING_MODEL;
  return {
    provider,
    model,
    enabled: provider === 'local' || provider === 'auto',
    runtime: '@huggingface/transformers (ONNX q8 CPU)'
  };
}

function tensorToVectors(output, expectedCount) {
  if (!output) return [];
  if (typeof output.tolist === 'function') {
    const raw = output.tolist();
    if (Array.isArray(raw) && raw.length && Array.isArray(raw[0])) {
      return raw.map(row => row.map(v => Number(v) || 0));
    }
    if (Array.isArray(raw) && expectedCount === 1) {
      return [raw.map(v => Number(v) || 0)];
    }
  }
  if (Array.isArray(output)) {
    if (output.length && Array.isArray(output[0])) {
      return output.map(row => row.map(v => Number(v) || 0));
    }
    if (expectedCount === 1) {
      return [output.map(v => Number(v) || 0)];
    }
  }
  return [];
}

async function getExtractor(modelId, pipelineFactory = null) {
  const cleanModel = cleanStr(modelId) || DEFAULT_LOCAL_EMBEDDING_MODEL;
  if (typeof pipelineFactory === 'function') {
    return pipelineFactory('feature-extraction', cleanModel, { dtype: 'q8' });
  }
  if (cachedExtractorPromise && cachedModelId === cleanModel) {
    return cachedExtractorPromise;
  }
  cachedModelId = cleanModel;
  lastLoadError = '';
  cachedExtractorPromise = (async () => {
    try {
      const mod = await import('@huggingface/transformers');
      const pipelineFn = mod.pipeline;
      if (typeof pipelineFn !== 'function') {
        throw new Error('Transformers.js pipeline API is unavailable.');
      }
      if (mod.env && typeof mod.env === 'object') {
        mod.env.allowLocalModels = true;
        const configuredCacheDir = cleanStr(process.env.TRANSFORMERS_CACHE_DIR);
        const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
        if (configuredCacheDir || isServerless) {
          mod.env.cacheDir = configuredCacheDir || join(tmpdir(), 'jobhunta-transformers-cache');
        }
      }
      const extractor = await pipelineFn('feature-extraction', cleanModel, { dtype: 'q8' });
      lastReadyAt = new Date().toISOString();
      return extractor;
    } catch (err) {
      lastLoadError = String(err?.message || 'Failed to load local transformer embedding model.');
      cachedExtractorPromise = null;
      throw err;
    }
  })();
  return cachedExtractorPromise;
}

export async function embedLocalTexts(
  texts,
  { model = resolveLocalEmbeddingConfig().model, pipelineFactory = null } = {}
) {
  const list = Array.isArray(texts) ? texts.map(t => String(t ?? '').slice(0, 2000)) : [];
  if (!list.length) {
    return { vectors: [], model: cleanStr(model) || DEFAULT_LOCAL_EMBEDDING_MODEL, latencyMs: 0 };
  }
  const cleanModel = cleanStr(model) || DEFAULT_LOCAL_EMBEDDING_MODEL;
  const startedAt = Date.now();
  const extractor = await getExtractor(cleanModel, pipelineFactory);
  const output = await extractor(list, { pooling: 'mean', normalize: true });
  const vectors = tensorToVectors(output, list.length);
  if (vectors.length !== list.length || vectors.some(v => !Array.isArray(v) || !v.length)) {
    const err = new Error('Local transformer embedding returned unexpected vector output.');
    err.provider = 'local';
    err.httpStatus = 502;
    throw err;
  }
  const latencyMs = Math.max(1, Date.now() - startedAt);
  lastLatencyMs = latencyMs;
  lastReadyAt = new Date().toISOString();
  lastLoadError = '';
  return { vectors, model: cleanModel, latencyMs };
}

export function getLocalEmbeddingSnapshot() {
  const cfg = resolveLocalEmbeddingConfig();
  return {
    provider: 'local',
    configured: true,
    enabled: cfg.enabled,
    embeddingProviderSetting: cfg.provider,
    model: cfg.model,
    runtime: cfg.runtime,
    loaded: Boolean(cachedExtractorPromise && !lastLoadError),
    lastReadyAt,
    lastLatencyMs,
    lastError: lastLoadError,
    costLabel: '$0.00 / 0 credits'
  };
}

export async function probeLocalEmbeddings({
  model = resolveLocalEmbeddingConfig().model,
  pipelineFactory = null
} = {}) {
  const checkedAt = new Date().toISOString();
  const cfg = resolveLocalEmbeddingConfig();
  const cleanModel = cleanStr(model) || cfg.model;
  try {
    const res = await embedLocalTexts(['healthcheck'], { model: cleanModel, pipelineFactory });
    const dims = res.vectors[0]?.length || 0;
    return {
      configured: true,
      enabled: cfg.enabled,
      ok: true,
      status: 'operational',
      model: res.model,
      runtime: cfg.runtime,
      dimensions: dims,
      latencyMs: res.latencyMs,
      loaded: true,
      costLabel: '$0.00 / 0 credits',
      detail: `${res.model} ready locally (${dims}d · ${res.latencyMs}ms · 0 API credits)`,
      checkedAt
    };
  } catch (err) {
    const msg = String(err?.message || 'Unable to load local transformer model').slice(0, 180);
    return {
      configured: true,
      enabled: cfg.enabled,
      ok: false,
      status: 'degraded',
      model: cleanModel,
      runtime: cfg.runtime,
      dimensions: 0,
      latencyMs: null,
      loaded: false,
      costLabel: '$0.00 / 0 credits',
      detail: `Local model unavailable (${msg}) — falls back to Gemini embeddings`,
      checkedAt
    };
  }
}

export const DEFAULT_DIAGNOSTIC_QUERY = '24/7 emergency plumber offering leak detection and burst pipe repair';

export const DEFAULT_DIAGNOSTIC_SNIPPETS = Object.freeze([
  'Apex Plumbing & Drain — 24 hour emergency pipe repair, leak detection, and water heater installation.',
  'Bright Smile Dental — cosmetic teeth whitening, Invisalign, and routine family dentistry.',
  'Rapid Rooters LLC — residential sewer line clearing, drain snaking, and urgent plumbing dispatch.',
  'Metro Bakery & Cafe — artisan sourdough bread, wedding cakes, and morning espresso bar.'
]);

function dotCosine(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || !a.length || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = Number(a[i]) || 0;
    const y = Number(b[i]) || 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}

function vectorNorm(v) {
  if (!Array.isArray(v) || !v.length) return 0;
  let sum = 0;
  for (const x of v) sum += (Number(x) || 0) ** 2;
  return Math.sqrt(sum);
}

export async function runLocalEmbeddingsDiagnostics({
  model = resolveLocalEmbeddingConfig().model,
  query = '',
  snippets = null,
  pipelineFactory = null
} = {}) {
  const checkedAt = new Date().toISOString();
  const cfg = resolveLocalEmbeddingConfig();
  const cleanModel = cleanStr(model) || cfg.model;
  const cleanQuery = cleanStr(query).slice(0, 600) || DEFAULT_DIAGNOSTIC_QUERY;
  const rawSnippets = Array.isArray(snippets) && snippets.length
    ? snippets
    : [...DEFAULT_DIAGNOSTIC_SNIPPETS];
  const cleanSnippets = rawSnippets
    .map(s => cleanStr(s).slice(0, 400))
    .filter(Boolean)
    .slice(0, 8);
  if (!cleanSnippets.length) {
    cleanSnippets.push(...DEFAULT_DIAGNOSTIC_SNIPPETS);
  }

  try {
    const inputs = [cleanQuery, ...cleanSnippets];
    const startedAt = Date.now();
    const res = await embedLocalTexts(inputs, { model: cleanModel, pipelineFactory });
    const latencyMs = Math.max(1, res.latencyMs || (Date.now() - startedAt));
    const qVec = res.vectors[0] || [];
    const dims = qVec.length;
    const norms = res.vectors.map(vectorNorm);
    const avgNorm = norms.length ? norms.reduce((a, b) => a + b, 0) / norms.length : 0;
    const normCheckOk = dims > 0 && avgNorm >= 0.95 && avgNorm <= 1.05;

    const results = cleanSnippets
      .map((text, idx) => {
        const sim = dotCosine(qVec, res.vectors[idx + 1]);
        const scorePct = Math.max(0, Math.min(100, Math.round(sim * 100)));
        const grade = scorePct >= 55 ? 'Strong match' : (scorePct >= 30 ? 'Related' : 'Low match');
        return {
          index: idx + 1,
          text,
          similarity: Number(sim.toFixed(4)),
          scorePct,
          grade
        };
      })
      .sort((a, b) => b.similarity - a.similarity);

    const spread = results.length >= 2 ? (results[0].similarity - results[results.length - 1].similarity) : results[0]?.similarity || 0;
    const rankingCheckOk = results.length >= 2 ? results[0].similarity > results[results.length - 1].similarity : true;
    const ok = dims > 0 && normCheckOk && rankingCheckOk;
    const rssMb = Math.round((process.memoryUsage().rss / 1048576) * 10) / 10;

    return {
      ok,
      status: ok ? 'pass' : 'warn',
      model: res.model,
      runtime: cfg.runtime,
      query: cleanQuery,
      snippetCount: cleanSnippets.length,
      dimensions: dims,
      avgVectorNorm: Number(avgNorm.toFixed(4)),
      normCheckOk,
      rankingCheckOk,
      similaritySpread: Number(spread.toFixed(4)),
      latencyMs,
      msPerText: Math.max(1, Math.round(latencyMs / inputs.length)),
      memoryRssMb: rssMb,
      creditsUsed: 0,
      apiKeyRequired: false,
      costLabel: '$0.00 / 0 credits',
      results,
      summary: ok
        ? `PASS — ${res.model} produced ${dims}d normalized vectors for ${inputs.length} texts in ${latencyMs}ms (0 API credits).`
        : `WARN — ${res.model} returned ${dims}d vectors (norm=${avgNorm.toFixed(3)}, spread=${spread.toFixed(3)}) in ${latencyMs}ms.`,
      checkedAt
    };
  } catch (err) {
    const msg = String(err?.message || 'Unable to run local transformer diagnostics').slice(0, 220);
    return {
      ok: false,
      status: 'fail',
      model: cleanModel,
      runtime: cfg.runtime,
      query: cleanQuery,
      snippetCount: cleanSnippets.length,
      dimensions: 0,
      avgVectorNorm: 0,
      normCheckOk: false,
      rankingCheckOk: false,
      similaritySpread: 0,
      latencyMs: 0,
      msPerText: 0,
      creditsUsed: 0,
      apiKeyRequired: false,
      costLabel: '$0.00 / 0 credits',
      results: [],
      error: msg,
      summary: `FAIL — ${cleanModel} diagnostics error: ${msg}`,
      checkedAt
    };
  }
}

