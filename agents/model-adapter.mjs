import { GoogleGenAI } from '@google/genai';
import { resolveHuggingFaceConfig, createHuggingFaceAdapter } from './huggingface-adapter.mjs';

function parseJsonResponse(value) {
  const text = String(value || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(text); }
  catch {
    const match = text.match(/```json\s*([\s\S]*?)\s*```/) || text.match(/([\{\[][\s\S]*[\}\]])/);
    if (match) {
      return JSON.parse(match[1]);
    }
    throw new Error('AI returned a response that was not valid JSON.');
  }
}

function cleanApiKey(value) {
  return String(value || '').trim().replace(/^["']+|["']+$/g, '').trim();
}

export function resolveGeminiApiKey() {
  const customRaw = String(process.env.CUSTOM_GEMINI_API_KEY ?? '');
  const customClean = cleanApiKey(customRaw);
  if (customClean) {
    const trimmed = customRaw.trim();
    return {
      source: 'CUSTOM_GEMINI_API_KEY',
      value: customClean,
      configured: true,
      hadSurroundingQuotes: trimmed !== customClean
    };
  }
  const defaultRaw = String(process.env.GEMINI_API_KEY ?? '');
  const defaultTrimmed = defaultRaw.trim();
  const defaultClean = cleanApiKey(defaultRaw);
  return {
    source: defaultClean ? 'GEMINI_API_KEY' : 'CUSTOM_GEMINI_API_KEY / GEMINI_API_KEY',
    value: defaultClean,
    configured: Boolean(defaultClean),
    hadSurroundingQuotes: Boolean(defaultTrimmed && defaultTrimmed !== defaultClean)
  };
}

function createGeminiClient(apiKey) {
  return new GoogleGenAI({
    apiKey: cleanApiKey(apiKey),
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
  });
}

function extractFullOutputText(interaction) {
  if (!interaction) return '';
  let combined = '';
  for (const step of interaction.steps || []) {
    if (step?.type === 'model_output' && Array.isArray(step.content)) {
      for (const item of step.content) {
        if (item?.type === 'text' && item.text) {
          combined += item.text;
        }
      }
    }
  }
  return combined.trim() || String(interaction.output_text || '').trim();
}

function safeWebUrl(raw) {
  try {
    const parsed = new URL(String(raw || ''));
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.href : null;
  } catch {
    return null;
  }
}

export function extractGroundedSources(interaction) {
  const seen = new Set();
  const sources = [];
  const searchQueries = [];
  const addSource = (url, title = '') => {
    const safeUrl = safeWebUrl(url);
    if (!safeUrl || seen.has(safeUrl)) return;
    seen.add(safeUrl);
    let fallbackTitle = title;
    if (!fallbackTitle) {
      try { fallbackTitle = new URL(safeUrl).hostname.replace(/^www\./i, ''); } catch { fallbackTitle = safeUrl; }
    }
    sources.push({ url: safeUrl, title: String(fallbackTitle).slice(0, 160) });
  };

  for (const step of interaction?.steps || []) {
    if (step?.type === 'google_search_call') {
      const queries = Array.isArray(step.arguments?.queries)
        ? step.arguments.queries
        : (step.arguments?.query ? [step.arguments.query] : []);
      for (const q of queries) {
        const clean = String(q || '').trim();
        if (clean && !searchQueries.includes(clean)) searchQueries.push(clean);
      }
    }
    if (step?.type === 'google_search_result') {
      const items = Array.isArray(step.result)
        ? step.result
        : (Array.isArray(step.result?.results) ? step.result.results : []);
      for (const entry of items) {
        addSource(entry?.url || entry?.uri || entry?.link, entry?.title || '');
      }
    }
    if (step?.type === 'model_output' && Array.isArray(step.content)) {
      for (const block of step.content) {
        for (const ann of block?.annotations || []) {
          if (ann?.type === 'url_citation' || ann?.url || ann?.uri) {
            addSource(ann.url || ann.uri, ann.title || '');
          }
        }
      }
    }
  }

  return { sources: sources.slice(0, 20), searchQueries: searchQueries.slice(0, 12) };
}

function extractErrorFromBody(rawBody) {
  const text = typeof rawBody === 'string' ? rawBody.trim() : '';
  if (!text) return '';
  try {
    const parsed = JSON.parse(text);
    const entry = Array.isArray(parsed) ? parsed[0] : parsed;
    if (entry?.error?.message) return String(entry.error.message);
    if (entry?.message) return String(entry.message);
    const reason = entry?.error?.details?.[0]?.reason;
    if (reason) return `${entry?.error?.status || 'API_ERROR'}: ${reason}`;
  } catch {
    return text.slice(0, 240);
  }
  return '';
}

export function extractGeminiErrorMessage(error) {
  if (error?.error?.message) return String(error.error.message);
  if (error?.data$?.error?.message) return String(error.data$.error.message);
  const fromBody = extractErrorFromBody(error?.body) || extractErrorFromBody(error?.cause?.body);
  if (fromBody) return fromBody;
  const msg = String(error?.message || 'AI request failed.');
  if (/httpMeta/i.test(msg)) {
    const status = Number(error?.status || error?.statusCode || error?.rawResponse?.status) || 400;
    return `Gemini API returned HTTP ${status}. Check GEMINI_API_KEY in Settings > Secrets and retry.`;
  }
  return msg;
}

export function mapGeminiError(error) {
  const status = Number(error?.status || error?.statusCode || error?.rawResponse?.status) || 502;
  const rawBody = String(error?.body || error?.cause?.body || '');
  const rawMsg = extractGeminiErrorMessage(error);
  const combined = `${rawMsg}\n${rawBody}`;
  const retryAfterValue = error?.headers?.get?.('retry-after') || error?.rawResponse?.headers?.get?.('retry-after') || error?.response?.headers?.get?.('retry-after');
  const retryAfterNumber = Number(retryAfterValue);
  const retryAfterDate = retryAfterValue ? Date.parse(retryAfterValue) : NaN;
  const retryAfterMs = Number.isFinite(retryAfterNumber) && retryAfterNumber > 0
    ? retryAfterNumber * 1000
    : Number.isFinite(retryAfterDate) ? Math.max(0, retryAfterDate - Date.now()) : 0;
  const withRetryAfter = mapped => Object.assign(mapped, ...(retryAfterMs ? [{ retryAfterMs }] : []));
  if (status === 403 || status === 401 || /PERMISSION_DENIED|API_KEY_INVALID|API key not valid|API key expired|UNAUTHENTICATED/i.test(combined)) {
    return withRetryAfter(Object.assign(new Error('Gemini API key is missing or invalid. Check GEMINI_API_KEY in Settings > Secrets.'), { status: 403 }));
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|quota|too_many_requests/i.test(combined)) {
    return withRetryAfter(Object.assign(new Error('Gemini API quota reached. Try again later or check your key in Settings > Secrets.'), { status: 429 }));
  }
  if (status === 503 || /service_unavailable|high demand|UNAVAILABLE/i.test(combined)) {
    return withRetryAfter(Object.assign(new Error('Gemini model is temporarily overloaded. Please retry in a moment.'), { status: 503 }));
  }
  if (error?.name === 'RequestTimeoutError' || error?.name === 'TimeoutError' || /timed out/i.test(rawMsg)) {
    return Object.assign(new Error('AI request timed out. Please retry this step.'), { status: 504 });
  }
  return Object.assign(new Error(rawMsg.slice(0, 240)), { status: status >= 400 && status < 600 ? status : 502 });
}

export function isValidGeminiModelId(model = '') {
  const clean = String(model || '').trim();
  return Boolean(clean && !clean.includes('/') && /^gemini-/i.test(clean));
}

export function createGeminiAdapter({ apiKey = resolveGeminiApiKey().value, model = 'gemini-helium', fetchFn } = {}) {
  const safeModel = isValidGeminiModelId(model) ? String(model).trim() : 'gemini-helium';
  return {
    provider: 'gemini',
    model: safeModel,
    async generateJson({ system, prompt, signal, timeoutMs = 25000, useSearch = false }) {
      const normalizedKey = cleanApiKey(apiKey);
      if (!normalizedKey) throw new Error('Set GEMINI_API_KEY to run business intelligence agents.');
      // Preserve injected fetchFn compatibility for existing unit tests.
      if (typeof fetchFn === 'function') {
        const legacyModel = safeModel === 'gemini-helium' ? 'gemini-2.5-flash' : safeModel;
        const response = await fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(legacyModel)}:generateContent`, {
          method: 'POST',
          headers: { 'x-goog-api-key': normalizedKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.2 }
          }),
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs)
        });
        if (!response.ok) throw new Error(`AI request failed (${response.status}).`);
        const body = await response.json();
        const candidate = body.candidates?.[0];
        if (!candidate || candidate.finishReason === 'SAFETY') throw new Error('AI did not return a usable response.');
        return parseJsonResponse(candidate.content?.parts?.map(part => part.text || '').join('\n'));
      }
      try {
        const ai = createGeminiClient(normalizedKey);
        const reqOpts = { timeout_ms: timeoutMs, ...(signal ? { signal } : {}) };
        let interaction;
        try {
          interaction = await ai.interactions.create({
            model: safeModel,
            input: prompt,
            system_instruction: system,
            ...(useSearch ? { tools: [{ type: 'google_search' }] } : {}),
            response_format: { type: 'text', mime_type: 'application/json' },
            generation_config: { thinking_level: 'minimal' },
            store: false
          }, reqOpts);
        } catch (firstErr) {
          const firstStatus = Number(firstErr?.status || firstErr?.statusCode || firstErr?.rawResponse?.status);
          const firstBody = String(firstErr?.body || firstErr?.cause?.body || '');
          const isAuthError = firstStatus === 401 || firstStatus === 403 || /API_KEY_INVALID|API key not valid|PERMISSION_DENIED/i.test(firstBody);
          if (isAuthError) throw firstErr;
          if (firstStatus === 400) {
            interaction = await ai.interactions.create({
              model: safeModel,
              input: prompt,
              system_instruction: `${system}\n\nReturn strictly valid JSON only (no prose or markdown fences).`,
              ...(useSearch ? { tools: [{ type: 'google_search' }] } : {}),
              store: false
            }, reqOpts);
          } else if (firstStatus === 503 && !useSearch) {
            // Fall back to gemini-2.5-flash when gemini-helium experiences a temporary 503 demand spike.
            const fallback = await ai.models.generateContent({
              model: 'gemini-2.5-flash',
              contents: prompt,
              config: {
                systemInstruction: `${system}\n\nReturn strictly valid JSON only.`,
                responseMimeType: 'application/json',
                temperature: 0.2
              }
            });
            const fallbackText = String(fallback?.text || '').trim();
            if (!fallbackText) throw firstErr;
            return parseJsonResponse(fallbackText);
          } else {
            throw firstErr;
          }
        }
        const outputText = extractFullOutputText(interaction);
        if (!outputText) throw new Error('AI did not return a usable response.');
        return parseJsonResponse(outputText);
      } catch (error) {
        throw mapGeminiError(error);
      }
    }
  };
}

export async function runGroundedSearchBrief({
  apiKey = resolveGeminiApiKey().value,
  model = 'gemini-helium',
  business = {},
  query = '',
  timeoutMs = 30000
} = {}) {
  const normalizedKey = cleanApiKey(apiKey);
  if (!normalizedKey) {
    throw Object.assign(new Error('Set GEMINI_API_KEY in Settings > Secrets to run live Google Search research.'), { status: 503 });
  }
  const cleanName = String(business?.name || '').trim().slice(0, 180);
  const cleanWebsite = String(business?.website || '').trim().slice(0, 500);
  const cleanCity = String(business?.city || '').trim().slice(0, 100);
  const cleanIndustry = String(business?.industry || '').trim().slice(0, 120);
  const cleanQuery = String(query || '').trim().slice(0, 600);
  if (!cleanName && !cleanWebsite && !cleanQuery) {
    throw Object.assign(new Error('Enter a business name, website, or research question.'), { status: 400 });
  }

  const promptParts = [];
  if (cleanName) promptParts.push(`Business: ${cleanName}`);
  if (cleanWebsite) promptParts.push(`Website: ${cleanWebsite}`);
  if (cleanIndustry) promptParts.push(`Industry: ${cleanIndustry}`);
  if (cleanCity) promptParts.push(`Location: ${cleanCity}`);
  promptParts.push(
    cleanQuery
      ? `Research Question: ${cleanQuery}`
      : 'Research current public facts, online reputation, recent news, key competitors, and practical growth or digital marketing opportunities for this business.'
  );

  try {
    const ai = createGeminiClient(apiKey);
    const interaction = await ai.interactions.create({
      model,
      system_instruction: 'You are a sharp B2B business intelligence analyst inside Agent Studio. Use Google Search to gather current, accurate, verifiable public information. Present a clear, concise brief with short labeled sections: Overview, Recent Signals & Reputation, Key Competitors, and Actionable Outreach Angles. Cite factual claims inline and never invent facts not supported by search results.',
      input: promptParts.join('\n'),
      tools: [{ type: 'google_search' }],
      store: false
    }, { timeout_ms: timeoutMs });

    const summary = extractFullOutputText(interaction);
    if (!summary) {
      throw Object.assign(new Error('No findings were returned for this query.'), { status: 502 });
    }
    const { sources, searchQueries } = extractGroundedSources(interaction);
    return {
      model,
      summary: summary.slice(0, 12000),
      sources,
      searchQueries,
      generatedAt: new Date().toISOString()
    };
  } catch (error) {
    throw mapGeminiError(error);
  }
}

export async function validateGeminiConnection({
  apiKey = undefined,
  timeoutMs = 15000
} = {}) {
  const resolved = apiKey === undefined ? resolveGeminiApiKey() : null;
  const raw = apiKey === undefined ? resolved.value : String(apiKey ?? '');
  const trimmed = raw.trim();
  const normalizedKey = cleanApiKey(raw);
  const hadSurroundingQuotes = apiKey === undefined
    ? resolved.hadSurroundingQuotes
    : Boolean(trimmed && trimmed !== normalizedKey);
  const source = apiKey === undefined ? resolved.source : 'Custom key';
  const checkedAt = new Date().toISOString();

  if (!normalizedKey) {
    return {
      configured: false,
      source,
      hadSurroundingQuotes,
      overallOk: false,
      checkedAt,
      checks: []
    };
  }

  const ai = createGeminiClient(normalizedKey);
  const checks = [];

  // 1. Primary Agent Studio model: gemini-helium (Interactions API)
  const t0 = Date.now();
  try {
    await ai.interactions.create({
      model: 'gemini-helium',
      input: 'Reply with {"ok":true}',
      system_instruction: 'Return valid JSON only.',
      generation_config: { thinking_level: 'minimal' },
      store: false
    }, { timeout_ms: timeoutMs });
    checks.push({
      id: 'interactions_helium',
      label: 'Primary Agent Studio model',
      model: 'gemini-helium (Interactions API)',
      ok: true,
      status: 200,
      latencyMs: Math.max(1, Date.now() - t0),
      message: 'Connected and responded successfully.'
    });
  } catch (error) {
    const mapped = mapGeminiError(error);
    checks.push({
      id: 'interactions_helium',
      label: 'Primary Agent Studio model',
      model: 'gemini-helium (Interactions API)',
      ok: false,
      status: mapped.status || 502,
      latencyMs: Math.max(1, Date.now() - t0),
      message: mapped.message
    });
  }

  // 2. Fallback model: gemini-2.5-flash (generateContent API)
  const t1 = Date.now();
  try {
    await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: 'Reply with {"ok":true}',
      config: { responseMimeType: 'application/json', temperature: 0 }
    });
    checks.push({
      id: 'generate_content_flash',
      label: 'Automatic 503 fallback model',
      model: 'gemini-2.5-flash (generateContent)',
      ok: true,
      status: 200,
      latencyMs: Math.max(1, Date.now() - t1),
      message: 'Connected and responded successfully.'
    });
  } catch (error) {
    const mapped = mapGeminiError(error);
    checks.push({
      id: 'generate_content_flash',
      label: 'Automatic 503 fallback model',
      model: 'gemini-2.5-flash (generateContent)',
      ok: false,
      status: mapped.status || 502,
      latencyMs: Math.max(1, Date.now() - t1),
      message: mapped.message
    });
  }

  return {
    configured: true,
    source,
    hadSurroundingQuotes,
    overallOk: checks.some(item => item.ok),
    checkedAt,
    checks
  };
}

export function createModelAdapter({
  provider = 'auto',
  role = 'chat',
  onTelemetry = null,
  fallbackToGemini,
  ...options
} = {}) {
  const mode = String(provider || 'auto').trim().toLowerCase();
  if (mode === 'gemini') return createGeminiAdapter(options);

  const hfCfg = resolveHuggingFaceConfig();
  const targetModel = options.model || (role === 'fast' ? hfCfg.fastModel : hfCfg.chatModel);
  const geminiFallback = options.fallbackAdapter !== undefined
    ? options.fallbackAdapter
    : (resolveGeminiApiKey().configured ? createGeminiAdapter({ apiKey: options.apiKey, fetchFn: options.fetchFn }) : null);
  const shouldFallback = fallbackToGemini !== undefined ? Boolean(fallbackToGemini) : hfCfg.fallbackToGemini;

  if (mode === 'huggingface') {
    return createHuggingFaceAdapter({
      model: targetModel,
      role,
      token: options.token || hfCfg.token,
      fallbackAdapter: geminiFallback,
      fallbackToGemini: shouldFallback,
      onTelemetry,
      fetchFn: options.fetchFn
    });
  }

  if (mode === 'auto') {
    if (hfCfg.tokenConfigured && targetModel) {
      return createHuggingFaceAdapter({
        model: targetModel,
        role,
        token: options.token || hfCfg.token,
        fallbackAdapter: geminiFallback,
        fallbackToGemini: shouldFallback,
        onTelemetry,
        fetchFn: options.fetchFn
      });
    }
    return createGeminiAdapter(options);
  }

  throw new Error(`Unsupported AI provider "${provider}".`);
}
