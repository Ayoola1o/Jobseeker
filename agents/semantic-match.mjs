import { GoogleGenAI } from '@google/genai';
import { createHash } from 'node:crypto';
import { resolveGeminiApiKey } from './model-adapter.mjs';
import { resolveLocalEmbeddingConfig, embedLocalTexts } from './local-embeddings.mjs';
import { HF_ROUTER_BASE, isHuggingFaceEmbeddingFallbackStatus } from './huggingface-adapter.mjs';

export const EMBEDDING_MODEL = 'gemini-embedding-2';
const MAX_CACHE_ENTRIES = 600;
const MAX_MEDIA_BYTES = 4 * 1024 * 1024;
const ALLOWED_IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const ALLOWED_AUDIO_MIME = new Set(['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/ogg', 'audio/webm', 'audio/mp4', 'audio/m4a']);

// Bounded in-memory embedding cache keyed by `${leadId}:${contentHash}`
const embeddingCache = new Map();

function getCachedEmbedding(key) {
  if (!embeddingCache.has(key)) return null;
  const val = embeddingCache.get(key);
  embeddingCache.delete(key);
  embeddingCache.set(key, val);
  return val;
}

function setCachedEmbedding(key, vector) {
  if (embeddingCache.has(key)) embeddingCache.delete(key);
  embeddingCache.set(key, vector);
  if (embeddingCache.size > MAX_CACHE_ENTRIES) {
    const oldest = embeddingCache.keys().next().value;
    if (oldest !== undefined) embeddingCache.delete(oldest);
  }
}

export function cosineSimilarity(vecA, vecB) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || !vecA.length || vecA.length !== vecB.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    const a = Number(vecA[i]) || 0;
    const b = Number(vecB[i]) || 0;
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function buildLeadEmbeddingText(lead = {}) {
  const parts = [];
  if (lead.name) parts.push(`Business: ${String(lead.name).trim()}`);
  if (lead.industry) parts.push(`Industry: ${String(lead.industry).trim()}`);
  const loc = [lead.city, lead.state, lead.country].filter(Boolean).join(', ');
  if (loc) parts.push(`Location: ${loc}`);
  if (lead.platform) parts.push(`Platform: ${String(lead.platform).trim()}`);
  if (Array.isArray(lead.techStack) && lead.techStack.length) {
    parts.push(`Tech stack: ${lead.techStack.slice(0, 12).join(', ')}`);
  }
  if (lead.website) parts.push(`Website: ${String(lead.website).trim()}`);
  if (lead.email) parts.push(`Has email contact`);
  if (lead.rating) parts.push(`Rating: ${lead.rating}`);
  if (lead.searchRank) parts.push(`Search rank: #${lead.searchRank}`);
  if (lead.auditReport?.overallScore !== undefined) {
    parts.push(`Website audit score: ${lead.auditReport.overallScore}/100`);
  }
  if (lead.aboutSummary || lead.about) {
    parts.push(`About: ${String(lead.aboutSummary || lead.about).replace(/\s+/g, ' ').trim().slice(0, 500)}`);
  }
  if (Array.isArray(lead.notes) && lead.notes.length) {
    const noteText = lead.notes.slice(-3).map(n => String(n?.text || '').trim()).filter(Boolean).join(' | ');
    if (noteText) parts.push(`Notes: ${noteText.slice(0, 300)}`);
  }
  if (Array.isArray(lead.tagNames) && lead.tagNames.length) {
    parts.push(`Tags: ${lead.tagNames.join(', ')}`);
  }
  if (lead.classification) parts.push(`Status: ${lead.classification}`);
  return parts.join('\n').slice(0, 1800) || 'Unnamed business lead';
}

function parseDataUrl(dataUrl, allowedMimes, label) {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = dataUrl.trim().match(/^data:([^;]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) {
    const err = new Error(`Invalid ${label} format. Provide a valid base64 data URL.`);
    err.status = 400;
    throw err;
  }
  const mimeType = match[1].toLowerCase().trim();
  if (!allowedMimes.has(mimeType)) {
    const err = new Error(`Unsupported ${label} type (${mimeType}).`);
    err.status = 400;
    throw err;
  }
  const base64Data = match[2].replace(/\s+/g, '');
  const approxBytes = Math.floor((base64Data.length * 3) / 4);
  if (!base64Data || approxBytes > MAX_MEDIA_BYTES) {
    const err = new Error(`${label} file must be under 4 MB.`);
    err.status = 400;
    throw err;
  }
  return { mimeType, data: base64Data };
}

function createEmbeddingClient(apiKey) {
  return new GoogleGenAI({
    apiKey: String(apiKey || '').trim(),
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
  });
}

async function embedSingleContent(ai, content) {
  const result = await ai.models.embedContent({
    model: EMBEDDING_MODEL,
    contents: [content]
  });
  const values = result?.embeddings?.[0]?.values;
  if (!Array.isArray(values) || !values.length) {
    throw new Error('Gemini embedding response did not include vector values.');
  }
  return values;
}

async function embedHuggingFaceTexts(texts, { token, model }) {
  const response = await fetch(`${HF_ROUTER_BASE}/embeddings`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ model, input: texts }),
    signal: AbortSignal.timeout(20_000)
  }).catch(cause => {
    const timeout = cause?.name === 'TimeoutError' || cause?.name === 'AbortError';
    throw Object.assign(new Error(timeout ? 'Hugging Face embeddings timed out.' : 'Hugging Face embeddings router is unreachable.', { cause }), {
      provider: 'huggingface', httpStatus: timeout ? 408 : 0, status: 502
    });
  });
  if (!response.ok) {
    const error = new Error(`Hugging Face embeddings request failed (${response.status}).`);
    error.httpStatus = response.status;
    error.provider = 'huggingface';
    error.status = response.status === 429 ? 429 : 502;
    throw error;
  }
  const payload = await response.json();
  const vectors = Array.isArray(payload?.data)
    ? [...payload.data].sort((a, b) => Number(a.index) - Number(b.index)).map(item => item.embedding)
    : [];
  if (vectors.length !== texts.length || vectors.some(vector => !Array.isArray(vector) || !vector.length)) {
    const error = new Error('Hugging Face embeddings response did not include one vector per input.');
    error.httpStatus = 502;
    error.provider = 'huggingface';
    error.status = 502;
    throw error;
  }
  return {
    vectors,
    usageTokens: Number(payload?.usage?.total_tokens || payload?.usage?.prompt_tokens || 0) || 0
  };
}

function rankVectorResults(queryVector, results, topK) {
  return results
    .map(({ lead, vector }) => {
      const similarity = cosineSimilarity(queryVector, vector);
      return {
        id: lead.id,
        name: lead.name || 'Unnamed Business',
        industry: lead.industry || '',
        city: lead.city || '',
        similarity: Number(similarity.toFixed(4)),
        scorePct: Math.max(0, Math.min(100, Math.round(similarity * 100)))
      };
    })
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, Math.max(1, Math.min(100, Number(topK) || 50)));
}

export async function rankLeadsBySemanticMatch({
  query = '',
  imageDataUrl = '',
  audioDataUrl = '',
  leads = [],
  topK = 50,
  apiKey = null,
  embedClient = null,
  localPipelineFactory = null,
  providerOverride = '',
  localModelOverride = '',
  hfEmbeddingModelOverride = '',
  fallbackToGeminiOverride = null,
  onTelemetry = null
} = {}) {
  const cleanQuery = String(query || '').trim().slice(0, 1000);
  const parsedImage = imageDataUrl ? parseDataUrl(imageDataUrl, ALLOWED_IMAGE_MIME, 'image') : null;
  const parsedAudio = audioDataUrl ? parseDataUrl(audioDataUrl, ALLOWED_AUDIO_MIME, 'audio') : null;
  const isTextOnly = Boolean(cleanQuery && !parsedImage && !parsedAudio);

  const rawLocalCfg = resolveLocalEmbeddingConfig();
  const localCfg = localModelOverride && String(localModelOverride).trim()
    ? { ...rawLocalCfg, model: String(localModelOverride).trim().slice(0, 120) }
    : rawLocalCfg;
  const overrideProv = String(providerOverride || '').trim().toLowerCase();
  const explicitProvider = ['local', 'gemini', 'huggingface', 'auto'].includes(overrideProv)
    ? (overrideProv === 'auto' ? '' : overrideProv)
    : String(process.env.EMBEDDING_PROVIDER || '').trim().toLowerCase();
  const hfToken = String(process.env.HF_TOKEN || '').trim();
  const hfModel = String(hfEmbeddingModelOverride || process.env.HF_EMBEDDING_MODEL || '').trim();
  const fallbackRaw = String(process.env.HF_FALLBACK_TO_GEMINI ?? 'true').trim().toLowerCase();
  const fallbackToGemini = typeof fallbackToGeminiOverride === 'boolean'
    ? fallbackToGeminiOverride
    : !(fallbackRaw === 'false' || fallbackRaw === '0' || fallbackRaw === 'no');
  const hasGeminiFallback = Boolean(embedClient || apiKey || resolveGeminiApiKey().configured);
  const isValidHfModel = Boolean(hfModel && hfModel.includes('/') && !/^gemini-/i.test(hfModel));

  // Preserve explicit embedClient injection for existing unit tests unless local is explicitly forced
  const hasExplicitHf = Boolean(isTextOnly && hfToken && isValidHfModel && explicitProvider !== 'local' && explicitProvider !== 'gemini');
  const preferLocal = Boolean(
    isTextOnly &&
    explicitProvider !== 'gemini' &&
    explicitProvider !== 'huggingface' &&
    (!hasExplicitHf || explicitProvider === 'local') &&
    (!embedClient || explicitProvider === 'local' || typeof localPipelineFactory === 'function')
  );
  const useHuggingFace = Boolean(hasExplicitHf && explicitProvider !== 'local');
  const selectedModel = useHuggingFace
    ? `hf:${hfModel}`
    : preferLocal
      ? `local:${localCfg.model}`
      : EMBEDDING_MODEL;

  const emitTelemetry = info => {
    if (typeof onTelemetry === 'function') {
      try { onTelemetry(info); } catch {}
    }
  };
  let fallbackUsed = false;

  const runLocalMatching = async (markedFallback = false) => {
    const localModelId = `local:${localCfg.model}`;
    const candidates = leads.slice(0, 80);
    let cachedCount = 0;
    const results = [];
    const toEmbed = [];
    for (const lead of candidates) {
      const text = buildLeadEmbeddingText(lead);
      const hash = createHash('sha1').update(text).digest('hex').slice(0, 16);
      const cacheKey = `${localModelId}:${lead.id}:${hash}`;
      const cached = getCachedEmbedding(cacheKey);
      if (cached) {
        cachedCount++;
        results.push({ lead, vector: cached });
      } else {
        toEmbed.push({ lead, text, cacheKey });
      }
    }
    const startedAt = Date.now();
    const localRes = await embedLocalTexts(
      [cleanQuery, ...toEmbed.map(entry => entry.text)],
      { model: localCfg.model, pipelineFactory: localPipelineFactory }
    );
    const latencyMs = localRes.latencyMs || (Date.now() - startedAt);
    const queryVector = localRes.vectors[0];
    toEmbed.forEach((entry, index) => {
      const vector = localRes.vectors[index + 1];
      setCachedEmbedding(entry.cacheKey, vector);
      results.push({ lead: entry.lead, vector });
    });
    const ranked = rankVectorResults(queryVector, results, topK);
    emitTelemetry({
      provider: 'local',
      endpoint: 'local/transformers',
      model: localCfg.model,
      status: 200,
      latencyMs,
      tokens: 0,
      creditsUsed: 0,
      embeddedCount: toEmbed.length + 1,
      cachedCount,
      ok: true,
      fallbackUsed: markedFallback,
      message: `${localCfg.model} (0 credits) — embedded ${toEmbed.length + 1} text(s), ${cachedCount} cached, ${ranked.length} match(es)`
    });
    return {
      provider: 'local',
      model: localModelId,
      creditsUsed: 0,
      ...(markedFallback ? { fallbackUsed: true } : {}),
      matches: ranked,
      totalCompared: candidates.length,
      cachedCount,
      embeddedCount: toEmbed.length + 1,
      latencyMs
    };
  };

  if (isTextOnly && hfToken && hfModel && !isValidHfModel && explicitProvider !== 'local' && fallbackToGemini && hasGeminiFallback) {
    fallbackUsed = true;
    emitTelemetry({
      provider: 'huggingface',
      endpoint: '/v1/embeddings',
      model: hfModel,
      status: 400,
      latencyMs: 0,
      tokens: 0,
      embeddedCount: 0,
      cachedCount: 0,
      ok: false,
      fallbackUsed: true,
      message: `Skipped non-Hugging Face model ID '${hfModel}' in HF_EMBEDDING_MODEL — using Gemini ${EMBEDDING_MODEL} (set HF_EMBEDDING_MODEL to e.g. BAAI/bge-m3).`
    });
  }

  if (!cleanQuery && !parsedImage && !parsedAudio) {
    const err = new Error('Enter a search description, or attach an image or audio clip to match leads.');
    err.status = 400;
    throw err;
  }
  if (!Array.isArray(leads) || !leads.length) {
    return { provider: useHuggingFace ? 'huggingface' : (preferLocal ? 'local' : 'gemini'), model: selectedModel, matches: [], totalCompared: 0, cachedCount: 0, embeddedCount: 0, latencyMs: 0 };
  }

  if (preferLocal) {
    try {
      return await runLocalMatching(false);
    } catch (error) {
      emitTelemetry({
        provider: 'local',
        endpoint: 'local/transformers',
        model: localCfg.model,
        status: Number(error?.httpStatus) || 503,
        latencyMs: 0,
        tokens: 0,
        embeddedCount: 0,
        cachedCount: 0,
        ok: false,
        fallbackUsed: hasGeminiFallback,
        message: `Local transformers unavailable (${String(error?.message || 'load failed').slice(0, 120)}) — falling back to Gemini`
      });
      if (!hasGeminiFallback) {
        error.provider = 'local';
        throw error;
      }
      fallbackUsed = true;
    }
  }

  if (useHuggingFace) {
    const candidates = leads.slice(0, 80);
    let cachedCount = 0;
    const results = [];
    const toEmbed = [];
    for (const lead of candidates) {
      const text = buildLeadEmbeddingText(lead);
      const hash = createHash('sha1').update(text).digest('hex').slice(0, 16);
      const cacheKey = `${selectedModel}:${lead.id}:${hash}`;
      const cached = getCachedEmbedding(cacheKey);
      if (cached) {
        cachedCount++;
        results.push({ lead, vector: cached });
      } else {
        toEmbed.push({ lead, text, cacheKey });
      }
    }
    const startedAt = Date.now();
    let hfResult;
    try {
      hfResult = await embedHuggingFaceTexts(
        [cleanQuery, ...toEmbed.map(entry => entry.text)],
        { token: hfToken, model: hfModel }
      );
    } catch (error) {
      const latencyMs = Date.now() - startedAt;
      const errStatus = Number(error?.httpStatus ?? (error?.name === 'TimeoutError' ? 408 : 502));
      const canFallback = fallbackToGemini && hasGeminiFallback && isHuggingFaceEmbeddingFallbackStatus(errStatus);
      error.provider = 'huggingface';
      emitTelemetry({
        provider: 'huggingface',
        endpoint: '/v1/embeddings',
        model: hfModel,
        status: errStatus,
        latencyMs,
        tokens: 0,
        embeddedCount: toEmbed.length + 1,
        cachedCount,
        ok: false,
        fallbackUsed: canFallback,
        message: canFallback
          ? `${hfModel}: ${error.message} Falling back to Gemini ${EMBEDDING_MODEL}.`
          : String(error?.message || 'Hugging Face embeddings failed.')
      });
      if (canFallback) {
        fallbackUsed = true;
      } else {
        throw error;
      }
    }
    if (hfResult) {
      const latencyMs = Date.now() - startedAt;
      const queryVectors = hfResult.vectors;
      const queryVector = queryVectors[0];
      toEmbed.forEach((entry, index) => {
        const vector = queryVectors[index + 1];
        setCachedEmbedding(entry.cacheKey, vector);
        results.push({ lead: entry.lead, vector });
      });
      const ranked = rankVectorResults(queryVector, results, topK);
      emitTelemetry({
        provider: 'huggingface',
        endpoint: '/v1/embeddings',
        model: hfModel,
        status: 200,
        latencyMs,
        tokens: hfResult.usageTokens || 0,
        embeddedCount: toEmbed.length + 1,
        cachedCount,
        ok: true,
        message: `${hfModel} — embedded ${toEmbed.length + 1} text(s), ${cachedCount} cached, ${ranked.length} match(es)`
      });
      return {
        provider: 'huggingface',
        model: selectedModel,
        matches: ranked,
        totalCompared: candidates.length,
        cachedCount,
        embeddedCount: toEmbed.length + 1,
        latencyMs
      };
    }
  }

  let ai = embedClient;
  if (!ai) {
    const key = apiKey || resolveGeminiApiKey().value;
    if (!key) {
      const err = new Error('Gemini API key is not configured. Set GEMINI_API_KEY in Settings > Secrets to use Smart Search & Match.');
      err.status = 503;
      err.provider = 'gemini';
      throw err;
    }
    ai = createEmbeddingClient(key);
  }

  // Build multimodal query input cleanly for gemini-embedding-2
  const queryParts = [];
  if (cleanQuery) queryParts.push({ text: cleanQuery });
  if (parsedImage) queryParts.push({ inlineData: { data: parsedImage.data, mimeType: parsedImage.mimeType } });
  if (parsedAudio) queryParts.push({ inlineData: { data: parsedAudio.data, mimeType: parsedAudio.mimeType } });
  const queryContent = queryParts.length === 1 && cleanQuery ? cleanQuery : { parts: queryParts };

  const startedAt = Date.now();
  let queryVector;
  let cachedCount = 0;
  const results = [];
  const toEmbed = [];
  const candidates = leads.slice(0, 80);

  try {
    queryVector = await embedSingleContent(ai, queryContent);

    for (const lead of candidates) {
      const text = buildLeadEmbeddingText(lead);
      const hash = createHash('sha1').update(text).digest('hex').slice(0, 16);
      const cacheKey = `${EMBEDDING_MODEL}:${lead.id}:${hash}`;
      const cached = getCachedEmbedding(cacheKey);
      if (cached) {
        cachedCount++;
        results.push({ lead, vector: cached });
      } else {
        toEmbed.push({ lead, text, cacheKey });
      }
    }

    // Embed uncached leads with bounded concurrency (4 at a time)
    const concurrency = 4;
    for (let i = 0; i < toEmbed.length; i += concurrency) {
      const slice = toEmbed.slice(i, i + concurrency);
      const vectors = await Promise.all(
        slice.map(async entry => {
          const vector = await embedSingleContent(ai, entry.text);
          setCachedEmbedding(entry.cacheKey, vector);
          return { lead: entry.lead, vector };
        })
      );
      results.push(...vectors);
    }
  } catch (error) {
    const latencyMs = Date.now() - startedAt;
    error.provider = 'gemini';
    emitTelemetry({
      provider: 'gemini',
      endpoint: `/models/${EMBEDDING_MODEL}:embedContent`,
      model: EMBEDDING_MODEL,
      status: Number(error?.status) || (/RESOURCE_EXHAUSTED|429/i.test(String(error?.message || '')) ? 429 : 502),
      latencyMs,
      tokens: 0,
      embeddedCount: toEmbed.length + 1,
      cachedCount,
      ok: false,
      message: String(error?.message || 'Gemini embeddings failed.')
    });
    throw error;
  }

  const latencyMs = Date.now() - startedAt;
  const ranked = results
    .map(({ lead, vector }) => {
      const similarity = cosineSimilarity(queryVector, vector);
      const scorePct = Math.max(0, Math.min(100, Math.round(similarity * 100)));
      return {
        id: lead.id,
        name: lead.name || 'Unnamed Business',
        industry: lead.industry || '',
        city: lead.city || '',
        similarity: Number(similarity.toFixed(4)),
        scorePct
      };
    })
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, Math.max(1, Math.min(100, Number(topK) || 50)));

  emitTelemetry({
    provider: 'gemini',
    endpoint: `/models/${EMBEDDING_MODEL}:embedContent`,
    model: EMBEDDING_MODEL,
    status: 200,
    latencyMs,
    tokens: 0,
    embeddedCount: toEmbed.length + 1,
    cachedCount,
    ok: true,
    message: `${EMBEDDING_MODEL} — embedded ${toEmbed.length + 1} item(s), ${cachedCount} cached, ${ranked.length} match(es)`
  });

  return {
    provider: 'gemini',
    model: EMBEDDING_MODEL,
    ...(fallbackUsed ? { fallbackUsed: true } : {}),
    matches: ranked,
    totalCompared: candidates.length,
    cachedCount,
    embeddedCount: toEmbed.length + 1,
    latencyMs
  };
}
