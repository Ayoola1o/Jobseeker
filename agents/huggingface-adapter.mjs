export const HF_ROUTER_BASE = 'https://router.huggingface.co/v1';

function cleanStr(val) {
  return String(val ?? '').trim();
}

function parseJsonLoose(raw) {
  const text = String(raw || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(text);
  } catch {
    const match = text.match(/```json\s*([\s\S]*?)\s*```/) || text.match(/([\{\[][\s\S]*[\}\]])/);
    if (match) return JSON.parse(match[1]);
    throw new Error('Hugging Face returned a response that was not valid JSON.');
  }
}

export function resolveHuggingFaceConfig(env = process.env, routing = {}) {
  const token = cleanStr(env.HF_TOKEN);
  const embeddingModel = cleanStr(routing.hfEmbeddingModel) || cleanStr(env.HF_EMBEDDING_MODEL);
  const chatModel = cleanStr(routing.hfChatModel) || cleanStr(env.HF_CHAT_MODEL);
  const explicitFastModel = cleanStr(routing.hfFastModel) || cleanStr(env.HF_FAST_MODEL);
  const fastModel = explicitFastModel || chatModel;
  const fallbackRaw = cleanStr(env.HF_FALLBACK_TO_GEMINI).toLowerCase();
  const fallbackToGemini = routing.fallbackToGemini ?? !['false', '0', 'no'].includes(fallbackRaw);

  const models = [
    {
      role: 'embeddings',
      label: 'Smart Match Embeddings',
      envVar: 'HF_EMBEDDING_MODEL',
      endpoint: '/v1/embeddings',
      model: embeddingModel,
      configured: Boolean(token && embeddingModel)
    },
    {
      role: 'chat',
      label: 'Agent Studio & Research Drafting',
      envVar: 'HF_CHAT_MODEL',
      endpoint: '/v1/chat/completions',
      model: chatModel,
      configured: Boolean(token && chatModel)
    },
    {
      role: 'fast',
      label: 'Inbox Copilot & Intent Triage',
      envVar: explicitFastModel ? 'HF_FAST_MODEL' : 'HF_FAST_MODEL (uses HF_CHAT_MODEL)',
      endpoint: '/v1/chat/completions',
      model: fastModel,
      configured: Boolean(token && fastModel),
      inheritedFromChat: Boolean(!explicitFastModel && chatModel)
    }
  ];

  return {
    token,
    tokenConfigured: Boolean(token),
    embeddingModel,
    chatModel,
    fastModel,
    explicitFastModel,
    fallbackToGemini,
    models,
    anyModelConfigured: Boolean(embeddingModel || chatModel || explicitFastModel),
    anyConfigured: Boolean(token && (embeddingModel || chatModel || explicitFastModel))
  };
}

export function isHuggingFaceEmbeddingFallbackStatus(status) {
  return [0, 402, 408, 429].includes(status) || (status >= 500 && status < 600);
}

export async function callHuggingFaceChat({
  model = '',
  system = '',
  prompt = '',
  temperature = 0.2,
  maxTokens = 2000,
  timeoutMs = 20000,
  signal,
  token = cleanStr(process.env.HF_TOKEN),
  responseFormatJson = true,
  fetchFn = fetch
} = {}) {
  const cleanToken = cleanStr(token);
  const cleanModel = cleanStr(model);
  if (!cleanToken || !cleanModel) {
    const err = new Error('HF_TOKEN and a Hugging Face chat model ID are required.');
    err.provider = 'huggingface';
    err.status = 503;
    err.httpStatus = 503;
    throw err;
  }

  const messages = [];
  if (system) messages.push({ role: 'system', content: String(system) });
  messages.push({ role: 'user', content: String(prompt || '') });

  const buildBody = includeJsonFormat => JSON.stringify({
    model: cleanModel,
    messages,
    temperature,
    max_tokens: maxTokens,
    ...(includeJsonFormat ? { response_format: { type: 'json_object' } } : {})
  });

  const makeSignal = () => {
    const timeoutSig = AbortSignal.timeout(Math.max(2000, Math.min(60_000, Number(timeoutMs) || 20000)));
    return signal ? AbortSignal.any([signal, timeoutSig]) : timeoutSig;
  };

  const startedAt = Date.now();
  let response;
  try {
    response = await fetchFn(`${HF_ROUTER_BASE}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        'Content-Type': 'application/json'
      },
      body: buildBody(responseFormatJson),
      signal: makeSignal()
    });
    // Some routed open-source providers reject response_format: json_object with HTTP 400
    if (responseFormatJson && response.status === 400) {
      response = await fetchFn(`${HF_ROUTER_BASE}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cleanToken}`,
          'Content-Type': 'application/json'
        },
        body: buildBody(false),
        signal: makeSignal()
      });
    }
  } catch (error) {
    const latencyMs = Date.now() - startedAt;
    const isTimeout = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    const err = new Error(isTimeout ? 'Hugging Face chat request timed out.' : 'Hugging Face router is unreachable.');
    err.provider = 'huggingface';
    err.httpStatus = isTimeout ? 408 : 0;
    err.status = isTimeout ? 504 : 502;
    err.latencyMs = latencyMs;
    throw err;
  }

  const latencyMs = Date.now() - startedAt;
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const apiMsg = String(payload?.error?.message || payload?.error || '').replace(/[\r\n]+/g, ' ').slice(0, 180);
    const err = new Error(`Hugging Face chat failed (HTTP ${response.status})${apiMsg ? `: ${apiMsg}` : '.'}`);
    err.provider = 'huggingface';
    err.httpStatus = response.status;
    err.status = response.status === 429 ? 429 : (response.status >= 500 ? 502 : response.status);
    err.latencyMs = latencyMs;
    throw err;
  }

  const rawContent = payload?.choices?.[0]?.message?.content;
  const text = Array.isArray(rawContent)
    ? rawContent.map(part => (typeof part === 'string' ? part : part?.text || '')).join('\n').trim()
    : String(rawContent || '').trim();
  if (!text) {
    const err = new Error('Hugging Face returned an empty chat response.');
    err.provider = 'huggingface';
    err.httpStatus = 502;
    err.status = 502;
    err.latencyMs = latencyMs;
    throw err;
  }

  const inputTokens = Number(payload?.usage?.prompt_tokens || 0) || 0;
  const outputTokens = Number(payload?.usage?.completion_tokens || 0) || 0;
  const usageTokens = Number(payload?.usage?.total_tokens || (inputTokens + outputTokens)) || 0;

  return {
    text,
    model: String(payload?.model || cleanModel),
    status: response.status,
    latencyMs,
    inputTokens,
    outputTokens,
    usageTokens
  };
}

export function createHuggingFaceAdapter({
  model = '',
  role = 'chat',
  token = cleanStr(process.env.HF_TOKEN),
  fallbackAdapter = null,
  fallbackToGemini = resolveHuggingFaceConfig().fallbackToGemini,
  onTelemetry = null,
  fetchFn = fetch
} = {}) {
  const cleanModel = cleanStr(model);
  const emit = info => {
    if (typeof onTelemetry === 'function') {
      try { onTelemetry(info); } catch {}
    }
  };

  return {
    provider: 'huggingface',
    model: cleanModel,
    role,
    async generateJson({ system, prompt, signal, timeoutMs = 25000, useSearch = false }) {
      // Built-in Google Search grounding stays on Gemini when requested
      if (useSearch && fallbackAdapter) {
        return fallbackAdapter.generateJson({ system, prompt, signal, timeoutMs, useSearch: true });
      }
      const budgetMs = Math.max(1, Math.floor(Number(timeoutMs) || 25000));
      const deadline = Date.now() + budgetMs;
      const deadlineSignal = AbortSignal.timeout(budgetMs);
      const requestSignal = signal ? AbortSignal.any([signal, deadlineSignal]) : deadlineSignal;
      const canFallback = Boolean(fallbackToGemini && fallbackAdapter);
      const primaryTimeout = canFallback && budgetMs >= 4000
        ? Math.max(2000, Math.floor(budgetMs * 0.65)) : budgetMs;
      const sysPrompt = `${system}\n\nReturn strictly valid JSON only (no markdown fences, no commentary).`;
      try {
        const res = await callHuggingFaceChat({
          model: cleanModel,
          system: sysPrompt,
          prompt,
          timeoutMs: primaryTimeout,
          signal: requestSignal,
          token,
          responseFormatJson: true,
          fetchFn
        });
        let parsed;
        try {
          parsed = parseJsonLoose(res.text);
        } catch (parseErr) {
          emit({
            provider: 'huggingface',
            role,
            endpoint: '/v1/chat/completions',
            model: cleanModel,
            status: 502,
            latencyMs: res.latencyMs,
            tokens: res.usageTokens,
            inputTokens: res.inputTokens,
            outputTokens: res.outputTokens,
            ok: false,
            message: `${cleanModel} (${role}): returned invalid JSON`
          });
          parseErr.provider = 'huggingface';
          parseErr._telemetryEmitted = true;
          throw parseErr;
        }
        emit({
          provider: 'huggingface',
          role,
          endpoint: '/v1/chat/completions',
          model: cleanModel,
          status: res.status,
          latencyMs: res.latencyMs,
          tokens: res.usageTokens,
          inputTokens: res.inputTokens,
          outputTokens: res.outputTokens,
          ok: true,
          message: `${cleanModel} (${role}) — JSON ok`
        });
        return parsed;
      } catch (err) {
        const remainingMs = deadline - Date.now();
        const willFallback = canFallback && !requestSignal.aborted && remainingMs >= 1000;
        const httpStatus = Number(err?.httpStatus ?? 502);
        if (!err?._telemetryEmitted) {
          const fallbackNote = (httpStatus === 402 && willFallback)
            ? 'HF credits required (HTTP 402) — falling back to Gemini'
            : String(err?.message || 'Hugging Face request failed.');
          emit({
            provider: 'huggingface',
            role,
            endpoint: '/v1/chat/completions',
            model: cleanModel,
            status: httpStatus,
            latencyMs: err?.latencyMs || 0,
            tokens: 0,
            ok: false,
            fallbackUsed: willFallback,
            message: `${cleanModel} (${role}): ${fallbackNote}`
          });
        }
        if (willFallback) {
          return fallbackAdapter.generateJson({ system, prompt, signal: requestSignal, timeoutMs: remainingMs, useSearch });
        }
        throw err;
      }
    }
  };
}

export async function probeHuggingFaceModels({
  token = cleanStr(process.env.HF_TOKEN),
  embeddingModel = cleanStr(process.env.HF_EMBEDDING_MODEL),
  chatModel = cleanStr(process.env.HF_CHAT_MODEL),
  fastModel = cleanStr(process.env.HF_FAST_MODEL),
  fallbackToGemini = resolveHuggingFaceConfig().fallbackToGemini,
  geminiConfigured = Boolean(cleanStr(process.env.CUSTOM_GEMINI_API_KEY) || cleanStr(process.env.GEMINI_API_KEY)),
  fetchFn = fetch,
  timeoutMs = 5000
} = {}) {
  const checkedAt = new Date().toISOString();
  const cleanToken = cleanStr(token);
  const effectiveFast = fastModel || chatModel;
  const targets = [];
  if (embeddingModel) targets.push({ role: 'embeddings', model: embeddingModel, endpoint: '/v1/embeddings' });
  if (chatModel) targets.push({ role: 'chat', model: chatModel, endpoint: '/v1/chat/completions' });
  if (effectiveFast && effectiveFast !== chatModel) {
    targets.push({ role: 'fast', model: effectiveFast, endpoint: '/v1/chat/completions' });
  }

  if (!cleanToken || !targets.length) {
    const missing = !cleanToken && !targets.length
      ? 'HF_TOKEN & HF model IDs not configured'
      : !cleanToken
        ? 'HF_TOKEN not configured'
        : 'No Hugging Face model IDs configured (HF_EMBEDDING_MODEL / HF_CHAT_MODEL / HF_FAST_MODEL)';
    return {
      configured: false,
      tokenConfigured: Boolean(cleanToken),
      ok: true,
      fallbackActive: Boolean(fallbackToGemini && geminiConfigured),
      status: 'offline',
      latencyMs: null,
      detail: missing,
      checkedAt,
      results: []
    };
  }

  const canFallback = Boolean(fallbackToGemini && geminiConfigured);
  const formatHfProbeHint = (modelId, role, httpStatus, rawMsg) => {
    const cleanModel = String(modelId || '').trim();
    if (httpStatus === 402) {
      return canFallback
        ? 'Add billing/credits at huggingface.co/settings/billing to enable Inference Providers (automatically falling back to Gemini).'
        : 'Add billing/credits at huggingface.co/settings/billing to enable Inference Providers.';
    }
    if (httpStatus === 401 || httpStatus === 403) {
      return 'Check HF_TOKEN Inference Providers permission and accept the model license if gated.';
    }
    if (httpStatus === 400 && (/^gemini-/i.test(cleanModel) || !cleanModel.includes('/') || /does not exist|not supported/i.test(rawMsg))) {
      const example = role === 'embeddings' ? 'BAAI/bge-m3' : (role === 'fast' ? 'Qwen/Qwen2.5-7B-Instruct' : 'Qwen/Qwen2.5-72B-Instruct');
      return `Use a valid Hugging Face router model ID (e.g. ${example}).`;
    }
    return '';
  };

  const results = await Promise.all(targets.map(async target => {
    const t0 = Date.now();
    if (target.endpoint === '/v1/embeddings') {
      try {
        const res = await fetchFn(`${HF_ROUTER_BASE}/embeddings`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cleanToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ model: target.model, input: ['healthcheck'] }),
          signal: AbortSignal.timeout(timeoutMs)
        });
        const latencyMs = Date.now() - t0;
        const payload = await res.json().catch(() => ({}));
        const hasVec = Array.isArray(payload?.data?.[0]?.embedding) && payload.data[0].embedding.length > 0;
        const tokens = Number(payload?.usage?.total_tokens || payload?.usage?.prompt_tokens || 0) || 0;
        if (res.ok && hasVec) {
          return { ...target, status: 'operational', httpStatus: res.status, latencyMs, tokens, fallbackActive: false, detail: `${target.model} ready (${latencyMs}ms)` };
        }
        if (res.ok) {
          return { ...target, status: 'degraded', httpStatus: res.status, latencyMs, tokens, fallbackActive: false, detail: `${target.model} returned unexpected payload` };
        }
        const errMsg = String(payload?.error?.message || payload?.error || '').replace(/[\r\n]+/g, ' ').slice(0, 120);
        const hint = formatHfProbeHint(target.model, target.role, res.status, errMsg);
        const fallbackActive = canFallback && isHuggingFaceEmbeddingFallbackStatus(res.status);
        return {
          ...target,
          status: (res.status === 429 || fallbackActive) ? 'degraded' : 'outage',
          httpStatus: res.status,
          latencyMs,
          tokens: 0,
          fallbackActive,
          hint,
          detail: res.status === 402 && fallbackActive
            ? `HTTP 402 (credits paused) — falling back to Gemini embeddings — ${hint}`
            : `HTTP ${res.status}${errMsg ? `: ${errMsg}` : ''}${hint ? ` — ${hint}` : ''}`
        };
      } catch (err) {
        const latencyMs = Date.now() - t0;
        const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
        return { ...target, status: canFallback ? 'degraded' : 'outage', httpStatus: timedOut ? 408 : 0, latencyMs, tokens: 0, fallbackActive: canFallback, detail: timedOut ? 'Probe timed out' : String(err?.message || 'Router unreachable').slice(0, 120) };
      }
    }

    try {
      const res = await callHuggingFaceChat({
        model: target.model,
        system: 'Reply with {"ok":true} only.',
        prompt: 'healthcheck',
        temperature: 0,
        maxTokens: 20,
        timeoutMs,
        token: cleanToken,
        responseFormatJson: false,
        fetchFn
      });
      return {
        ...target,
        status: 'operational',
        httpStatus: res.status,
        latencyMs: res.latencyMs,
        tokens: res.usageTokens,
        fallbackActive: false,
        detail: `${target.model} ready (${res.latencyMs}ms)`
      };
    } catch (err) {
      const httpStatus = Number(err?.httpStatus ?? 0);
      const rawMsg = String(err?.message || 'Chat probe failed').slice(0, 140);
      const hint = formatHfProbeHint(target.model, target.role, httpStatus, rawMsg);
      const fallbackOn402 = httpStatus === 402 && canFallback;
      return {
        ...target,
        status: (httpStatus === 429 || fallbackOn402) ? 'degraded' : 'outage',
        httpStatus,
        latencyMs: err?.latencyMs ?? (Date.now() - t0),
        tokens: 0,
        fallbackActive: fallbackOn402,
        hint,
        detail: fallbackOn402
          ? `HTTP 402 (credits paused) — falling back to Gemini — ${hint}`
          : `${rawMsg}${hint ? ` — ${hint}` : ''}`
      };
    }
  }));

  const anyOutage = results.some(r => r.status === 'outage');
  const anyDegraded = results.some(r => r.status === 'degraded');
  const fallbackCount = results.filter(r => r.fallbackActive).length;
  const overall = anyOutage ? 'outage' : anyDegraded ? 'degraded' : 'operational';
  const latencies = results.map(r => r.latencyMs).filter(n => typeof n === 'number' && n > 0);
  const avgLatencyMs = latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null;
  const okCount = results.filter(r => r.status === 'operational').length;

  return {
    configured: true,
    tokenConfigured: true,
    ok: !anyOutage,
    fallbackActive: fallbackCount > 0,
    status: overall,
    latencyMs: avgLatencyMs,
    detail: `${okCount}/${results.length} Hugging Face model(s) operational${fallbackCount ? ` · ${fallbackCount} on Gemini fallback` : ''}${avgLatencyMs ? ` (${avgLatencyMs}ms avg)` : ''}`,
    checkedAt,
    results
  };
}
