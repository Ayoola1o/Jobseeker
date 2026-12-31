import test from 'node:test';
import assert from 'node:assert/strict';
import { validSlackWebhook, publicSlackConfig, normalizeSlackConfig, buildSlackErrorPayload,
  buildSlackOutagePayload, buildSlackTestPayload, claimSlackAlert, sendSlackWebhook,
  buildSlackActivityPayload, recordSlackActivity, claimSlackActivity, acknowledgeSlackActivity, normalizeSlackSeverity,
  withSlackAlertScope, trackSlackAlert, flushSlackAlerts } from '../slack-alerts.mjs';
import { createDefaultOpsState, normalizeOpsState, classifyTelegramErrorThreat } from '../ops-guardrails.mjs';
const url = 'https://hooks.slack.com/services/FAKE_TEAM/FAKE_APP/FAKE_SECRET';
const env = { SLACK_WEBHOOK_URL: url };
test('Slack is disabled by default; old ops state migrates without leaking webhook', () => {
  const state = createDefaultOpsState();
  assert.equal(state.opsConfig.slack.enabled, false);
  delete state.opsConfig.slack;
  normalizeOpsState(state);
  assert.equal(publicSlackConfig(state.opsConfig.slack, env).ready, true);
  assert.equal(JSON.stringify(publicSlackConfig({ webhookUrl: url }, env)).includes(url), false);
  assert.equal(normalizeSlackConfig(null).enabled, false);
});
test('Slack webhook validates strict destination and disallows arbitrary URLs', () => {
  assert.equal(validSlackWebhook(url), url);
  for (const v of ['', 'http://hooks.slack.com/services/A/B/C', 'https://hooks.slack.com.evil.org/services/A/B/C', 'https://hooks.slack.com@evil.org/services/A/B/C', 'https://hooks.slack.com/services/A/B/C?x=1', 'https://localhost/services/A/B/C']) {
    assert.equal(validSlackWebhook(v), '');
  }
});
test('error alert exposes useful log reference only, not raw errors or user data', () => {
  const event = { source: 'server', severity: 'critical', status: 503, method: 'POST',
    route: '/api/analyze/user@example.com?password=hunter2',
    message: 'Database connection refused | ' + url + ' user@example.com <!channel>',
    stack: 'PRIVATE_STACK', userEmail: 'user@example.com', userId: 'PRIVATE_USER',
    id: 'f4cbb3d1-9022-4f9a-b002-bbeb0ab230bd' };
  const payload = buildSlackErrorPayload(event, classifyTelegramErrorThreat(event));
  const serialized = JSON.stringify(payload);
  for (const v of [url, 'user@example.com', 'hunter2', 'PRIVATE_STACK', 'PRIVATE_USER', '<!channel>']) assert.equal(serialized.includes(v), false);
  assert.match(payload.text, /Database failure/);
  assert.match(payload.text, /POST \/api\/analyze/);
  assert.match(payload.text, /HTTP status: 503/);
  assert.match(payload.text, new RegExp(event.id));
  assert.equal(payload.blocks[1].text.type, 'plain_text');
  assert.match(buildSlackOutagePayload({ service: 'Python Research Worker', detail: url }).text, /Python Research Worker/);
  assert.equal(JSON.stringify(buildSlackOutagePayload({ detail: url })).includes(url), false);
  assert.match(buildSlackTestPayload().text, /simulated error/);
});
test('automatic Slack alerts respect independent switch, severity, threat bypass, cooldown and rate guard', () => {
  const state = createDefaultOpsState();
  const event = { source: 'server', severity: 'warn', route: '/api/analyze', dedupeKey: 'one' };
  assert.equal(claimSlackAlert(state, { event, env, now: 1000 }), false);
  state.opsConfig.slack.enabled = true;
  assert.equal(state.opsConfig.slack.minErrorSeverity, 'warn');
  state.opsConfig.slack.minErrorSeverity = 'error';
  assert.equal(claimSlackAlert(state, { event, env, now: 1000 }), false);
  assert.equal(claimSlackAlert(state, { event, threat: { immediate: true }, env, now: 1000 }), true);
  assert.equal(claimSlackAlert(state, { event, threat: { immediate: true }, env, now: 2000 }), false);
  assert.equal(claimSlackAlert(state, { event: { severity: 'critical', dedupeKey: 'two' }, env, now: 1500 }), false);
  assert.equal(claimSlackAlert(state, { event: { severity: 'critical', dedupeKey: 'two' }, env, now: 3000 }), true);
  assert.equal(claimSlackAlert(state, { event, threat: { immediate: true }, env, now: 122000 }), true);
  state.opsConfig.slack.outageAlertsEnabled = false;
  assert.equal(claimSlackAlert(state, { kind: 'outage', event: { service: 'Python Research Worker' }, env, now: 124000 }), false);
  state.opsConfig.slack.outageAlertsEnabled = true;
  assert.equal(claimSlackAlert(state, { kind: 'outage', event: { service: 'Python Research Worker' }, env, now: 124000 }), true);
  assert.equal(claimSlackAlert(state, { event: { severity: 'critical', dedupeKey: 'three' }, env: {}, now: 126000 }), false);
});
test('Slack delivery uses mocked transport and never exposes URL on errors', async () => {
  const payload = buildSlackTestPayload();
  let requests = 0;
  const result = await sendSlackWebhook({ webhookUrl: url, payload, fetchFn: async (dest, args) => {
    requests++;
    assert.equal(dest, url);
    assert.equal(args.redirect, 'error');
    assert.equal(args.method, 'POST');
    assert.deepEqual(JSON.parse(args.body), payload);
    return new Response('ok', { status: 200 });
  } });
  assert.deepEqual(result, { ok: true });
  assert.equal(requests, 1);
  const fail = await sendSlackWebhook({ webhookUrl: url, payload, fetchFn: async () => { throw new Error(url); } });
  assert.equal(fail.ok, false);
  assert.equal(fail.error.includes(url), false);
  const rejected = await sendSlackWebhook({ webhookUrl: url, payload, fetchFn: async () => new Response(url, { status: 403 }) });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.error.includes(url), false);
  assert.equal((await sendSlackWebhook({ webhookUrl: 'https://example.com', payload, fetchFn: async () => { assert.fail('Network must not be used'); } })).ok, false);
});
test('request scope drains queued notification before a response', async () => {
  let finished = false;
  await withSlackAlertScope(async () => {
    trackSlackAlert(new Promise(resolve => setTimeout(() => { finished = true; resolve(); }, 10)));
    await flushSlackAlerts();
    assert.equal(finished, true);
  });
});

test('warning and higher levels relay by default, including normalized fatal', () => {
  const state = createDefaultOpsState();
  state.opsConfig.slack.enabled = true;
  assert.equal(normalizeSlackSeverity('WARNING'), 'warn');
  assert.equal(normalizeSlackSeverity('fatal'), 'critical');
  for (const [index, severity] of ['info', 'warning', 'error', 'critical', 'fatal'].entries()) {
    assert.equal(claimSlackAlert(state, {event:{severity,dedupeKey:'event'+index},env,now:1000+index*2000}), index > 0);
  }
});
test('activity is independent, batches safe counts and retains new counts after delivery', () => {
  const state = createDefaultOpsState();
  const activityEnv = { ...env, SLACK_ACTIVITY_WEBHOOK_URL: 'https://hooks.slack.com/services/FAKE_TEAM/ACTIVITY/FAKE_SECRET' };
  assert.equal(recordSlackActivity(state,'results',12,activityEnv),false);
  state.opsConfig.slack.activityEnabled = true;
  assert.equal(publicSlackConfig(state.opsConfig.slack, {...env, SLACK_ACTIVITY_WEBHOOK_URL:url}).activityReady,false);
  assert.equal(recordSlackActivity(state,'results',12,activityEnv),true);
  assert.equal(recordSlackActivity(state,'signups',1,activityEnv),true);
  assert.equal(recordSlackActivity(state,'private@example.com',99,activityEnv),false);
  const snapshot = claimSlackActivity(state,1000,activityEnv);
  assert.deepEqual(snapshot,{signups:1,results:12});
  assert.equal(claimSlackActivity(state,2000,activityEnv),null);
  recordSlackActivity(state,'results',4,activityEnv);
  acknowledgeSlackActivity(state,snapshot);
  assert.deepEqual(claimSlackActivity(state,61000,activityEnv),{results:4});
  const payload = buildSlackActivityPayload({...snapshot,email:'private@example.com',userId:'private-id'});
  assert.match(payload.text,/Lead results granted: 12/);
  assert.doesNotMatch(payload.text,/private/);
  assert.match(buildSlackActivityPayload({signups:1},{test:true}).text,/Simulated activity only/);
});
