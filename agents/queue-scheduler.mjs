export function resolveQstashBaseUrl(value = '') {
  let url;
  try { url = new URL(String(value).trim() || 'https://qstash.upstash.io'); }
  catch { throw new Error('QSTASH_URL must be an official HTTPS Upstash origin.'); }
  if (url.protocol !== 'https:' || !/^qstash(?:-[a-z0-9-]+)?\.upstash\.io$/.test(url.hostname) ||
      url.port || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('QSTASH_URL must be an official HTTPS Upstash origin.');
  }
  return url.origin;
}

export function resolveAgentWorkerDestination(value = '') {
  const origin = String(value).trim();
  if (!origin) throw new Error('Set AGENT_WORKER_URL to the public HTTPS app origin.');
  let url;
  try { url = new URL(/^https?:\/\//i.test(origin) ? origin : `https://${origin}`); }
  catch { throw new Error('AGENT_WORKER_URL must be a public HTTPS app origin.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.pathname !== '/' || url.search || url.hash ||
      !url.hostname.includes('.') || url.hostname === 'localhost' || /^[\d.]+$/.test(url.hostname)) {
    throw new Error('AGENT_WORKER_URL must be a public HTTPS app origin.');
  }
  return new URL('/api/cron/agents', url.origin).href;
}

export function createQstashAgentContinuation({ env = process.env, fetchImpl = (...args) => fetch(...args), clock = Date.now } = {}) {
  return async (_request, wakeAt = null) => {
    const token = env.QSTASH_TOKEN?.trim();
    if (!token) return { enqueued: false, reason: 'QSTASH_TOKEN is not configured.' };
    const cronSecret = env.CRON_SECRET?.trim();
    if (!cronSecret) return { enqueued: false, reason: 'CRON_SECRET is not configured.' };
    // Never forward the cron credential to a destination derived from a request header.
    const configuredBase = env.AGENT_WORKER_URL?.trim() || env.VERCEL_URL?.trim();
    if (!configuredBase) return { enqueued: false, reason: 'AGENT_WORKER_URL is not configured.' };
    const destination = resolveAgentWorkerDestination(configuredBase);
    const apiOrigin = resolveQstashBaseUrl(env.QSTASH_URL);
    const delaySeconds = Math.ceil((Date.parse(wakeAt || '') - clock()) / 1000);
    const response = await fetchImpl(`${apiOrigin}/v2/publish/${destination}`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(4000),
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Upstash-Method': 'POST',
        'Upstash-Forward-Authorization': `Bearer ${cronSecret}`,
        'Upstash-Redact-Fields': 'header[Authorization]',
        'Upstash-Retries': '2',
        'Upstash-Timeout': '25s',
        ...(delaySeconds > 0 ? { 'Upstash-Delay': `${delaySeconds}s` } : {}),
        'Upstash-Label': 'agent-worker-continuation'
      },
      body: JSON.stringify({ source: 'worker_continuation' })
    });
    if (!response.ok) throw new Error(`QStash returned HTTP ${response.status}.`);
    const result = await response.json().catch(() => ({}));
    return { enqueued: true, messageId: result.messageId || '' };
  };
}

export function shouldContinueAgentQueue({
  dueWorkRemains = false,
  selectedRuns = 0,
  processedRuns = 0,
  budgetLow = false,
  capacityReached = false,
  unselectedRunsRemain = false,
  madeProgress = false
} = {}) {
  return Boolean(
    dueWorkRemains ||
    ((budgetLow || capacityReached) && processedRuns < selectedRuns) ||
    (unselectedRunsRemain && madeProgress)
  );
}

export function createAgentQueueWaker({
  isServerless = false,
  processQueue = async () => {},
  enqueueContinuation = async () => ({ enqueued: false, reason: 'Queue continuation is not configured.' }),
  schedule = callback => setImmediate(callback),
  scheduleDelayed = (callback, delayMs) => setTimeout(callback, delayMs).unref?.(),
  cancelDelayed = handle => clearTimeout(handle),
  clock = Date.now,
  onError = () => {}
} = {}) {
  let localWakeScheduled = false;
  let delayedWake = null;
  let delayedAt = Infinity;
  const clearDelayedWake = () => {
    if (delayedWake !== null) cancelDelayed(delayedWake);
    delayedWake = null;
    delayedAt = Infinity;
  };
  const wake = async (request, wakeAt = null) => {
    if (isServerless) return enqueueContinuation(request, wakeAt);
    const at = Date.parse(wakeAt || '');
    if (at > clock()) {
      if (at >= delayedAt) return { enqueued: true, mode: 'local', coalesced: true };
      clearDelayedWake();
      delayedAt = at;
      delayedWake = scheduleDelayed(() => {
        clearDelayedWake();
        void wake(request);
      }, Math.max(1, at - clock()));
      return { enqueued: true, mode: 'local', wakeAt };
    }
    if (localWakeScheduled) return { enqueued: true, mode: 'local', coalesced: true };
    localWakeScheduled = true;
    schedule(async () => {
      let result = null;
      try {
        result = await processQueue();
      } catch (error) {
        try { onError(error); } catch {}
      } finally {
        localWakeScheduled = false;
      }
      if (result?.continuationSuggested) void wake(request);
      else if (result?.nextWakeAt) void wake(request, result.nextWakeAt);
    });
    return { enqueued: true, mode: 'local' };
  };
  return wake;
}
