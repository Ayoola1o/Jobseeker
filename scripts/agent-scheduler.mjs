import { pathToFileURL } from 'node:url';
import { resolveQstashBaseUrl, resolveAgentWorkerDestination } from '../agents/queue-scheduler.mjs';

export const SCHEDULE_ID = 'jobhunta-agent-studio-five-minutes';
export const CRON = '*/5 * * * *';
export function schedulePlan(env = process.env) {
  const destination = resolveAgentWorkerDestination(env.AGENT_WORKER_URL);
  const apiOrigin = resolveQstashBaseUrl(env.QSTASH_URL);
  return { scheduleId: SCHEDULE_ID, destination, apiOrigin, cron: CRON, method: 'GET', timeout: '30s',
    dailyInvocations: 288, tokenConfigured: Boolean(env.QSTASH_TOKEN?.trim()), cronSecretConfigured: Boolean(env.CRON_SECRET?.trim()) };
}

export async function configureSchedule({ env = process.env, mode = 'dry-run', fetchImpl = (...args) => fetch(...args) } = {}) {
  const plan = schedulePlan(env);
  if (mode === 'dry-run') return { ...plan, action: 'no change' };
  if (!['status', 'activate-after-deploy'].includes(mode)) throw new Error('Unknown mode.');
  if (!plan.tokenConfigured) throw new Error('QSTASH_TOKEN is missing.');
  const auth = { Authorization: `Bearer ${env.QSTASH_TOKEN.trim()}` };
  async function request(path, options = {}) {
    const r = await fetchImpl(`${plan.apiOrigin}${path}`, { ...options, redirect: 'error', signal: AbortSignal.timeout(10000), headers: { ...auth, ...options.headers } });
    if (!r.ok) throw new Error(`QStash request failed (HTTP ${r.status}); no credentials or response body displayed.`);
    return r.json();
  }
  async function list() {
    const data = await request('/v2/schedules');
    if (!Array.isArray(data)) throw new Error('Unexpected QStash schedule-list response.');
    return data.filter(row => row.scheduleId === plan.scheduleId || row.destination === plan.destination).map(row => ({
      scheduleId: row.scheduleId, matchDestination: row.destination === plan.destination,
      cron: row.cron, method: row.method, paused: row.isPaused
    }));
  }
  const matches = await list();
  if (mode === 'status') return { ...plan, action: 'read only', matches };
  if (!plan.cronSecretConfigured) throw new Error('CRON_SECRET is missing.');
  if (matches.length) {
    if (matches.length === 1 && matches[0].matchDestination && matches[0].cron === CRON && matches[0].method === 'GET' && matches[0].paused === false) {
      return { ...plan, action: 'existing active schedule; no change', matches };
    }
    throw new Error('A matching or conflicting schedule already exists; review it in QStash before making changes.');
  }
  const result = await request(`/v2/schedules/${plan.destination}`, { method: 'POST', headers: {
    'Upstash-Schedule-Id': SCHEDULE_ID, 'Upstash-Cron': CRON, 'Upstash-Method': 'GET',
    'Upstash-Timeout': '30s', 'Upstash-Retries': '0', 'Upstash-Label': 'jobhunta-agent-studio-cron',
    'Upstash-Forward-Authorization': `Bearer ${env.CRON_SECRET.trim()}`, 'Upstash-Redact-Fields': 'header[Authorization]'
  } });
  const verified = await list();
  if (result.scheduleId !== SCHEDULE_ID || verified.length !== 1 || !verified[0].matchDestination ||
      verified[0].cron !== CRON || verified[0].method !== 'GET' || verified[0].paused !== false) {
    throw new Error('Schedule creation was not fully verified. Check QStash before retrying.');
  }
  return { ...plan, action: 'created and verified', matches: verified };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const args = process.argv.slice(2);
  const mode = args.length === 0 ? 'dry-run' : args.length === 1 && args[0] === '--status' ? 'status'
    : args.length === 1 && args[0] === '--activate-after-deploy' ? 'activate-after-deploy' : null;
  if (!mode) { console.error('Usage: node --env-file=.env scripts/agent-scheduler.mjs [--status|--activate-after-deploy]'); process.exitCode = 1; }
  else {
    try { console.log(JSON.stringify(await configureSchedule({ mode }), null, 2)); }
    catch (error) { console.error(error.message); process.exitCode = 1; }
  }
}
