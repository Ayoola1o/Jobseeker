import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';

const scope = new AsyncLocalStorage();
export const DEFAULT_SLACK_CONFIG = Object.freeze({
  enabled: false, errorAlertsEnabled: true, outageAlertsEnabled: true,
  minErrorSeverity: 'warn', errorCooldownSec: 120,
  activityEnabled: false, activityLastDeliveryOk: null, activityLastDeliveryAt: null, activityLastDeliveryError: '',
  lastDeliveryOk: null, lastDeliveryAt: null, lastDeliveryError: ''
});

export function normalizeSlackConfig(saved = {}) {
  if (!saved || typeof saved !== 'object') saved = {};
  return {
    enabled: saved.enabled === true,
    errorAlertsEnabled: saved.errorAlertsEnabled !== false,
    outageAlertsEnabled: saved.outageAlertsEnabled !== false,
    minErrorSeverity: ['warn', 'error', 'critical'].includes(saved.minErrorSeverity) ? saved.minErrorSeverity : 'warn',
    activityEnabled: saved.activityEnabled === true,
    activityLastDeliveryOk: typeof saved.activityLastDeliveryOk === 'boolean' ? saved.activityLastDeliveryOk : null,
    activityLastDeliveryAt: saved.activityLastDeliveryAt || null,
    activityLastDeliveryError: String(saved.activityLastDeliveryError || '').slice(0, 160),
    errorCooldownSec: Math.max(30, Math.min(3600, Number(saved.errorCooldownSec) || 120)),
    lastDeliveryOk: typeof saved.lastDeliveryOk === 'boolean' ? saved.lastDeliveryOk : null,
    lastDeliveryAt: saved.lastDeliveryAt || null,
    lastDeliveryError: String(saved.lastDeliveryError || '').slice(0, 160)
  };
}

// Slack's channel-specific webhook is a credential, kept only in the server environment.
export function validSlackWebhook(raw = '') {
  const v = String(raw || '').trim();
  return /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/.test(v) ? v : '';
}

export function publicSlackConfig(saved, env = process.env) {
  const errors = validSlackWebhook(env.SLACK_WEBHOOK_URL);
  const activity = validSlackWebhook(env.SLACK_ACTIVITY_WEBHOOK_URL);
  return { ...normalizeSlackConfig(saved), ready: Boolean(errors), activityReady: Boolean(activity && activity !== errors) };
}

const severityOrder = { warn: 1, error: 2, critical: 3 };
export function normalizeSlackSeverity(value) {
  const sev = String(value || '').toLowerCase();
  return sev === 'warning' ? 'warn' : ['fatal', 'emergency', 'alert'].includes(sev) ? 'critical' : sev;
}
const knownSources = new Set(['server', 'client', 'worker', 'api', 'cron', 'huggingface', 'enrich']);
const knownAreas = new Set(['admin', 'agents', 'agent', 'auth', 'analyze', 'search', 'enrich', 'cron', 'gmail', 'email', 'billing', 'webhooks', 'status', 'research', 'oauth', 'leads', 'workspace', 'copilot', 'client-error', 'errors']);
const categoryLabels = {
  security_attack: 'Security threat', billing_critical: 'Billing error',
  database_outage: 'Database failure', credential_failure: 'Authentication or provider credential failure',
  process_crash: 'Runtime crash', ai_cap_breach: 'AI spending cap',
  critical_system: 'Critical system error', external_scrape: 'External website research error',
  provider_transient: 'Provider connection or rate-limit error', validation_warning: 'Validation warning',
  application_error: 'Application error'
};

function safeArea(route) {
  const m = /^\/api\/([a-z-]+)(?:\/|$|\?)/.exec(String(route || ''));
  return m && knownAreas.has(m[1]) ? '/api/' + m[1] : 'See Admin error log';
}

function plainTextPayload(title, lines) {
  const fallback = [title, ...lines].join('\n');
  return {
    text: fallback, mrkdwn: false, unfurl_links: false, unfurl_media: false,
    blocks: [
      { type: 'header', text: { type: 'plain_text', text: title } },
      { type: 'section', text: { type: 'plain_text', text: lines.join('\n') } }
    ]
  };
}

// Never transmit raw messages, stack traces, URLs, user identities or request data.
export function buildSlackErrorPayload(event = {}, threat = {}) {
  const normalized = normalizeSlackSeverity(event.severity);
  const severity = Object.hasOwn(severityOrder, normalized) ? normalized : 'error';
  const source = knownSources.has(event.source) ? event.source : 'server';
  const status = Number(event.status);
  const id = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(event.id || '') ? event.id : '';
  const method = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(event.method) ? event.method : '';
  return plainTextPayload('Jobhunta | ' + severity.toUpperCase() + ' alert', [
    'Type: ' + (categoryLabels[threat.category] || 'Application error'),
    'Source: ' + source,
    'Area: ' + [method, safeArea(event.route)].filter(Boolean).join(' '),
    ...(Number.isInteger(status) && status >= 100 && status < 600 ? ['HTTP status: ' + status] : []),
    ...(id ? ['Error ID: ' + id] : []),
    'Time (UTC): ' + new Date().toISOString(),
    'Open Jobhunta Admin > System Status & Errors for full details.'
  ]);
}

export function buildSlackOutagePayload(info = {}) {
  const service = ['Python Research Worker', 'Hugging Face AI Worker'].includes(info.service) ? info.service : 'System service';
  return plainTextPayload('Jobhunta | Worker outage', [
    'Service: ' + service, 'Status: ' + (info.status === 'degraded' ? 'Degraded' : 'Unavailable'),
    'Time (UTC): ' + new Date().toISOString(),
    'Open Jobhunta Admin > System Status to inspect health and logs.'
  ]);
}

export function buildSlackTestPayload() {
  return plainTextPayload('Jobhunta | Test notification', [
    'This is a simulated error. No actual failure occurred.',
    'Your Slack webhook can receive Jobhunta operational alerts.',
    'Time (UTC): ' + new Date().toISOString()
  ]);
}

// Only fixed labels and bounded aggregate counts leave Jobhunta.
const activityLabels = Object.freeze({
  signups: 'New accounts', searches: 'Searches started', results: 'Lead results granted',
  leadsSaved: 'Lead records saved or updated', discoveryMatches: 'Discovery matches saved',
  emails: 'Outreach emails sent', audits: 'Website audits', aiBriefs: 'AI analyses'
});
export function buildSlackActivityPayload(counts = {}, { test = false } = {}) {
  const lines = Object.entries(activityLabels).flatMap(([key, label]) => {
    const count = Math.min(1000000000, Math.floor(Number(counts[key]) || 0));
    return count > 0 ? [label + ': ' + count] : [];
  });
  return plainTextPayload(test ? 'Jobhunta | Activity test' : 'Jobhunta | Product activity', [
    ...(test ? ['Simulated activity only. No real account or lead data.'] : []),
    ...lines, 'Time (UTC): ' + new Date().toISOString()
  ]);
}
export function recordSlackActivity(state, kind, amount, env = process.env) {
  const cfg = publicSlackConfig(state.opsConfig.slack, env);
  const n = Math.min(1000000000, Math.floor(Number(amount) || 0));
  if (!cfg.activityEnabled || !cfg.activityReady || !Object.hasOwn(activityLabels, kind) || n <= 0) return false;
  const meta = state.opsMeta ||= {};
  const pending = meta.slackActivityPending ||= {};
  pending[kind] = Math.min(1000000000, (Number(pending[kind]) || 0) + n);
  return true;
}
export function claimSlackActivity(state, now = Date.now(), env = process.env) {
  const cfg = publicSlackConfig(state.opsConfig.slack, env);
  const meta = state.opsMeta ||= {};
  if (!cfg.activityEnabled || !cfg.activityReady || (Number.isFinite(meta.slackActivityAttemptAt) && now - meta.slackActivityAttemptAt < 60000)) return null;
  const pending = meta.slackActivityPending || {};
  const snapshot = Object.fromEntries(Object.keys(activityLabels).filter(key => Number(pending[key]) > 0).map(key => [key, Number(pending[key])]));
  if (!Object.keys(snapshot).length) return null;
  meta.slackActivityAttemptAt = now;
  return snapshot;
}
export function acknowledgeSlackActivity(state, snapshot) {
  const pending = state.opsMeta?.slackActivityPending;
  if (!pending) return;
  for (const key of Object.keys(activityLabels)) {
    if (Object.hasOwn(snapshot, key)) pending[key] = Math.max(0, (Number(pending[key]) || 0) - Number(snapshot[key]));
  }
}
export async function sendSlackWebhook({ webhookUrl, payload, fetchFn = fetch, envName = 'SLACK_WEBHOOK_URL' } = {}) {
  const url = validSlackWebhook(webhookUrl);
  if (!url) return { ok: false, error: 'Configure ' + (envName === 'SLACK_ACTIVITY_WEBHOOK_URL' ? envName : 'SLACK_WEBHOOK_URL') + ' in the server environment.' };
  try {
    const response = await fetchFn(url, {
      method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(4000)
    });
    if (response.ok && (await response.text()).trim() === 'ok') return { ok: true };
    return { ok: false, error: 'Slack did not accept the message (HTTP ' + response.status + '). Check webhook or channel permissions.' };
  } catch {
    // Do not expose exception messages, which may include the secret URL.
    return { ok: false, error: 'Slack delivery timed out or could not connect.' };
  }
}

export function claimSlackAlert(state, { kind = 'error', event = {}, threat = {}, now = Date.now(), env = process.env } = {}) {
  const cfg = publicSlackConfig(state.opsConfig.slack, env);
  if (!cfg.enabled || !cfg.ready) return false;
  if (kind === 'error') {
    if (!cfg.errorAlertsEnabled || (!threat.immediate && (severityOrder[normalizeSlackSeverity(event.severity)] || 0) < severityOrder[cfg.minErrorSeverity])) return false;
  } else if (kind === 'outage') {
    if (!cfg.outageAlertsEnabled) return false;
  } else return false;
  const key = createHash('sha256').update(kind + ':' + (kind === 'outage' ? String(event.service) :
    String(event.dedupeKey || [event.source, event.route, event.status, threat.category].join('|')) + ':' + normalizeSlackSeverity(event.severity))).digest('hex');
  const meta = state.opsMeta ||= {};
  if (!meta.slackAlertAttempts || typeof meta.slackAlertAttempts !== 'object' || Array.isArray(meta.slackAlertAttempts)) meta.slackAlertAttempts = {};
  const seen = meta.slackAlertAttempts;
  const cooldown = cfg.errorCooldownSec * 1000;
  if (Number.isFinite(seen[key]) && now - seen[key] < cooldown) return false;
  // Slack webhooks are rate-limited; keep bursts in the internal error log.
  if (Number.isFinite(meta.slackLastAttemptAt) && now - meta.slackLastAttemptAt < 1000) return false;
  for (const [k, at] of Object.entries(seen)) if (!Number.isFinite(at) || now - at > 3600000) delete seen[k];
  if (Object.keys(seen).length >= 200) delete seen[Object.keys(seen)[0]];
  seen[key] = now;
  meta.slackLastAttemptAt = now;
  return true;
}

// The JSON response and serverless handler await deliveries started during that request.
export function withSlackAlertScope(fn) {
  return scope.run([], async () => {
    try { return await fn(); } finally { await flushSlackAlerts(); }
  });
}
export function trackSlackAlert(promise) {
  const safe = Promise.resolve(promise).catch(() => {});
  scope.getStore()?.push(safe);
  return safe;
}
export async function flushSlackAlerts() {
  const pending = scope.getStore();
  if (pending?.length) await Promise.allSettled(pending.splice(0));
}
