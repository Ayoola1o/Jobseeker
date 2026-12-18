import { GoogleGenAI } from '@google/genai';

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

function createGeminiClient(apiKey) {
  return new GoogleGenAI({
    apiKey: apiKey.trim(),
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

function extractGeminiErrorMessage(error) {
  if (error?.error?.message) return String(error.error.message);
  if (error?.data$?.error?.message) return String(error.data$.error.message);
  const rawBody = typeof error?.body === 'string' ? error.body.trim() : '';
  if (rawBody) {
    try {
      const parsed = JSON.parse(rawBody);
      if (parsed?.error?.message) return String(parsed.error.message);
      if (parsed?.message) return String(parsed.message);
    } catch {
      return rawBody.slice(0, 240);
    }
  }
  const msg = String(error?.message || 'AI request failed.');
  if (/httpMeta/i.test(msg)) return 'Gemini API rejected the request. Check input size and retry.';
  return msg;
}

function mapGeminiError(error) {
  const status = Number(error?.status || error?.statusCode || error?.rawResponse?.status) || 502;
  const rawMsg = extractGeminiErrorMessage(error);
  if (status === 403 || /PERMISSION_DENIED|API_KEY_INVALID/i.test(rawMsg)) {
    return Object.assign(new Error('Gemini API key is missing or invalid. Check GEMINI_API_KEY in Settings > Secrets.'), { status: 403 });
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|quota|too_many_requests/i.test(rawMsg)) {
    return Object.assign(new Error('Gemini API quota reached. Try again later or check your key in Settings > Secrets.'), { status: 429 });
  }
  if (error?.name === 'RequestTimeoutError' || error?.name === 'TimeoutError' || /timed out/i.test(rawMsg)) {
    return Object.assign(new Error('AI request timed out. Please retry this step.'), { status: 504 });
  }
  return Object.assign(new Error(rawMsg.slice(0, 240)), { status: status >= 400 && status < 600 ? status : 502 });
}

export function createGeminiAdapter({ apiKey = process.env.GEMINI_API_KEY, model = 'gemini-helium', fetchFn } = {}) {
  return {
    provider: 'gemini',
    model,
    async generateJson({ system, prompt, signal, timeoutMs = 25000, useSearch = false }) {
      if (!apiKey?.trim()) throw new Error('Set GEMINI_API_KEY to run business intelligence agents.');
      // Preserve injected fetchFn compatibility for existing unit tests.
      if (typeof fetchFn === 'function') {
        const legacyModel = model === 'gemini-helium' ? 'gemini-2.5-flash' : model;
        const response = await fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(legacyModel)}:generateContent`, {
          method: 'POST',
          headers: { 'x-goog-api-key': apiKey.trim(), 'Content-Type': 'application/json' },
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
        const ai = createGeminiClient(apiKey);
        const reqOpts = { timeout_ms: timeoutMs, ...(signal ? { signal } : {}) };
        let interaction;
        try {
          interaction = await ai.interactions.create({
            model,
            input: prompt,
            system_instruction: system,
            ...(useSearch ? { tools: [{ type: 'google_search' }] } : {}),
            response_format: { type: 'text', mime_type: 'application/json' },
            generation_config: { thinking_level: 'minimal' },
            store: false
          }, reqOpts);
        } catch (firstErr) {
          const firstStatus = Number(firstErr?.status || firstErr?.statusCode || firstErr?.rawResponse?.status);
          if (firstStatus === 400) {
            interaction = await ai.interactions.create({
              model,
              input: prompt,
              system_instruction: `${system}\n\nReturn strictly valid JSON only (no prose or markdown fences).`,
              ...(useSearch ? { tools: [{ type: 'google_search' }] } : {}),
              store: false
            }, reqOpts);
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
  apiKey = process.env.GEMINI_API_KEY,
  model = 'gemini-helium',
  business = {},
  query = '',
  timeoutMs = 30000
} = {}) {
  if (!apiKey?.trim()) {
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

export function createModelAdapter({ provider = 'gemini', ...options } = {}) {
  if (provider === 'gemini') return createGeminiAdapter(options);
  throw new Error(`Unsupported AI provider "${provider}".`);
}
