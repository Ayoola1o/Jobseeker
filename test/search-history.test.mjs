import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('discovery history includes empty searches and is scoped to the signed-in account', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'jobhunta-history-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  Object.assign(process.env, {
    VERCEL: '1',
    TMP: scratch,
    TEMP: scratch,
    TMPDIR: scratch,
    SUPABASE_URL: 'http://unused.invalid',
    SESSION_SECRET: 'search-history-fixture-session-secret',
    TELEGRAM_BOT_TOKEN: '',
    SLACK_WEBHOOK_URL: '',
    SLACK_ACTIVITY_WEBHOOK_URL: ''
  });
  const localFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async input => {
    const host = new URL(input).hostname;
    if (host.endsWith('bing.com')) return new Response('<html></html>');
    if (['overpass-api.de', 'overpass.private.coffee'].includes(host)) return Response.json({ elements: [] });
    return new Response(null, { status: 503 });
  });
  const { server } = await import('../server.mjs');
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = (path, data, cookie = '') => localFetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(data)
  });
  const signup = async id => {
    const response = await post('/api/auth/signup', {
      name: 'Search History Fixture', email: id + '@example.test', password: 'fixture-password-2026'
    });
    assert.equal(response.status, 200);
    return { id: (await response.json()).user.id, cookie: response.headers.getSetCookie().map(item => item.split(';')[0]).join('; ') };
  };
  const owner = await signup('history-owner');
  const other = await signup('history-other');
  const search = await post('/api/search', {
    industry: 'Beauty and Skincare', country: 'United States', state: 'California', userId: other.id
  }, owner.cookie);
  assert.equal(search.status, 200);
  assert.deepEqual(await search.json(), []);
  const get = cookie => localFetch(base + '/api/search/history?userId=' + owner.id, { headers: { Cookie: cookie } });
  const { history } = await (await get(owner.cookie)).json();
  assert.equal(history.length, 1);
  assert.equal(history[0].industry, 'Beauty and Skincare');
  assert.equal(history[0].state, 'California');
  assert.equal(history[0].status, 'completed');
  assert.equal('user_id' in history[0], false);
  assert.deepEqual(await (await get(other.cookie)).json(), { history: [] });
  assert.equal((await get('')).status, 401);
});
