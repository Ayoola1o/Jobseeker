import { performance } from 'node:perf_hooks';

const baseUrl = process.env.JOBHUNTA_LOAD_BASE_URL || 'http://127.0.0.1:3000';
const cookie = process.env.JOBHUNTA_LOAD_COOKIE || '';
const paths = (process.env.JOBHUNTA_LOAD_PATHS || '/api/status')
  .split(',').map(value => value.trim()).filter(Boolean);
const requests = Math.max(1, Math.min(5000, Number(process.env.JOBHUNTA_LOAD_REQUESTS) || 100));
const concurrency = Math.max(1, Math.min(100, Number(process.env.JOBHUNTA_LOAD_CONCURRENCY) || 10));
const url = new URL(baseUrl);
if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Load test URL must use HTTP or HTTPS.');
if (!['localhost', '127.0.0.1', '::1'].includes(url.hostname) && process.env.JOBHUNTA_LOAD_ALLOW_REMOTE !== '1') {
  throw new Error('Remote load targets require JOBHUNTA_LOAD_ALLOW_REMOTE=1. Use a staging environment with synthetic data.');
}
if (!paths.every(path => path.startsWith('/api/') && !path.includes('..'))) {
  throw new Error('Only explicit read API paths under /api/ are allowed.');
}

const samples = [];
const statuses = new Map();
let next = 0;
let failed = 0;
const started = performance.now();

async function worker() {
  while (true) {
    const index = next++;
    if (index >= requests) return;
    const path = paths[index % paths.length];
    const requestStarted = performance.now();
    try {
      const response = await fetch(new URL(path, url), {
        method: 'GET',
        headers: cookie ? { Cookie: cookie } : {},
        signal: AbortSignal.timeout(15_000)
      });
      samples.push(performance.now() - requestStarted);
      statuses.set(response.status, (statuses.get(response.status) || 0) + 1);
      await response.body?.cancel().catch(() => {});
      if (!response.ok) failed++;
    } catch (error) {
      samples.push(performance.now() - requestStarted);
      failed++;
      statuses.set(error.name || 'network_error', (statuses.get(error.name || 'network_error') || 0) + 1);
    }
  }
}

await Promise.all(Array.from({ length: Math.min(concurrency, requests) }, worker));
const durationSeconds = (performance.now() - started) / 1000;
samples.sort((a, b) => a - b);
const percentile = p => samples[Math.min(samples.length - 1, Math.ceil(samples.length * p) - 1)] || 0;
console.log(JSON.stringify({
  target: url.origin,
  paths,
  requested: requests,
  concurrency,
  completed: samples.length,
  failed,
  durationSeconds: Number(durationSeconds.toFixed(2)),
  requestsPerSecond: Number((samples.length / durationSeconds).toFixed(2)),
  latencyMs: {
    p50: Number(percentile(0.50).toFixed(1)),
    p95: Number(percentile(0.95).toFixed(1)),
    max: Number(Math.max(...samples).toFixed(1))
  },
  statuses: Object.fromEntries(statuses),
  note: 'Read-only API traffic only; this does not exercise queue writes, worker claims, Gmail, or provider calls.'
}, null, 2));
if (failed) process.exitCode = 1;
