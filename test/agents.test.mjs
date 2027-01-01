import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planBusinessInvestigation } from '../agents/task-planner.mjs';
import { createAgentQueueWaker, shouldContinueAgentQueue } from '../agents/queue-scheduler.mjs';
import { mergePythonEmailResearch } from '../agents/email-enrichment.mjs';
import { createSharedContext } from '../agents/shared-context.mjs';
import { advanceAgentRun, cancelAgentRun, pauseAgentRun } from '../agents/orchestrator.mjs';
import { createGeminiAdapter, mapGeminiError, validateGeminiConnection, resolveGeminiApiKey } from '../agents/model-adapter.mjs';
import { createEvidenceQaAgent, createSpecialistRegistry, runAgentAnalysis } from '../agents/specialist-agents.mjs';
import { verifyAgentRecipient } from '../agents/agent-recipient.mjs';
import { createHuggingFaceAdapter } from '../agents/huggingface-adapter.mjs';
import { createAgentRepository } from '../agents/repository.mjs';
import { computeAgentStudioMetrics } from '../agents/metrics.mjs';
import { SIMULATION_SCENARIOS, runAllPipelineSimulations, runPipelineSimulation } from '../agents/simulation.mjs';
import { crawlBusinessWebsite } from '../agents/crawlee-site-crawler.mjs';
import { resolveSenderIdentity, applySenderIdentityToText, applySenderIdentityToDraft } from '../public/sender-identity.mjs';
import { writeAgentRunCsv } from '../public/csv.mjs';
import { EMBEDDING_MODEL, cosineSimilarity, buildLeadEmbeddingText, rankLeadsBySemanticMatch } from '../agents/semantic-match.mjs';

function memoryRepository(run, initialTasks) {
  const tasks = structuredClone(initialTasks);
  const messages = [];
  const activity = [];
  return {
    run: structuredClone(run), tasks, messages, activity,
    async getRun() { return this.run; },
    async listTasks() { return tasks; },
    async listMessages() { return messages; },
    async updateRun(_id, patch) { this.run = { ...this.run, ...patch }; return this.run; },
    async updateRunIfStatus(_id, statuses, patch) {
      if (!statuses.includes(this.run.status)) return null;
      this.run = { ...this.run, ...patch };
      return this.run;
    },
    async updateTask(id, patch) {
      const index = tasks.findIndex(task => task.id === id);
      tasks[index] = { ...tasks[index], ...patch };
      return tasks[index];
    },
    async updateTaskIfStatus(id, statuses, patch) {
      const current = tasks.find(item => item.id === id);
      if (!current || !statuses.includes(current.status)) return null;
      Object.assign(current, patch);
      return current;
    },
    async updateClaimedTask(id, leaseUntil, patch) {
      const current = tasks.find(item => item.id === id);
      if (!current || current.status !== 'running' || current.lease_until !== leaseUntil) return null;
      Object.assign(current, patch);
      return current;
    },
    async claimTask(id, lease) {
      const task = tasks.find(item => item.id === id);
      if (!task || !['pending', 'retrying'].includes(task.status) && !(task.status === 'running' && Date.parse(task.lease_until) <= Date.now())) return null;
      task.status = 'running';
      task.attempts++;
      task.lease_until = lease.leaseUntil;
      return task;
    },
    async appendMessage(_runId, message) { messages.push(message); },
    async appendActivity(_runId, event) { activity.push(event); }
  };
}

const minimalRun = () => ({ id: 'run-1', user_id: 'user-1', status: 'queued', business: { name: 'Example' }, cancellation_requested: false });
const task = (id, key, sequence, dependencies = []) => ({
  id, run_id: 'run-1', user_id: 'user-1', task_key: key, agent_key: key,
  sequence, dependencies, status: 'pending', attempts: 0, max_attempts: 3, available_at: new Date(0).toISOString()
});

test('agent investigation planner creates a dependency-aware, user-owned task graph', () => {
  const { run, tasks } = planBusinessInvestigation({
    runId: 'run-1', userId: 'user-1', business: { name: 'Example Co', website: 'https://example.com' },
    maxAttempts: 5, now: '2026-12-14T10:00:00.000Z'
  });
  assert.equal(run.user_id, 'user-1');
  assert.equal(run.status, 'queued');
  assert.equal(tasks.length, 7);
  assert.ok(tasks.every(item => item.user_id === 'user-1' && item.max_attempts === 5));
  assert.deepEqual(tasks.find(item => item.task_key === 'business_strategy').dependencies,
    ['business_research', 'website_audit', 'marketing_intelligence', 'competitor_intelligence']);
  assert.deepEqual(tasks.find(item => item.task_key === 'quality_assurance').dependencies,
    ['outreach', 'business_research', 'website_audit']);
});

test('shared agent context exposes completed results and durable checkpoints in task order', () => {
  const context = createSharedContext(minimalRun(), [
    { task_key: 'later', sequence: 2, status: 'complete', output: { ok: true } },
    { task_key: 'active', sequence: 1, status: 'retrying', checkpoint: { page: 4 } },
    { task_key: 'pending', sequence: 0, status: 'pending', output: { ignored: true } }
  ], [{ agent_key: 'research', task_key: 'business_research', message_type: 'result', content: { summary: 'Saved.' } }]);
  assert.deepEqual(context.results, { later: { ok: true } });
  assert.deepEqual(context.checkpoints, { active: { page: 4 } });
  assert.equal(context.messages[0].content.summary, 'Saved.');
});

test('orchestrator respects dependencies, persists outputs, and completes the run', async () => {
  const repo = memoryRepository(minimalRun(), [task('t1', 'first', 0), task('t2', 'second', 1, ['first'])]);
  const calls = [];
  const registry = {
    first: async () => { calls.push('first'); return { summary: 'One', value: 1 }; },
    second: async ({ context }) => { calls.push('second'); assert.equal(context.results.first.value, 1); return { summary: 'Two' }; }
  };
  assert.equal((await advanceAgentRun({ runId: 'run-1', repository: repo, registry })).task.task_key, 'first');
  assert.equal((await advanceAgentRun({ runId: 'run-1', repository: repo, registry })).task.task_key, 'second');
  const done = await advanceAgentRun({ runId: 'run-1', repository: repo, registry });
  assert.equal(done.outcome, 'complete');
  assert.equal(repo.run.progress.completed, 2);
  assert.deepEqual(calls, ['first', 'second']);
  assert.equal(repo.messages.length, 2);
});

test('orchestrator checkpoints resumable work and delays its next attempt', async () => {
  let now = 60_000;
  const repo = memoryRepository(minimalRun(), [task('t1', 'crawl', 0)]);
  const result = await advanceAgentRun({
    runId: 'run-1', repository: repo, clock: () => now,
    registry: { crawl: async () => ({ __checkpoint: true, checkpoint: { cursor: 'page-2' }, availableAt: new Date(now + 30_000).toISOString() }) }
  });
  assert.equal(result.outcome, 'checkpointed');
  assert.equal(result.nextWakeAt, new Date(now + 30_000).toISOString());
  assert.equal(repo.tasks[0].status, 'retrying');
  assert.equal(repo.tasks[0].checkpoint.cursor,'page-2');assert.equal(repo.tasks[0].checkpoint.__resume.count,1);
  const notDue = await advanceAgentRun({ runId: 'run-1', repository: repo, clock: () => now, registry: { crawl: async () => ({ done: true }) } });
  assert.equal(notDue.outcome, 'running');
  assert.equal(notDue.nextWakeAt, result.nextWakeAt);
  assert.equal(repo.tasks[0].attempts, 0);
  now += 30_000;
  const resumed = await advanceAgentRun({ runId: 'run-1', repository: repo, clock: () => now, registry: { crawl: async ({ checkpoint }) => ({ cursor: checkpoint.cursor, done: true }) } });
  assert.equal(resumed.outcome, 'completed');
  assert.equal(repo.tasks[0].output.cursor, 'page-2');
});

test('orchestrator retries failures with backoff and stops after the configured attempt count', async () => {
  let now = 120_000;
  const repo = memoryRepository(minimalRun(), [task('t1', 'flaky', 0)]);
  let calls = 0;
  const retry = await advanceAgentRun({ runId: 'run-1', repository: repo, clock: () => now, registry: { flaky: async () => { calls++; throw new Error('Transient failure'); } } });
  assert.equal(retry.outcome, 'retrying');
  const retryAt = Date.parse(repo.tasks[0].available_at);
  assert.equal(retry.nextWakeAt, repo.tasks[0].available_at);
  assert.ok(retryAt >= now + 96_000 && retryAt <= now + 144_000, `expected jittered backoff in [96s, 144s], got ${retryAt - now}ms`);
  now = retryAt;
  repo.tasks[0].max_attempts = 2;
  const fail = await advanceAgentRun({ runId: 'run-1', repository: repo, clock: () => now, registry: { flaky: async () => { calls++; throw new Error('Still failing'); } } });
  assert.equal(fail.outcome, 'failed');
  const final = await advanceAgentRun({ runId: 'run-1', repository: repo, clock: () => now, registry: { flaky: async () => ({}) } });
  assert.equal(final.outcome, 'failed');
  assert.equal(calls, 2);
});

test('orchestrator preserves an independent branch while another agent exhausts retries', async () => {
  const now = Date.now();
  const leaseUntil = new Date(now + 90_000).toISOString();
  const repo = memoryRepository({ ...minimalRun(), status: 'running' }, [
    { ...task('t1', 'business_research', 0), max_attempts: 1 },
    { ...task('t2', 'website_audit', 1), status: 'running', attempts: 1, lease_until: leaseUntil },
    task('t3', 'marketing_intelligence', 2, ['website_audit']),
    task('t4', 'competitor_intelligence', 3, ['business_research']),
    task('t5', 'strategy', 4, ['marketing_intelligence', 'competitor_intelligence'])
  ]);
  const registry = {
    business_research: async () => { throw new Error('Research failed'); },
    marketing_intelligence: async () => ({ summary: 'Independent branch completed' })
  };
  const first = await advanceAgentRun({ runId: 'run-1', repository: repo, registry, clock: () => now });
  assert.equal(first.run.status, 'running');
  assert.equal(first.nextWakeAt, leaseUntil);
  assert.equal(repo.tasks[2].status, 'pending');
  assert.equal(repo.tasks[3].status, 'skipped');
  assert.equal(repo.tasks[4].status, 'skipped');
  const waiting = await advanceAgentRun({ runId: 'run-1', repository: repo, registry, clock: () => now });
  assert.equal(waiting.run.status, 'running');
  assert.equal(repo.tasks[2].status, 'pending');
  await repo.updateTask('t2', { status: 'complete', lease_until: null });
  const resumed = await advanceAgentRun({ runId: 'run-1', repository: repo, registry, clock: () => now });
  assert.equal(repo.tasks[2].status, 'complete');
  assert.equal(resumed.run.status, 'failed');
  assert.equal(resumed.run.progress.completed, 2);
});

test('orchestrator reclaims an expired worker lease and resumes the durable task', async () => {
  const now = 10_000_000;
  const stale = { ...task('t1', 'resumable', 0), status: 'running', attempts: 1, lease_until: new Date(now - 1000).toISOString() };
  const repo = memoryRepository(minimalRun(), [stale]);
  const result = await advanceAgentRun({ runId: 'run-1', repository: repo, clock: () => now, registry: { resumable: async () => ({ resumed: true }) } });
  assert.equal(result.outcome, 'completed');
  assert.equal(repo.tasks[0].attempts, 2);
  assert.deepEqual(repo.tasks[0].output, { resumed: true });
});

test('cancellation marks a run and prevents pending task execution', async () => {
  const repo = memoryRepository(minimalRun(), [task('t1', 'never', 0)]);
  await cancelAgentRun('run-1', repo);
  const result = await advanceAgentRun({ runId: 'run-1', repository: repo, registry: { never: async () => { throw new Error('should not run'); } } });
  assert.equal(result.outcome, 'cancelled');
  assert.equal(repo.tasks[0].status, 'cancelled');
});

test('pause and stop keep their state when a claimed task finishes in flight', async () => {
  for (const control of [
    { action: pauseAgentRun, expectedRun: 'paused', expectedTask: 'pending' },
    { action: cancelAgentRun, expectedRun: 'cancelled', expectedTask: 'cancelled' }
  ]) {
    const repo = memoryRepository(minimalRun(), [task('t1', 'slow_task', 0)]);
    let markStarted;
    let releaseTask;
    const started = new Promise(resolve => { markStarted = resolve; });
    const gate = new Promise(resolve => { releaseTask = resolve; });
    const advancing = advanceAgentRun({
      runId: 'run-1', repository: repo,
      registry: { slow_task: async () => { markStarted(); await gate; return { summary: 'Finished after stop request.' }; } }
    });
    await started;
    await control.action('run-1', repo);
    releaseTask();
    await advancing;
    assert.equal(repo.run.status, control.expectedRun);
    assert.equal(repo.tasks[0].status, control.expectedTask);
  }
});

test('Gemini adapter uses server API key and parses structured JSON', async () => {
  let seen;
  const adapter = createGeminiAdapter({
    apiKey: 'server-secret',
    fetchFn: async (url, init) => {
      seen = { url, init };
      return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"summary":"ok"}' }] } }] }) };
    }
  });
  assert.deepEqual(await adapter.generateJson({ system: 'System', prompt: 'Data' }), { summary: 'ok' });
  assert.match(seen.url, /gemini-2\.5-flash/);
  assert.equal(seen.init.headers['x-goog-api-key'], 'server-secret');
  assert.equal(JSON.parse(seen.init.body).contents[0].parts[0].text, 'Data');
});

test('specialist registry requires explicit handlers and QA checks recipient and evidence references', async () => {
  assert.throws(() => createSpecialistRegistry({}), /not configured/);
  const qa = createEvidenceQaAgent();
  const result = await qa({ context: { results: {
    business_research: { sources: [{ url: 'https://example.com' }], findings: [{ statement: 'Has a booking page.' }] },
    outreach: { recipientVerification: { verified: true, email: 'owner@example.com', sourceUrl: 'https://example.com/contact' },
      draft: { to: 'owner@example.com', claims: [{ sourceIds: [0] }] } }
  } } });
  assert.equal(result.status, 'passed');
  assert.equal(result.sourceCount, 1);
});

test('Agent Studio verifies business provenance and MX before allowing a recipient', async () => {
  const checked = [];
  const sourceUrl = 'https://example.com/contact';
  const verification = await verifyAgentRecipient({
    website: 'https://www.example.com/',
    contacts: [
      { email: 'agency@vendor.example', url: sourceUrl },
      { email: 'sales@example.com', url: 'https://vendor.example/contact' },
      { email: 'noreply@example.com', url: sourceUrl },
      { email: 'hello@example.com', url: sourceUrl }
    ],
    verifyMx: async email => {
      checked.push(email);
      return { mxValid: true, mxHost: 'mail.example.com' };
    }
  });
  assert.deepEqual(checked, ['hello@example.com']);
  assert.equal(verification.email, 'hello@example.com');
  const rejected = await verifyAgentRecipient({
    website: 'https://example.com', contacts: [{ email: verification.email, url: sourceUrl }],
    verifyMx: async () => ({ mxValid: true, mxHost: '.' })
  });
  assert.equal(rejected.verified, false);
  const qa = createEvidenceQaAgent();
  const result = await qa({ context: { results: {
    business_research: { sources: [{ url: sourceUrl }], findings: [{ statement: 'Has contact page.' }] },
    outreach: { recipientVerification: verification, draft: { to: 'sales@example.com', claims: [{ sourceIds: [0] }] } }
  } } });
  assert.equal(result.status, 'needs_review');
  assert.equal(result.recipientValid, false);
});

test('model failure retains evidence and forces Agent Studio review', async () => {
  const source = { url: 'https://example.com/contact' };
  const output = await runAgentAnalysis({ generateJson: async () => { throw new Error('provider error'); } }, {}, {
    sources: [source]
  });
  assert.deepEqual(output.sources, [source]);
  const verify = { verified: true, email: 'hello@example.com', sourceUrl: source.url };
  const review = await createEvidenceQaAgent()({ context: { results: {
    business_research: { sources: [source], findings: [{}] },
    competitor_intelligence: output,
    outreach: { recipientVerification: verify, draft: { to: verify.email, claims: [{ sourceIds: [0] }] } }
  } } });
  assert.equal(review.status, 'needs_review');
  assert.match(review.problems.join(' '), /analysis was unavailable/i);
});

test('hosted Hugging Face fallback uses the remaining model budget', async () => {
  let fallback;
  const model = createHuggingFaceAdapter({
    model: 'fixture/model',
    token: 'fixture-token',
    fallbackToGemini: true,
    fetchFn: async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
      return Response.json({ error: 'provider busy' }, { status: 503 });
    },
    fallbackAdapter: { generateJson: async request => {
      fallback = request;
      return { summary: 'Recovered' };
    } }
  });
  assert.deepEqual(await model.generateJson({ system: 'Fixture', prompt: 'Evidence', timeoutMs: 5000 }), { summary: 'Recovered' });
  assert.ok(fallback.timeoutMs > 0 && fallback.timeoutMs < 5000);
  assert.ok(fallback.signal instanceof AbortSignal);
});

test('delayed queue wakes at the checkpoint time without a browser request', async () => {
  const at = Date.parse('2026-12-30T00:00:00Z');
  const scheduled = [];
  const delayed = [];
  let processed = 0;
  const wake = createAgentQueueWaker({
    clock: () => at,
    processQueue: async () => {
      processed++;
      return processed === 1 ? { nextWakeAt: new Date(at + 5000).toISOString() } : {};
    },
    schedule: fn => scheduled.push(fn),
    scheduleDelayed: (fn, ms) => {
      delayed.push({ fn, ms });
      return delayed.length;
    },
    cancelDelayed: () => {}
  });
  await wake({});
  await scheduled.shift()();
  assert.equal(delayed[0].ms, 5000);
  delayed[0].fn();
  await scheduled.shift()();
  assert.equal(processed, 2);
  const published = [];
  const remoteWake = createAgentQueueWaker({
    isServerless: true, enqueueContinuation: async (_request, dueAt) => published.push(dueAt)
  });
  await remoteWake({}, new Date(at + 5000).toISOString());
  assert.deepEqual(published, [new Date(at + 5000).toISOString()]);
});

test('agent activity persistence maps event type to the database column', async () => {
  let inserted;
  const repository = createAgentRepository({ userId: 'user-1', rows: async (_table, _filters, method, body) => {
    if (method === 'POST') { inserted = body; return [body]; }
    return [];
  }, claimTask: async () => null });
  await repository.appendActivity('run-1', { type: 'task_completed', task_key: 'research', message: 'Done.' });
  assert.equal(inserted.event_type, 'task_completed');
  assert.equal(Object.hasOwn(inserted, 'type'), false);
});

test('metrics aggregator computes success rates, reply counts, durations, anomalies, and execution logs', () => {
  const nowMs = Date.parse('2026-12-18T12:00:00.000Z');
  const data = computeAgentStudioMetrics({
    nowMs,
    runs: [
      {
        id: 'run-ok', status: 'complete', business_key: 'https://acme.example',
        business: { id: 'lead-1', name: 'Acme', website: 'https://acme.example' },
        created_at: '2026-12-18T11:50:00.000Z', started_at: '2026-12-18T11:50:00.000Z',
        completed_at: '2026-12-18T11:51:00.000Z', updated_at: '2026-12-18T11:51:00.000Z'
      },
      {
        id: 'run-fail', status: 'failed', business_key: 'https://beta.example',
        business: { id: 'lead-2', name: 'Beta', website: 'https://beta.example' },
        created_at: '2026-12-18T11:30:00.000Z', started_at: '2026-12-18T11:30:00.000Z',
        completed_at: '2026-12-18T11:32:00.000Z', updated_at: '2026-12-18T11:32:00.000Z'
      },
      {
        id: 'run-stalled', status: 'running', business_key: 'https://gamma.example',
        business: { name: 'Gamma', website: 'https://gamma.example' },
        created_at: '2026-12-18T11:00:00.000Z', updated_at: '2026-12-18T11:00:00.000Z'
      }
    ],
    tasks: [
      { id: 't1', run_id: 'run-ok', task_key: 'outreach', agent_key: 'outreach', sequence: 5, status: 'complete', attempts: 1, max_attempts: 3, created_at: '2026-12-18T11:50:20.000Z', completed_at: '2026-12-18T11:50:50.000Z' },
      { id: 't2', run_id: 'run-fail', task_key: 'outreach', agent_key: 'outreach', sequence: 5, status: 'failed', attempts: 3, max_attempts: 3, last_error: 'Timeout', created_at: '2026-12-18T11:30:00.000Z', updated_at: '2026-12-18T11:32:00.000Z' },
      { id: 't3', run_id: 'run-fail', task_key: 'quality_assurance', agent_key: 'quality_assurance', sequence: 6, status: 'pending', dependencies: ['outreach'], attempts: 0, max_attempts: 3 },
      { id: 't4', run_id: 'run-stalled', task_key: 'business_research', agent_key: 'business_research', sequence: 0, status: 'running', attempts: 1, max_attempts: 3, lease_until: '2026-12-18T11:05:00.000Z' }
    ],
    drafts: [{ id: 'd1', run_id: 'run-ok', status: 'sent' }],
    leads: [{ id: 'lead-1', name: 'Acme', website: 'https://acme.example', classification: 'interested', threads: [{ id: 'th-1' }] }],
    activity: [{ id: 1, run_id: 'run-ok', task_key: 'outreach', event_type: 'task_completed', message: 'Outreach completed.', created_at: '2026-12-18T11:50:50.000Z' }],
    messages: [{ id: 2, run_id: 'run-fail', task_key: 'outreach', agent_key: 'outreach', message_type: 'error', content: { message: 'Timeout' }, created_at: '2026-12-18T11:32:00.000Z' }]
  });
  assert.equal(data.summary.totalRuns, 3);
  assert.equal(data.summary.completedRuns, 1);
  assert.equal(data.summary.failedRuns, 1);
  assert.equal(data.summary.activeRuns, 1);
  assert.equal(data.summary.successRate, 50);
  assert.equal(data.summary.avgDurationMs, 90000);
  assert.equal(data.summary.sentCount, 1);
  assert.equal(data.summary.replyCount, 1);
  assert.equal(data.summary.interestedCount, 1);
  assert.equal(data.summary.replyRate, 100);
  assert.equal(data.summary.totalRetries, 2);
  const outreachStats = data.agents.find(a => a.agentKey === 'outreach');
  assert.equal(outreachStats.successRate, 50);
  assert.equal(outreachStats.avgAttempts, 2);
  assert.equal(outreachStats.lastError, 'Timeout');
  assert.ok(data.anomalies.some(a => a.code === 'expired_lease'));
  assert.ok(data.anomalies.some(a => a.code === 'blocked_dependency'));
  assert.ok(data.anomalies.some(a => a.code === 'attempts_exhausted'));
  assert.ok(data.anomalies.some(a => a.code === 'stalled_run'));
  assert.equal(data.executionLogs.length, 2);
  assert.equal(data.executionLogs[0].category, 'transition');
  assert.equal(data.executionLogs[1].category, 'error');
});

test('crawlBusinessWebsite supplies valid response URLs for Crawlee v4 enqueueLinks', async () => {
  const site = {
    'https://crawl.example/': '<html><head><title>Home</title></head><body><a href="/pricing">Pricing</a></body></html>',
    'https://crawl.example/pricing': '<html><head><title>Pricing</title></head><body><h1>Plans</h1></body></html>'
  };
  const result = await crawlBusinessWebsite({
    website: 'https://crawl.example/',
    maxPages: 5,
    batchSize: 5,
    safeFetchPublicPage: async url => site[url]
      ? { url, status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, html: site[url] }
      : { url, status: 404, headers: { 'content-type': 'text/plain' }, html: '' },
    isRobotsAllowed: async () => true
  });
  assert.deepEqual(result.pages.map(p => p.title), ['Home', 'Pricing']);
  assert.deepEqual(result.failedUrls, []);
  assert.equal(result.rootDomain, 'crawl.example');
  assert.equal(result.mainWebpage, 'https://crawl.example');
  assert.equal(result.canonicalDomain.rootDomain, 'crawl.example');

  const blocked = await crawlBusinessWebsite({
    website: 'https://blocked.example/',
    maxPages: 5,
    batchSize: 5,
    safeFetchPublicPage: async url => ({ url, status: 403, headers: { 'content-type': 'text/html; charset=utf-8' }, html: '<html><body>Forbidden</body></html>' }),
    isRobotsAllowed: async () => true
  });
  assert.deepEqual(blocked.pages, []);
  assert.deepEqual(blocked.failedUrls, ['https://blocked.example/']);

  const plainText = await crawlBusinessWebsite({
    website: 'https://plain.example/',
    maxPages: 5,
    batchSize: 5,
    safeFetchPublicPage: async url => ({
      url,
      status: 200,
      headers: { 'content-type': 'text/plain' },
      html: '',
      skippedReason: 'non_html_content_type'
    }),
    isRobotsAllowed: async () => true
  });
  assert.deepEqual(plainText.pages, []);
  assert.deepEqual(plainText.failedUrls, ['https://plain.example/']);

  const errored = await crawlBusinessWebsite({
    website: 'https://errored.example/',
    maxPages: 5,
    batchSize: 5,
    safeFetchPublicPage: async () => { throw new Error('Connection reset'); },
    isRobotsAllowed: async () => true
  });
  assert.deepEqual(errored.pages, []);
  assert.deepEqual(errored.failedUrls, ['https://errored.example/']);
});

test('Crawlee discovers unlinked pages from child sitemaps without adding XML as pages', async () => {
  const { safeFetchPublicPage } = await import('../server.mjs');
  const origin = 'https://sitemaps.example';
  const rootIndex = origin + '/sitemap.xml';
  const child = origin + '/sitemaps/pages.xml';
  const unlinked = origin + '/our-services';
  const site = new Map([
    [origin + '/', '<html><title>Home</title><body>Home</body></html>'],
    [rootIndex, `<sitemapindex><sitemap><loc>${child}</loc></sitemap></sitemapindex>`],
    [child, `<urlset><url><loc>${unlinked}</loc></url></urlset>`],
    [unlinked, '<html><title>Our services</title><body>Services</body></html>']
  ]);
  const result = await crawlBusinessWebsite({
    website: origin,
    safeFetchPublicPage: (url, options) => safeFetchPublicPage(url, {
      ...options,
      lookupFn: async () => [{ address: '93.184.216.34' }],
      checkRobots: false,
      fetchFn: requestedUrl => new Response(site.get(requestedUrl) || '', {
        status: site.has(requestedUrl) ? 200 : 404,
        headers: { 'content-type': requestedUrl.endsWith('.xml') ? 'application/xml' : 'text/html' }
      })
    }),
    isRobotsAllowed: async () => true
  });
  assert.ok(result.pages.some(page => page.url === unlinked));
  assert.ok(result.pages.every(page => !page.url.endsWith('.xml')));
  assert.equal(result.sitemapPageCount, 1);
});

test('Agent Studio pipeline simulation verifies research queue to email dispatch and safety gates', async () => {
  const suite = await runAllPipelineSimulations({ userId: 'test-user' });
  assert.equal(suite.total, SIMULATION_SCENARIOS.length);
  assert.equal(suite.allPassed, true);
  assert.equal(suite.failedCount, 0);

  const byId = new Map(suite.results.map(item => [item.scenario.id, item]));
  assert.equal(byId.get('happy_path').dispatchStatus, 'dispatched');
  assert.equal(byId.get('happy_path').researchJob.stage, 'sent');
  assert.equal(byId.get('checkpoint_resume').checkpointResumes, 1);
  assert.equal(byId.get('transient_retry').retryEvents, 1);
  assert.equal(byId.get('missing_email').dispatchStatus, 'blocked');
  assert.equal(byId.get('missing_email').qaStatus, 'needs_review');
  assert.equal(byId.get('suppressed_lead').dispatchStatus, 'blocked');
  assert.equal(byId.get('invalid_citation').dispatchStatus, 'blocked');

  const heldNoGmail = await runPipelineSimulation({
    userId: 'test-user',
    scenarioId: 'happy_path',
    autoSendAfterQa: true,
    gmailConnected: false
  });
  assert.equal(heldNoGmail.passed, true);
  assert.equal(heldNoGmail.dispatchStatus, 'blocked');
  assert.equal(heldNoGmail.researchJob.stage, 'ready');
});

test('orchestrator forceDue allows immediate manual retry of backed-off retrying task', async () => {
  const now = 500_000;
  const repo = memoryRepository(minimalRun(), [task('t1', 'competitor_intelligence', 0)]);
  const failFirst = { competitor_intelligence: async () => { throw new Error('HTTP 400'); } };
  const retried = await advanceAgentRun({ runId: 'run-1', repository: repo, clock: () => now, registry: failFirst });
  assert.equal(retried.outcome, 'retrying');
  assert.ok(Date.parse(repo.tasks[0].available_at) > now);

  // Without forceDue, orchestrator respects backoff window.
  const waiting = await advanceAgentRun({ runId: 'run-1', repository: repo, clock: () => now, registry: { competitor_intelligence: async () => ({ summary: 'ok' }) } });
  assert.equal(waiting.task, null);
  assert.equal(waiting.outcome, 'running');

  // With forceDue, manual Retry now executes immediately and completes the run.
  const forced = await advanceAgentRun({ runId: 'run-1', repository: repo, clock: () => now, forceDue: true, registry: { competitor_intelligence: async () => ({ summary: 'ok' }) } });
  assert.equal(forced.outcome, 'completed');
  assert.equal(repo.run.status, 'complete');
});

test('agent queue self-chains only when runnable work remains or an invocation left active work unprocessed', () => {
  assert.equal(shouldContinueAgentQueue({ dueWorkRemains: true }), true);
  assert.equal(shouldContinueAgentQueue({ selectedRuns: 2, processedRuns: 1, budgetLow: true }), true);
  assert.equal(shouldContinueAgentQueue({ selectedRuns: 2, processedRuns: 1, capacityReached: true }), true);
  assert.equal(shouldContinueAgentQueue({ unselectedRunsRemain: true, madeProgress: true }), true);
  assert.equal(shouldContinueAgentQueue({ selectedRuns: 2, processedRuns: 2, budgetLow: true }), false);
  assert.equal(shouldContinueAgentQueue({ dueWorkRemains: false, selectedRuns: 1, processedRuns: 1 }), false);
});

test('agent queue wake runs locally once per event turn and delegates to QStash in serverless', async () => {
  const callbacks = [];
  const completed = [];
  let localPasses = 0;
  const localWake = createAgentQueueWaker({
    isServerless: false,
    processQueue: async () => { localPasses++; },
    schedule: callback => callbacks.push(callback),
    onError: error => completed.push(String(error))
  });
  const first = await localWake({});
  const coalesced = await localWake({});
  assert.equal(first.enqueued, true);
  assert.equal(first.mode, 'local');
  assert.equal(coalesced.coalesced, true);
  assert.equal(callbacks.length, 1);
  await callbacks[0]();
  assert.equal(localPasses, 1);
  assert.deepEqual(completed, []);

  let receivedRequest;
  const serverlessWake = createAgentQueueWaker({
    isServerless: true,
    enqueueContinuation: async req => { receivedRequest = req; return { enqueued: true, mode: 'qstash' }; }
  });
  const req = { url: '/api/agents/runs' };
  const delegated = await serverlessWake(req);
  assert.equal(receivedRequest, req);
  assert.equal(delegated.mode, 'qstash');
});

test('local agent queue wake immediately schedules another pass when the worker reports due work', async () => {
  const callbacks = [];
  let passes = 0;
  const wake = createAgentQueueWaker({
    processQueue: async () => ({ continuationSuggested: ++passes < 2 }),
    schedule: callback => callbacks.push(callback)
  });
  await wake({});
  await callbacks.shift()();
  assert.equal(passes, 1);
  assert.equal(callbacks.length, 1);
  await callbacks.shift()();
  assert.equal(passes, 2);
  assert.equal(callbacks.length, 0);
});

test('Python email research only attaches domain-matched contacts and preserves business enrichment details', () => {
  const result = mergePythonEmailResearch({
    email: '', emails: [], emailSources: {}, platform: 'Shopify', techStack: ['Klaviyo']
  }, {
    summary: 'Public research summary.',
    reason: 'Evidence found on the business website.',
    candidateContacts: [
      { email: 'hello@shop.example', url: 'https://shop.example/contact', domainMatch: true },
      { email: 'hello@unrelated.example', url: 'https://directory.example/result', domainMatch: false },
      { email: 'not-an-email', url: 'https://shop.example/about', domainMatch: true }
    ],
    sources: [{ url: 'https://shop.example/contact', title: 'Contact', kind: 'website', content: 'not persisted' }]
  });
  assert.equal(result.email, 'hello@shop.example');
  assert.deepEqual(result.emails, ['hello@shop.example']);
  assert.equal(result.emailSources['hello@shop.example'], 'https://shop.example/contact');
  assert.equal(result.aboutSummary, 'Public research summary.');
  assert.deepEqual(result.techStack, ['Klaviyo']);
  assert.deepEqual(result.emailResearch.candidateContacts.map(item => item.email), ['hello@shop.example']);
  assert.deepEqual(result.emailResearch.sources, [{ url: 'https://shop.example/contact', title: 'Contact', kind: 'website' }]);
});

test('mapGeminiError unwraps array-wrapped @google/genai API_KEY_INVALID errors instead of showing httpMeta', () => {
  const sdkError = Object.assign(
    new Error('400 API error occurred: {"httpMeta":{"response":{},"request":{}}}'),
    {
      status: 400,
      statusCode: 400,
      body: JSON.stringify([{
        error: {
          code: 400,
          message: 'API key not valid. Please pass a valid API key.',
          status: 'INVALID_ARGUMENT',
          details: [{ reason: 'API_KEY_INVALID' }]
        }
      }])
    }
  );
  const mapped = mapGeminiError(sdkError);
  assert.equal(mapped.status, 403);
  assert.match(mapped.message, /GEMINI_API_KEY/i);
  assert.doesNotMatch(mapped.message, /httpMeta|input size/i);
});

test('validateGeminiConnection reports missing key safely without exposing secrets', async () => {
  const result = await validateGeminiConnection({ apiKey: '   ' });
  assert.equal(result.configured, false);
  assert.equal(result.overallOk, false);
  assert.equal(result.hadSurroundingQuotes, false);
  assert.deepEqual(result.checks, []);
  assert.equal('apiKey' in result, false);
});

test('resolveGeminiApiKey prefers CUSTOM_GEMINI_API_KEY over GEMINI_API_KEY and strips quotes', () => {
  const prevCustom = process.env.CUSTOM_GEMINI_API_KEY;
  const prevDefault = process.env.GEMINI_API_KEY;
  try {
    process.env.GEMINI_API_KEY = 'default-key';
    process.env.CUSTOM_GEMINI_API_KEY = '"custom-override-key"';
    const resolved = resolveGeminiApiKey();
    assert.equal(resolved.source, 'CUSTOM_GEMINI_API_KEY');
    assert.equal(resolved.value, 'custom-override-key');
    assert.equal(resolved.hadSurroundingQuotes, true);

    delete process.env.CUSTOM_GEMINI_API_KEY;
    const fallback = resolveGeminiApiKey();
    assert.equal(fallback.source, 'GEMINI_API_KEY');
    assert.equal(fallback.value, 'default-key');
    assert.equal(fallback.hadSurroundingQuotes, false);
  } finally {
    if (prevCustom === undefined) delete process.env.CUSTOM_GEMINI_API_KEY;
    else process.env.CUSTOM_GEMINI_API_KEY = prevCustom;
    if (prevDefault === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevDefault;
  }
});

test('computeAgentStudioMetrics builds conversion funnel milestones from discovery to delivery and reply rates', () => {
  const data = computeAgentStudioMetrics({
    nowMs: Date.parse('2026-12-20T12:00:00.000Z'),
    leads: [
      { id: 'l1', name: 'Acme', website: 'https://acme.example', classification: 'interested', threads: [{ id: 't1' }] },
      { id: 'l2', name: 'Beta', website: 'https://beta.example', classification: 'bounced', threads: [{ id: 't2' }] },
      { id: 'l3', name: 'Gamma', website: 'https://gamma.example', classification: 'new', threads: [{ id: 't3' }] },
      { id: 'l4', name: 'Delta', website: 'https://delta.example', classification: 'new' },
      { id: 'l5', name: 'Epsilon', website: 'https://epsilon.example', classification: 'new' }
    ],
    runs: [
      { id: 'r1', status: 'complete', business: { id: 'l1', name: 'Acme', website: 'https://acme.example' }, created_at: '2026-12-20T10:00:00.000Z' },
      { id: 'r2', status: 'complete', business: { id: 'l2', name: 'Beta', website: 'https://beta.example' }, created_at: '2026-12-20T10:05:00.000Z' },
      { id: 'r3', status: 'complete', business: { id: 'l3', name: 'Gamma', website: 'https://gamma.example' }, created_at: '2026-12-20T10:10:00.000Z' },
      { id: 'r4', status: 'complete', business: { name: 'Zeta Custom', website: 'https://zeta.example' }, created_at: '2026-12-20T10:15:00.000Z' },
      { id: 'r5', status: 'failed', business: { id: 'l4', name: 'Delta', website: 'https://delta.example' }, created_at: '2026-12-20T10:20:00.000Z' }
    ],
    drafts: [
      { id: 'd1', run_id: 'r1', status: 'sent' },
      { id: 'd2', run_id: 'r2', status: 'sent' },
      { id: 'd3', run_id: 'r3', status: 'sent' },
      { id: 'd4', run_id: 'r4', status: 'pending_review' }
    ]
  });

  // Summary delivery & positive reply rates
  assert.equal(data.summary.sentCount, 3);
  assert.equal(data.summary.bouncedCount, 1);
  assert.equal(data.summary.deliveredCount, 2);
  assert.equal(data.summary.deliveryRate, 66.7);
  assert.equal(data.summary.interestedCount, 1);
  assert.equal(data.summary.interestedRate, 33.3);
  assert.equal(data.summary.positiveReplyShare, 100);

  // Full pipeline scope deduplicates shared businesses and adds standalone run business (5 leads + Zeta = 6)
  const p = data.funnel.scopes.pipeline;
  assert.deepEqual(p.stages.map(s => [s.key, s.count]), [
    ['discovered', 6],
    ['analyzed', 4],
    ['drafts', 4],
    ['delivered', 2],
    ['replied', 1],
    ['interested', 1]
  ]);
  assert.equal(p.deliveryRate, 66.7);
  assert.equal(p.replyRate, 50);
  assert.equal(p.stages[1].conversionFromPrev, 66.7);
  assert.equal(p.stages[1].dropOffCount, 2);

  // Agent runs cohort scope
  const a = data.funnel.scopes.agentRuns;
  assert.deepEqual(a.stages.map(s => [s.key, s.count]), [
    ['discovered', 5],
    ['analyzed', 4],
    ['drafts', 4],
    ['delivered', 2],
    ['replied', 1],
    ['interested', 1]
  ]);

  // Empty dataset handles zero denominators without NaN
  const empty = computeAgentStudioMetrics({});
  assert.equal(empty.summary.deliveryRate, null);
  assert.equal(empty.funnel.scopes.pipeline.stages[0].count, 0);
  assert.equal(empty.funnel.scopes.pipeline.stages[1].conversionFromPrev, null);
});

test('resolveSenderIdentity and applySenderIdentityToText replace [Your Name] and add company/business name cleanly', () => {
  const id = resolveSenderIdentity({
    settings: { senderName: '', senderCompany: 'Apex Digital Studio', senderService: 'Shopify CRO' },
    account: { name: 'Ayoola Adebisi' }
  });
  assert.equal(id.name, 'Ayoola Adebisi');
  assert.equal(id.company, 'Apex Digital Studio');
  assert.equal(id.service, 'Shopify CRO');

  // Replaces [Your Name] and appends business/company name below sign-off
  const replaced = applySenderIdentityToText('Hi team,\n\nI saw 30 scripts on your homepage.\n\nBest,\n[Your Name]', id);
  assert.equal(replaced, 'Hi team,\n\nI saw 30 scripts on your homepage.\n\nBest,\nAyoola Adebisi\nApex Digital Studio');
  assert.ok(!/\[your name\]/i.test(replaced));

  // Replaces explicit company/business placeholders without duplicating company at the end
  const withCompanyPlaceholder = applySenderIdentityToText('Hi from [Your Company Name],\n\nQuick note.\n\nBest,\n[Your Name]\n[Business Name]', id);
  assert.equal(withCompanyPlaceholder, 'Hi from Apex Digital Studio,\n\nQuick note.\n\nBest,\nAyoola Adebisi\nApex Digital Studio');

  // Handles bare sign-off with no name line
  const bareSignoff = applySenderIdentityToText('Quick note about speed.\n\nBest regards,', id);
  assert.equal(bareSignoff, 'Quick note about speed.\n\nBest regards,\nAyoola Adebisi\nApex Digital Studio');

  // Strips empty company cleanly without orphaned connectors
  const noCompany = resolveSenderIdentity({ settings: { senderName: 'Ayoola Adebisi' }, account: {} });
  const cleaned = applySenderIdentityToText('Hi, I am [Your Name] at [Your Company].\n\nBest,\n[Your Name]', noCompany);
  assert.equal(cleaned, 'Hi, I am Ayoola Adebisi.\n\nBest,\nAyoola Adebisi');

  // Hydrates nested draft object safely
  const hydrated = applySenderIdentityToDraft({ outreach_drafts: { recipient: 'a@b.com', subject: 'Note from [Your Company]', body: 'Best,\n[Your Name]' } }, id);
  assert.equal(hydrated.outreach_drafts.subject, 'Note from Apex Digital Studio');
  assert.equal(hydrated.outreach_drafts.body, 'Best,\nAyoola Adebisi\nApex Digital Studio');
  assert.equal(hydrated.outreach_drafts.recipient, 'a@b.com');
});

test('writeAgentRunCsv exports summary, steps, opportunities, email, and activity with safe CSV escaping', () => {
  const csv = writeAgentRunCsv({
    run: {
      id: 'run-123',
      status: 'complete',
      created_at: '2026-12-20T00:00:00Z',
      completed_at: '2026-12-20T00:05:00Z',
      business: { name: 'The RMB Shop', website: 'https://rmb.example', city: 'Phoenix', industry: 'Retail' }
    },
    agents: { business_research: { label: 'Business Research' } },
    tasks: [
      { task_key: 'business_research', agent_key: 'business_research', status: 'complete', updated_at: '2026-12-20T00:01:00Z', output: { summary: 'Found "13" sources, great fit' } }
    ],
    opportunities: [
      { opportunity: { title: 'Script optimization', problem: '30 external scripts', solution: 'Defer non-critical JS', priority: 'high' } }
    ],
    draft: { status: 'sent', recipient: 'long@rmb.example', subject: '=SUM(1,2) Quick note', body: 'Line 1\nBest,\nAyoola Adebisi\nApex Digital Studio' },
    activity: [
      { event_type: 'run_completed', message: 'All 7 steps done', created_at: '2026-12-20T00:05:00Z' }
    ]
  });

  assert.match(csv, /^record_type,business_name,business_website,/);
  assert.ok(csv.includes('summary,The RMB Shop,'));
  assert.ok(csv.includes('step,The RMB Shop,'));
  assert.ok(csv.includes('opportunity,The RMB Shop,'));
  assert.ok(csv.includes('email,The RMB Shop,'));
  assert.ok(csv.includes('activity,The RMB Shop,'));
  // Escapes inner double quotes and neutralizes leading '=' formula injection
  assert.ok(csv.includes('"Found ""13"" sources, great fit"'));
  assert.ok(csv.includes("'=SUM(1,2) Quick note"));
  assert.ok(csv.includes('Apex Digital Studio'));
});

test('semantic lead matcher ranks text and multimodal queries via cosine similarity and caches lead embeddings', async () => {
  assert.equal(EMBEDDING_MODEL, 'gemini-embedding-2');
  assert.equal(Math.round(cosineSimilarity([1, 0, 0], [1, 0, 0]) * 100), 100);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  assert.equal(cosineSimilarity([], [1]), 0);

  const summary = buildLeadEmbeddingText({
    id: 'lead-a',
    name: 'Glow Skin Co',
    industry: 'Skincare',
    city: 'Austin',
    platform: 'Shopify',
    tagNames: ['High Priority'],
    auditReport: { overallScore: 54 }
  });
  assert.match(summary, /Glow Skin Co/);
  assert.match(summary, /Shopify/);
  assert.match(summary, /High Priority/);
  assert.match(summary, /54\/100/);

  await assert.rejects(() => rankLeadsBySemanticMatch({ query: '   ', leads: [{ id: '1', name: 'A' }] }), /Enter a search description/);

  const calls = [];
  const fakeClient = {
    models: {
      async embedContent({ model, contents }) {
        calls.push({ model, content: contents[0] });
        const input = contents[0];
        if (typeof input === 'object' && input.parts) {
          // Multimodal query vector favors skincare/ecommerce
          return { embeddings: [{ values: [0.95, 0.25, 0.05] }] };
        }
        const text = String(input || '');
        if (/Glow Skin/i.test(text)) return { embeddings: [{ values: [0.92, 0.3, 0.05] }] };
        if (/Peak Dental/i.test(text)) return { embeddings: [{ values: [0.05, 0.1, 0.98] }] };
        return { embeddings: [{ values: [0.6, 0.6, 0.2] }] };
      }
    }
  };

  const leads = [
    { id: 'sem-1', name: 'Peak Dental Studio', industry: 'Dentist', city: 'Dallas' },
    { id: 'sem-2', name: 'Glow Skin Co', industry: 'Skincare Ecommerce', platform: 'Shopify', city: 'Austin' },
    { id: 'sem-3', name: 'Urban Boutique', industry: 'Retail', city: 'Miami' }
  ];
  const png1px = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=';
  const first = await rankLeadsBySemanticMatch({
    query: 'Shopify skincare brand',
    imageDataUrl: png1px,
    leads,
    embedClient: fakeClient
  });

  assert.equal(first.model, 'gemini-embedding-2');
  assert.equal(first.totalCompared, 3);
  assert.equal(first.matches[0].id, 'sem-2');
  assert.equal(first.matches[2].id, 'sem-1');
  assert.ok(first.matches[0].scorePct > first.matches[2].scorePct);
  assert.ok(calls.every(c => c.model === 'gemini-embedding-2'));
  assert.ok(calls[0].content.parts.some(p => p.inlineData?.mimeType === 'image/png'));

  const callsAfterFirst = calls.length;
  const second = await rankLeadsBySemanticMatch({
    query: 'Shopify skincare brand',
    imageDataUrl: png1px,
    leads,
    embedClient: fakeClient
  });
  assert.equal(second.cachedCount, 3);
  // Only the query vector should be re-embedded on second run
  assert.equal(calls.length - callsAfterFirst, 1);
});

test('HTTP 403 stops audit attempts without inventing score or approving outreach',async()=>{
  const {fetchWebsiteEmails}=await import('../server.mjs');
  const {shouldFinalizeUnavailableAudit,unavailableWebsiteAudit}=await import('../agents/specialist-agents.mjs');
  let calls=0;
  const homepage='https://promo.fixture.example/offer';
  let failure;
  try { await fetchWebsiteEmails(homepage,{lookupFn:async()=>[{address:'93.184.216.34',family:4}],fetchFn:async()=>{calls++;return new Response('Forbidden',{status:403,headers:{'content-type':'text/html'}})}}); }
  catch(e){failure=e}
  assert.equal(calls,1);
  assert.equal(failure.code,'WEBSITE_AUDIT_BLOCKED');assert.equal(failure.httpStatus,403);
  assert.equal(shouldFinalizeUnavailableAudit(failure,{attempts:1,max_attempts:3}),true);
  const partial=unavailableWebsiteAudit(homepage,failure);
  assert.equal(partial.report.auditReport,null);
  assert.equal(partial.report.httpStatus,403);
  assert.deepEqual(partial.sources,[]);
  assert.equal(shouldFinalizeUnavailableAudit({code:'WEBSITE_AUDIT_UNREACHABLE'},{attempts:1,max_attempts:3}),false);
  assert.equal(shouldFinalizeUnavailableAudit({code:'WEBSITE_AUDIT_UNREACHABLE'},{attempts:3,max_attempts:3}),true);
  assert.equal(shouldFinalizeUnavailableAudit({code:'UNRELATED_ERROR'},{attempts:3,max_attempts:3}),false);
  const qa=await createEvidenceQaAgent()({context:{results:{website_audit:partial,business_research:{sources:[{url:'https://fixture.example'}],findings:[{title:'Recorded finding'}]},outreach:{draft:null}}}});
  assert.equal(qa.status,'needs_review');assert.ok(qa.problems.some(x=>x.includes('Website audit unavailable')));
});
test('partial website audit preserves research evidence and completes pipeline with partial flag',async()=>{
  const {unavailableWebsiteAudit}=await import('../agents/specialist-agents.mjs');
  const {run,tasks}=planBusinessInvestigation({runId:'run-1',userId:'user-1',business:{name:'Fixture',website:'https://fixture.example'}});
  const repo=memoryRepository(run,tasks);
  const partial=unavailableWebsiteAudit('https://fixture.example',{httpStatus:403});
  const registry={business_research:async()=>({sources:[{url:'https://fixture.example',title:'Fixture'}],findings:[{summary:'Public record'}]}),website_audit:async()=>partial,marketing_intelligence:async()=>({partial:true,gaps:[]}),competitor_intelligence:async()=>({sources:[]}),business_strategy:async()=>({partial:true,opportunities:[]}),outreach:async()=>({partial:true,draft:null}),quality_assurance:createEvidenceQaAgent()};
  for(let i=0;i<8&&repo.run.status!=='complete';i++) await advanceAgentRun({runId:run.id,repository:repo,registry});
  assert.equal(repo.run.status,'complete');assert.equal(repo.run.progress.partial,true);
  assert.equal(repo.tasks.find(x=>x.task_key==='business_research').output.sources.length,1);
  assert.equal(repo.tasks.find(x=>x.task_key==='outreach').output.draft,null);
  assert.equal(repo.tasks.find(x=>x.task_key==='quality_assurance').output.status,'needs_review');
});

test('checkpoint yields preserve failure allowance and recover an existing exhausted resumable task',async()=>{
  const now=Date.now();
  const repo=memoryRepository(minimalRun(),[{...task('t1','crawl',0),status:'retrying',checkpoint:{cursor:1},attempts:3,max_attempts:3}]);
  const original=repo.claimTask.bind(repo);repo.claimTask=async(id,lease)=>repo.tasks.find(t=>t.id===id).attempts>=repo.tasks.find(t=>t.id===id).max_attempts?null:original(id,lease);
  let n=1;
  const registry={crawl:async()=>++n<7?({__checkpoint:true,checkpoint:{cursor:n},availableAt:new Date(now).toISOString()}):({summary:'done'})};
  for(let i=0;i<8 && repo.run.status!=='complete';i++) await advanceAgentRun({runId:'run-1',repository:repo,registry,clock:()=>now});
  assert.equal(repo.run.status,'complete');assert.equal(repo.tasks[0].attempts,3);
});
test('unchanged checkpoints eventually consume failure attempts and stop',async()=>{
  let clock=Date.now();
  const repo=memoryRepository(minimalRun(),[task('t1','crawl',0)]);
  const registry={crawl:async()=>({__checkpoint:true,checkpoint:{cursor:1},availableAt:new Date(clock).toISOString()})};
  for(let i=0;i<15 && repo.run.status!=='failed';i++){await advanceAgentRun({runId:'run-1',repository:repo,registry,clock:()=>clock,forceDue:true});clock+=120000;}
  assert.equal(repo.run.status,'failed');assert.match(repo.tasks[0].last_error,/without progress/);
});
