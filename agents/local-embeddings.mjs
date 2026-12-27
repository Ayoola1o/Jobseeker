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
