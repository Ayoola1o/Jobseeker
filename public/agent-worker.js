/* Dedicated background polling Web Worker for Agent Studio.
 * Runs off the main UI thread so browser tab throttling does not halt
 * active investigation polling, metrics refreshes, or queued continuations.
 */

const state = {
  running: false,
  inFlight: false,
  timer: null,
  failures: 0,
  intervalMs: 4000,
  hasActiveRuns: false,
  isStudioVisible: false,
  tabHidden: false,
  autoAdvance: true,
  lastTickAt: 0,
  lastAdvanceAt: 0
};

function computeNextDelay(retryAfterMs = 0) {
  const baseDelay = state.hasActiveRuns
    ? (state.isStudioVisible && !state.tabHidden ? 3500 : 6000)
    : (state.isStudioVisible && !state.tabHidden ? 25000 : 45000);
  if (state.failures > 0) {
    const backoff = Math.min(Math.max(5000, baseDelay) * Math.pow(2, state.failures - 1), 60000);
    return Math.max(backoff, retryAfterMs || 0);
  }
  return Math.max(baseDelay, retryAfterMs || 0);
}

function emitStatus(extra = {}) {
  self.postMessage({
    type: 'status',
    running: state.running,
    inFlight: state.inFlight,
    intervalMs: state.intervalMs,
    failures: state.failures,
    hasActiveRuns: state.hasActiveRuns,
    lastTickAt: state.lastTickAt,
    ...extra
  });
}

function parseRetryAfterMs(headerValue) {
  if (!headerValue) return 0;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds * 1000, 120000);
  const dateMs = Date.parse(headerValue);
  if (Number.isFinite(dateMs) && dateMs > Date.now()) return Math.min(dateMs - Date.now(), 120000);
  return 0;
}

function clearTimer() {
  if (state.timer !== null) {
    clearTimeout(state.timer);
    state.timer = null;
  }
}

function scheduleNext(retryAfterMs = 0) {
  clearTimer();
  if (!state.running) return;
  state.intervalMs = computeNextDelay(retryAfterMs);
  emitStatus();
  state.timer = setTimeout(() => {
    void executeTick();
  }, state.intervalMs);
}

async function fetchJsonWithMeta(url, options = {}) {
  const response = await fetch(url, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...options
  });
  const retryAfterMs = parseRetryAfterMs(response.headers.get('Retry-After'));
  const text = await response.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {};
  }
  if (!response.ok) {
    const err = new Error(data?.error || `HTTP ${response.status}`);
    err.status = response.status;
    err.retryAfterMs = retryAfterMs;
    throw err;
  }
  return data;
}

async function executeTick() {
  if (!state.running || state.inFlight) return;
  state.inFlight = true;
  let retryAfterMs = 0;
  emitStatus({ ticking: true });

  try {
    const runsPayload = await fetchJsonWithMeta('/api/agents/runs');
    const runs = Array.isArray(runsPayload?.runs) ? runsPayload.runs : [];
    const activeRuns = runs.filter(r => r && (r.status === 'queued' || r.status === 'running'));
    state.hasActiveRuns = activeRuns.length > 0;
    state.failures = 0;
    state.lastTickAt = Date.now();

    let metricsPayload = null;
    if (state.isStudioVisible) {
      try {
        metricsPayload = await fetchJsonWithMeta('/api/agents/metrics');
      } catch (metricsErr) {
        if (metricsErr?.status === 429 || (metricsErr?.status >= 500)) {
          retryAfterMs = Math.max(retryAfterMs, metricsErr.retryAfterMs || 0);
        }
      }
    }

    // Politely nudge the next active run forward off-thread when no server cron tick just handled it.
    let advanceResult = null;
    const now = Date.now();
    const canAdvance = state.autoAdvance && activeRuns.length > 0 && (now - state.lastAdvanceAt) >= 10000;
    if (canAdvance) {
      const targetRun = activeRuns.find(r => r.status === 'running') || activeRuns[0];
      if (targetRun?.id) {
        state.lastAdvanceAt = now;
        try {
          advanceResult = await fetchJsonWithMeta(`/api/agents/runs/${encodeURIComponent(targetRun.id)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'continue', runNow: true })
          });
        } catch (advErr) {
          if (advErr?.status === 429 || advErr?.status >= 500) {
            state.failures = Math.min(state.failures + 1, 6);
            retryAfterMs = Math.max(retryAfterMs, advErr.retryAfterMs || 0);
          }
        }
      }
    }

    self.postMessage({
      type: 'tick',
      runsPayload,
      metricsPayload,
      advanceResult,
      hasActiveRuns: state.hasActiveRuns,
      at: state.lastTickAt
    });
  } catch (error) {
    const status = Number(error?.status) || 0;
    if (status === 401 || status === 403) {
      state.running = false;
      clearTimer();
      self.postMessage({ type: 'auth_error', status, message: error?.message || 'Session expired.' });
      state.inFlight = false;
      emitStatus({ ticking: false });
      return;
    }
    const retryable = status === 429 || status >= 500 || error?.name === 'TypeError';
    state.failures = retryable ? Math.min(state.failures + 1, 6) : Math.max(state.failures, 3);
    retryAfterMs = error?.retryAfterMs || 0;
    self.postMessage({
      type: 'error',
      status,
      retryable,
      retryAfterMs,
      message: error?.message || 'Background polling error.'
    });
  } finally {
    state.inFlight = false;
    emitStatus({ ticking: false });
    if (state.running) scheduleNext(retryAfterMs);
  }
}

self.addEventListener('message', event => {
  const msg = event?.data || {};
  if (msg.type === 'start') {
    state.running = true;
    if (typeof msg.hasActiveRuns === 'boolean') state.hasActiveRuns = msg.hasActiveRuns;
    if (typeof msg.isStudioVisible === 'boolean') state.isStudioVisible = msg.isStudioVisible;
    if (typeof msg.tabHidden === 'boolean') state.tabHidden = msg.tabHidden;
    if (typeof msg.autoAdvance === 'boolean') state.autoAdvance = msg.autoAdvance;
    if (msg.immediate) void executeTick();
    else scheduleNext();
    return;
  }
  if (msg.type === 'configure') {
    const wasActive = state.hasActiveRuns;
    const wasVisible = state.isStudioVisible;
    if (typeof msg.hasActiveRuns === 'boolean') state.hasActiveRuns = msg.hasActiveRuns;
    if (typeof msg.isStudioVisible === 'boolean') state.isStudioVisible = msg.isStudioVisible;
    if (typeof msg.tabHidden === 'boolean') state.tabHidden = msg.tabHidden;
    if (typeof msg.autoAdvance === 'boolean') state.autoAdvance = msg.autoAdvance;
    if (state.running && (msg.immediate || (!wasActive && state.hasActiveRuns) || (!wasVisible && state.isStudioVisible))) {
      scheduleNext(0);
    }
    return;
  }
  if (msg.type === 'tick_now') {
    if (state.running) void executeTick();
    return;
  }
  if (msg.type === 'stop') {
    state.running = false;
    state.inFlight = false;
    clearTimer();
    emitStatus();
  }
});
