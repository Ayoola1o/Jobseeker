import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('a closed tab leaves a job that resumes by stage, saves for its owner and stops at the tier limit', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'jobhunta-background-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  Object.assign(process.env, {
    VERCEL: '1', TMP: scratch, TEMP: scratch, TMPDIR: scratch,
    SUPABASE_URL: 'http://unused.invalid', SESSION_SECRET: 'background-search-test-session-secret',
    QSTASH_TOKEN: 'fixture-token', CRON_SECRET: 'fixture-cron', AGENT_WORKER_URL: 'https://worker.example'
  });
  const localFetch = globalThis.fetch;
  const publications = [];
  const mapCoordinates = [];
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    if (url.hostname.endsWith('.upstash.io')) {
      publications.push({ path: url.pathname, body: JSON.parse(options.body) });
      return Response.json({ messageId: 'fixture-message' });
    }
    if (url.hostname === 'nominatim.openstreetmap.org') {
      return Response.json([{ lat: '36.77826', lon: '-119.41793' }]);
    }
    if (url.pathname === '/maps/overlaybfpr') mapCoordinates.push(url.searchParams.get('cp'));
    return new Response(null, { status: 503 });
  });
  const { server, processBackgroundDiscoveryRun, buildScrapeStagePlan } = await import('../server.mjs');
  const [mapStage] = buildScrapeStagePlan({ cleanIndustry: 'Skincare', cleanCity: 'California' });
  await mapStage.run({ emitBusinesses: async () => {}, isStopped: () => false });
  assert.ok(mapCoordinates.length > 0);
  assert.ok(mapCoordinates.every(value => value === '36.7783~-119.4179'));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = (path, data, cookie = '') => localFetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(data)
  });
  const signup = async email => {
    const response = await post('/api/auth/signup', { email, name: 'Test Workspace', password: 'fixture-password' });
    assert.equal(response.status, 200);
    return response.headers.getSetCookie().map(item => item.split(';')[0]).join('; ');
  };
  const owner = await signup('background-owner@example.test');
  const other = await signup('background-other@example.test');
  const queued = await post('/api/search/background', { industry: 'Skincare', city: 'California' }, owner);
  assert.equal(queued.status, 202);
  const run = await queued.json();
  assert.equal(run.scheduled, true);
  assert.equal(publications[0].body.runId, run.id);
  assert.match(publications[0].path, /\/api\/cron\/background-discovery$/);
  // The client has consumed the response and makes no continuation requests.
  const items = (start, n) => Array.from({ length: n }, (_, i) => ({
    id: 'fixture-' + (start + i), name: 'Skincare ' + (start + i),
    website: 'https://brand-' + (start + i) + '.example', city: 'California'
  }));
  const visited = [];
  const first = items(0, 25);
  first[0] = { ...first[0], website: '', source: 'https://maps.example/listing/one' };
  first[1] = { ...first[1], website: '', source: 'https://maps.example/listing/two' };
  const customStages = [
    { id: 'first', label: 'First batch', run: async ({ emitBusinesses }) => {
      visited.push('first');
      await emitBusinesses(first);
    } },
    { id: 'second', label: 'Second batch', run: async ({ emitBusinesses }) => {
      visited.push('second');
      await emitBusinesses([
        ...first.map(item => ({ ...item, id: 'other-provider-' + item.id })),
        ...items(25, 30)
      ]);
    } },
    { id: 'third', label: 'Third batch', run: async () => { visited.push('third'); } }
  ];
  const workers = await Promise.all([
    processBackgroundDiscoveryRun(run.id, { customStages }),
    processBackgroundDiscoveryRun(run.id, { customStages })
  ]);
  assert.deepEqual(visited, ['first']);
  assert.equal(workers.filter(Boolean).length, 1);
  assert.equal(workers.find(Boolean).status, 'queued');
  assert.equal((await processBackgroundDiscoveryRun(run.id, { customStages })).status, 'limited');
  assert.equal(await processBackgroundDiscoveryRun(run.id, { customStages }), null);
  assert.deepEqual(visited, ['first', 'second']);
  const read = (path, cookie) => localFetch(base + path, { headers: { Cookie: cookie } }).then(response => response.json());
  const saved = (await read('/api/status', owner)).leads;
  assert.equal(saved.length, 50);
  assert.equal(new Set(saved.map(lead => lead.id)).size, 50);
  assert.equal(saved.filter(lead => !lead.website).length, 2);
  assert.equal(new Set(saved.map(lead => lead.website).filter(Boolean)).size, 48);
  assert.deepEqual((await read('/api/status', other)).leads, []);
  assert.deepEqual((await read('/api/search/history', other)).history, []);
  const [history] = (await read('/api/search/history', owner)).history;
  assert.equal(history.status, 'limited');
  assert.equal(history.savedCount, 50);
  const second = await post('/api/search/background', { industry: 'Skincare', city: 'California' }, owner);
  assert.equal(second.status, 429);
});
