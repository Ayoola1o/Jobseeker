import assert from 'node:assert/strict';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import dns from 'node:dns/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';

test('enrichment calls the worker for missing contacts without forwarding AI keys', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'jobhunta-enrich-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const sessionSecret = 'integration-fixture-session-secret-only';
  Object.assign(process.env, {
    VERCEL: '1',
    TMP: scratch,
    TEMP: scratch,
    TMPDIR: scratch,
    SUPABASE_URL: 'http://unused.invalid',
    SESSION_SECRET: sessionSecret,
    PYTHON_WORKER_URL: 'http://127.0.0.1:8001',
    PYTHON_WORKER_TOKEN: 'fixture-worker-token',
    GEMINI_API_KEY: 'fixture-gemini-key',
    TAVILY_API_KEY: 'fixture-tavily-key'
  });
  const website = 'https://93.184.216.34/';
  const deepPage = website + 'locations/north';
  let deepFixtureEnabled = false;
  const deepRequests = [];
  const httpsRequest = https.request;
  const resolveMx = dns.resolveMx;
  https.request = (url, options, callback) => {
    assert.equal(url.origin + '/', website);
    const path = url.pathname;
    deepRequests.push(path);
    let status = 200;
    let type = 'text/html';
    let body = '';
    if (path === '/robots.txt') {
      type = 'text/plain';
      body = 'User-agent: *\nDisallow:';
    } else if (path === '/') {
      body = '<html><body><a href="/locations">Our locations</a></body></html>';
    } else if (path === '/locations') {
      body = '<html><body><a href="/locations/north">North branch</a></body></html>';
    } else if (deepFixtureEnabled && path === '/locations/north') {
      body = '<html><body><a href="mailto:hello@branch.example.test">Email our office</a></body></html>';
    } else {
      status = 404;
    }
    const request = new EventEmitter();
    request.end = () => queueMicrotask(() => {
      const stream = Readable.from([Buffer.from(body)]);
      stream.statusCode = status;
      stream.headers = { 'content-type': type };
      callback(stream);
    });
    return request;
  };
  dns.resolveMx = async () => [{ exchange: 'mail.branch.example.test', priority: 10 }];
  syncBuiltinESMExports();
  t.after(() => {
    https.request = httpsRequest;
    dns.resolveMx = resolveMx;
    syncBuiltinESMExports();
  });
  const { server } = await import('../server.mjs');
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));

  const localFetch = globalThis.fetch;
  const unavailable = 'https://93.184.216.35/';
  let workerRequest;
  const auditPaths = [];
  const scannedPaths = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const target = new URL(url);
    if (target.href === unavailable) throw new TypeError('fixture website connection failed');
    if (target.origin === new URL(website).origin) {
      if (options.headers['User-Agent'].includes('JobhuntaAuditor')) {
        auditPaths.push({ path: target.pathname, redirect: options.redirect });
        if (target.pathname === '/robots.txt') {
          return new Response(null, { status: 302, headers: { Location: '/robots-rules.txt' } });
        }
      } else {
        scannedPaths.push(target.pathname);
      }
      const html = target.pathname === '/'
        ? '<html><head><title>Fixture Business</title></head><body><footer><a href="/where-to-find-us">Contact Us</a><a href="/our-company">About Us</a></footer></body></html>'
        : '<html><body>Public business information</body></html>';
      return new Response(html, {
        headers: { 'Content-Type': 'text/html' }
      });
    }
    if (target.href === 'http://127.0.0.1:8001/v1/research') {
      workerRequest = options;
      return Response.json({
        sources: [{ url: website, title: 'Fixture Business', kind: 'website' }],
        candidateContacts: []
      });
    }
    throw new Error('Unexpected fixture request host: ' + target.hostname);
  });

  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', createHash('sha256').update(sessionSecret).digest(), iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify({ id: 'fixture-user', email: 'fixture@example.test' })),
    cipher.final()
  ]);
  const session = [iv, cipher.getAuthTag(), encrypted].map(part => part.toString('base64url')).join('.');
  await t.test('lead saves reject a stale workspace identity', async () => {
    for (const route of ['/api/leads/sync', '/api/leads/enrichment']) {
      const reply = await localFetch(`http://127.0.0.1:${server.address().port}${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: 'jobhunta_user=' + session },
        body: JSON.stringify({ userId: 'previous-fixture-user', leads: [] })
      });
      assert.equal(reply.status, 409);
    }
  });
  await t.test('an unreachable website returns a retryable scan outcome without a gateway error', async () => {
    const reply = await localFetch(`http://127.0.0.1:${server.address().port}/api/enrich`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: 'jobhunta_user=' + session },
      body: JSON.stringify({ website: unavailable })
    });
    assert.equal(reply.status, 200);
    assert.deepEqual(await reply.json(), {
      websiteScanStatus: 'unavailable',
      websiteScanError: 'Could not reach the business website.'
    });
    assert.equal(workerRequest, undefined);
  });
  const reply = await localFetch(`http://127.0.0.1:${server.address().port}/api/enrich`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: 'jobhunta_user=' + session },
    body: JSON.stringify({ website, business: { name: 'Fixture Business' } })
  });

  assert.equal(reply.status, 200);
  const enrichment = await reply.json();
  assert.equal(enrichment.emailResearch?.sources[0]?.url, website);
  assert.equal(enrichment.emailResearchError, undefined);
  assert.deepEqual(scannedPaths.slice(0, 3), ['/', '/where-to-find-us', '/our-company']);
  assert.ok(auditPaths.some(probe => probe.path === '/robots-rules.txt'));
  assert.ok(auditPaths.every(probe => probe.redirect === 'manual'));
  assert.equal(workerRequest.method, 'POST');
  assert.equal(workerRequest.headers.Authorization, 'Bearer fixture-worker-token');
  const request = JSON.parse(workerRequest.body);
  assert.equal(request.contacts_only, true);
  assert.equal(request.business.website, website);
  assert.equal('gemini_api_key' in request, false);
  assert.equal('tavily_api_key' in request, false);
  await t.test('a contact found two links deep is returned with its source and accepted by business enrichment sync', async () => {
    deepFixtureEnabled = true;
    workerRequest = undefined;
    const headers = { 'Content-Type': 'application/json', Cookie: 'jobhunta_user=' + session };
    const origin = `http://127.0.0.1:${server.address().port}`;
    const scan = await localFetch(origin + '/api/enrich', {
      method: 'POST', headers, body: JSON.stringify({ website, deepCrawl: true })
    });
    assert.equal(scan.status, 200);
    const found = await scan.json();
    assert.ok(deepRequests.includes('/locations/north'));
    assert.equal(found.email, 'hello@branch.example.test');
    assert.equal(found.emailSources[found.email], deepPage);
    assert.ok(found.crawledPages.includes(deepPage));
    assert.equal(workerRequest, undefined);
    const saved = await localFetch(origin + '/api/leads/enrichment', {
      method: 'POST', headers, body: JSON.stringify({
        userId: 'fixture-user',
        leads: [{ id: 'branch-lead', lead: { id: 'branch-lead', name: 'Fixture Business', website }, enrichment: found }]
      })
    });
    assert.deepEqual(await saved.json(), { ok: true, updated: 1 });
  });
});
