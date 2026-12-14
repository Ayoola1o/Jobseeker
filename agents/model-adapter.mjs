function parseJsonResponse(value) {
  const text = String(value || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(text); }
  catch { throw new Error('AI returned a response that was not valid JSON.'); }
}

export function createGeminiAdapter({ apiKey = process.env.GEMINI_API_KEY, model = 'gemini-2.5-flash', fetchFn = fetch } = {}) {
  return {
    provider: 'gemini',
    model,
    async generateJson({ system, prompt, signal, timeoutMs = 15000, temperature = 0.2 }) {
      if (!apiKey?.trim()) throw new Error('Set GEMINI_API_KEY to run business intelligence agents.');
      const response = await fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'x-goog-api-key': apiKey.trim(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json', temperature }
        }),
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs)
      });
      if (!response.ok) throw new Error(`AI request failed (${response.status}).`);
      const body = await response.json();
      const candidate = body.candidates?.[0];
      if (!candidate || candidate.finishReason === 'SAFETY') throw new Error('AI did not return a usable response.');
      return parseJsonResponse(candidate.content?.parts?.map(part => part.text || '').join('\n'));
    }
  };
}

export function createModelAdapter({ provider = 'gemini', ...options } = {}) {
  if (provider === 'gemini') return createGeminiAdapter(options);
  throw new Error(`Unsupported AI provider "${provider}".`);
}
