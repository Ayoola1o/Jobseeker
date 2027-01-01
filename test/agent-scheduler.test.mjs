import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAgentQueueWaker, createQstashAgentContinuation, resolveQstashBaseUrl, resolveAgentWorkerDestination } from '../agents/queue-scheduler.mjs';
import { configureSchedule, CRON, SCHEDULE_ID } from '../scripts/agent-scheduler.mjs';
const env = { QSTASH_URL: 'https://qstash-eu-central-1.upstash.io', QSTASH_TOKEN: 'fixture-token', CRON_SECRET: 'fixture-secret', AGENT_WORKER_URL: 'https://jobhunta.example' };
const destination = 'https://jobhunta.example/api/cron/agents';
const active = { scheduleId: SCHEDULE_ID, destination, cron: CRON, method: 'GET', isPaused: false };

test('serverless continuation forwards its wake time and uses the configured Upstash region', async () => {
  const now = Date.now(); let request;
  const enqueueContinuation = createQstashAgentContinuation({ env, clock: () => now, fetchImpl: async (url, options) => {
    request = { url, options }; return Response.json({ messageId: 'fixture' });
  }});
  const wake = createAgentQueueWaker({ isServerless: true, enqueueContinuation });
  await wake({ headers: { origin: 'https://untrusted.example' } }, new Date(now + 5000).toISOString());
  assert.equal(request.url, env.QSTASH_URL + '/v2/publish/' + destination);
  assert.equal(request.options.headers['Upstash-Delay'], '5s');
  assert.equal(request.options.headers['Upstash-Forward-Authorization'], 'Bearer fixture-secret');
  assert.equal(request.options.headers['Upstash-Redact-Fields'], 'header[Authorization]');
});

test('continuation refuses a request-provided destination when server configuration is absent', async () => {
  const wake = createQstashAgentContinuation({ env: { ...env, AGENT_WORKER_URL: '' }, fetchImpl: async () => assert.fail('No request expected') });
  assert.equal((await wake({ headers: { origin: 'https://untrusted.example' } })).enqueued, false);
  assert.throws(() => resolveQstashBaseUrl('https://upstash.io.untrusted.example'), /official HTTPS/);
  assert.throws(() => resolveAgentWorkerDestination('http://jobhunta.example'), /public HTTPS/);
});

test('scheduler dry run does not transmit secrets or call the network', async () => {
  const result = await configureSchedule({ env, fetchImpl: async () => assert.fail('No request expected') });
  assert.equal(result.dailyInvocations, 288); assert.equal(result.action, 'no change');
  assert.ok(!JSON.stringify(result).includes('fixture-secret')); assert.ok(!JSON.stringify(result).includes('fixture-token'));
});

test('scheduler status checks only the list and duplicate activation makes no changes', async () => {
  let count = 0; const fetchImpl = async (_url, opts) => { count++; assert.equal(opts.method, undefined); return Response.json([active]); };
  assert.equal((await configureSchedule({ env, mode: 'status', fetchImpl })).matches.length, 1);
  assert.equal((await configureSchedule({ env, mode: 'activate-after-deploy', fetchImpl })).action, 'existing active schedule; no change');
  assert.equal(count, 2);
  const conflict = { ...active, isPaused: true };
  await assert.rejects(configureSchedule({ env, mode: 'activate-after-deploy', fetchImpl: async () => Response.json([conflict]) }), /conflicting schedule/);
});

test('scheduler creates exactly one authenticated five-minute job and verifies it', async () => {
  const calls = [];
  const result = await configureSchedule({ env, mode: 'activate-after-deploy', fetchImpl: async (url, opts) => {
    calls.push({ url, opts });
    if (calls.length === 1) return Response.json([]);
    if (calls.length === 2) return Response.json({ scheduleId: SCHEDULE_ID });
    return Response.json([active]);
  }});
  const create = calls[1];
  assert.equal(create.url, env.QSTASH_URL + '/v2/schedules/' + destination);
  assert.equal(create.opts.headers['Upstash-Cron'], CRON);
  assert.equal(create.opts.headers['Upstash-Method'], 'GET');
  assert.equal(create.opts.headers['Upstash-Forward-Authorization'], 'Bearer fixture-secret');
  assert.equal(create.opts.headers['Upstash-Retries'], '0');
  assert.equal(result.action, 'created and verified');
  assert.equal(calls.length, 3);
});

test('investigation admission is workspace-wide, reserves slots before processing, and releases on completion', async () => {
  const {createAgentAdmissionGate,normalizeAgentConcurrency}=await import('../agents/queue-scheduler.mjs');
  assert.equal(normalizeAgentConcurrency(1),1); assert.equal(normalizeAgentConcurrency(3),3); assert.equal(normalizeAgentConcurrency(99),2);
  const rows=[1,2,3,4].map(id=>({id:String(id),status:'queued',user_id:'owner'}));
  const repository={
    getRun:async id=>({...rows.find(x=>x.id===id)}),
    listRuns:async()=>rows.map(x=>({...x})),
    updateRunIfStatus:async(id,statuses,patch)=>{const row=rows.find(x=>x.id===id);if(!statuses.includes(row.status))return null;Object.assign(row,patch);return {...row};}
  };
  const admit=createAgentAdmissionGate();
  const go=id=>admit({userId:'owner',runId:String(id),repository,config:{maxConcurrentRuns:2,dailyRunLimit:10},countStartedToday:async()=>rows.filter(x=>x.started_at).length});
  const results=await Promise.all([go(1),go(2),go(3),go(4)]);
  assert.equal(results.filter(r=>r.admitted).length,2);
  assert.equal(results.filter(r=>r.outcome==='deferred_concurrency').length,2);
  assert.equal(rows.filter(r=>r.started_at).length,2);
  rows[0].status='complete';
  assert.equal((await go(3)).admitted,true);
  assert.equal((await go(4)).outcome,'deferred_concurrency');
  assert.equal(rows.filter(r=>r.status==='running').length,2);
  const drain=await admit({userId:'owner',runId:'4',repository,config:{maxConcurrentRuns:1,dailyRunLimit:10},countStartedToday:async()=>3});
  assert.equal(drain.outcome,'deferred_concurrency');
  assert.equal((await go(2)).admitted,true,'already running investigations can finish safely');
  rows[1].status='complete';rows[2].status='complete';
  const capped=await admit({userId:'owner',runId:'4',repository,config:{maxConcurrentRuns:1,dailyRunLimit:3},countStartedToday:async()=>3});
  assert.equal(capped.outcome,'deferred_daily_cap');
  assert.equal(rows[3].status,'queued');
});
