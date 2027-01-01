import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { collectAdditionalTelemetry } from './ops-observability.mjs';

const scope = new AsyncLocalStorage();
export const DEFAULT_SLACK_CONFIG = Object.freeze({
  enabled: false, errorAlertsEnabled: true, outageAlertsEnabled: true,
  minErrorSeverity: 'warn', errorCooldownSec: 120,
  telemetryEnabled: true, telemetryIntervalSec: 300, telemetryLastDeliveryAt: null, telemetryLastDeliveryOk: null,
  activityEnabled: false, activityEvents: ['signups', 'searches', 'results', 'leadsSaved', 'discoveryMatches', 'emails', 'audits', 'aiBriefs'], activityIntervalSec: 60, activityLastDeliveryOk: null, activityLastDeliveryAt: null, activityLastDeliveryError: '',
  lastDeliveryOk: null, lastDeliveryAt: null, lastDeliveryError: ''
});

export function normalizeSlackConfig(saved = {}) {
  if (!saved || typeof saved !== 'object') saved = {};
  return {
    enabled: saved.enabled === true,
    errorAlertsEnabled: saved.errorAlertsEnabled !== false,
    outageAlertsEnabled: saved.outageAlertsEnabled !== false,
    minErrorSeverity: ['warn', 'error', 'critical'].includes(saved.minErrorSeverity) ? saved.minErrorSeverity : 'warn',
    telemetryEnabled: saved.telemetryEnabled !== false,
    telemetryIntervalSec: [60,300,900,1800,3600].includes(Number(saved.telemetryIntervalSec)) ? Number(saved.telemetryIntervalSec) : 300,
    telemetryLastDeliveryAt: saved.telemetryLastDeliveryAt || null,
    telemetryLastDeliveryOk: typeof saved.telemetryLastDeliveryOk === 'boolean' ? saved.telemetryLastDeliveryOk : null,
    activityEnabled: saved.activityEnabled === true,
    activityEvents: Array.isArray(saved.activityEvents) ? [...new Set(saved.activityEvents.filter(k => Object.hasOwn(activityLabels, k)))] : Object.keys(activityLabels),
    activityIntervalSec: [60, 300, 900, 1800, 3600].includes(Number(saved.activityIntervalSec)) ? Number(saved.activityIntervalSec) : 60,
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
  const telemetry=validSlackWebhook(env.SLACK_ADMIN_LOGS_WEBHOOK_URL);
  return { ...normalizeSlackConfig(saved), ready: Boolean(errors), activityReady: Boolean(activity && activity !== errors), telemetryReady:Boolean(telemetry && telemetry!==errors && telemetry!==activity) };
}

const severityOrder = { warn: 1, error: 2, critical: 3 };
export function normalizeSlackSeverity(value) {
  const sev = String(value || '').toLowerCase();
  return sev === 'warning' ? 'warn' : ['fatal', 'emergency', 'alert'].includes(sev) ? 'critical' : sev;
}
const knownServices = new Set(['app','python_worker','huggingface','gemini','ai','local_transformers','supabase','paystack','gmail','google','tavily','search','apify','bing','serper']);
const knownSources = new Set(['server', 'client', 'worker', 'api', 'cron', 'huggingface', 'enrich']);
const knownAreas = new Set(['account','discovery','inbox','calls','campaigns','paystack','visitor','other','client-errors','support','feedback','inquiries','admin', 'agents', 'agent', 'auth', 'analyze', 'search', 'enrich', 'cron', 'gmail', 'email', 'billing', 'webhooks', 'status', 'research', 'oauth', 'leads', 'workspace', 'copilot', 'client-error', 'errors']);
const categoryLabels = {
  security_attack: 'Security threat', billing_critical: 'Billing error',
  database_outage: 'Database failure', credential_failure: 'Authentication or provider credential failure',
  process_crash: 'Runtime crash', ai_cap_breach: 'AI spending cap',
  critical_system: 'Critical system error', external_scrape: 'External website research error',
  provider_transient: 'Provider connection or rate-limit error', validation_warning: 'Validation warning',
  application_error: 'Application error'
};

const actionLabels = {
  security_attack: 'Inspect security events and verify credentials.',
  billing_critical: 'Inspect billing webhook and reconciliation logs.',
  database_outage: 'Check database health and connection logs.',
  credential_failure: 'Check the provider or worker authentication configuration.',
  process_crash: 'Inspect process health and restart history.',
  ai_cap_breach: 'Review AI usage and spending limits.',
  critical_system: 'Check system health and unresolved errors.',
  external_scrape: 'Inspect website research availability; avoid repetitive retries.',
  provider_transient: 'Check provider health, rate limits and timeouts.',
  validation_warning: 'Review the failed request validation.'
};
const deliveryChannels = new Set(['slack-errors', 'slack-activity', 'slack-telemetry', 'telegram']);
const deliveryKinds = new Set(['inquiry','error', 'outage', 'activity', 'telemetry', 'test', 'threat', 'error_digest', 'payment', 'signup', 'anomaly', 'summary', 'report', 'manual']);
export function recordNotificationDelivery(state, { channel, kind, result, severity, category, now = Date.now(), test = false } = {}) {
  if (!deliveryChannels.has(channel) || !deliveryKinds.has(kind)) return;
  const meta = state.opsMeta ||= {};
  const list = Array.isArray(meta.notificationDeliveries) ? meta.notificationDeliveries : [];
  const level = normalizeSlackSeverity(severity);
  list.unshift({ time: new Date(now).toISOString(), channel, kind, ok: result?.ok === true,
    severity: Object.hasOwn(severityOrder, level) ? level : '',
    category: Object.hasOwn(categoryLabels, category) ? category : '',
    test: Boolean(test),
    failure: result?.ok === true ? '' : 'Delivery unsuccessful; check integration status.' });
  meta.notificationDeliveries = list.slice(0, 100);
}
export function notificationDeliveryHistory(state) {
  return (Array.isArray(state?.opsMeta?.notificationDeliveries) ? state.opsMeta.notificationDeliveries : []).slice(0, 100).filter(r =>
    r && deliveryChannels.has(r.channel) && deliveryKinds.has(r.kind) && Number.isFinite(Date.parse(r.time))
  ).map(r => ({ time: r.time, channel: r.channel, kind: r.kind, ok: r.ok === true,
    severity: Object.hasOwn(severityOrder, r.severity) ? r.severity : '',
    category: Object.hasOwn(categoryLabels, r.category) ? r.category : '', test: r.test === true,
    failure: r.ok === true ? '' : 'Delivery unsuccessful; check integration status.' }));
}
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
    ...(knownServices.has(event.service) ? ['Service: ' + event.service] : []),
    'Area: ' + [method, telemetryArea(event.route)].filter(Boolean).join(' '),
    ...(event.status === 0 ? ['HTTP status: Unreachable / timeout'] : Number.isInteger(status) && status >= 100 && status < 600 ? ['HTTP status: ' + status] : []),
    ...(id ? ['Error ID: ' + id] : []),
    ...(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(event.operationRef||'') ? ['Operation reference: '+event.operationRef] : []),
    'Time (UTC): ' + new Date().toISOString(),
    ...(Number.isFinite(Number(event.latencyMs)) && Number(event.latencyMs) >= 0 ? ['Latency: ' + Math.round(Number(event.latencyMs)) + ' ms'] : []),
    ...(Number(event.count) > 1 ? ['Occurrences: ' + Math.min(1000000000, Math.floor(Number(event.count)))] : []),
    'Action: ' + (actionLabels[threat.category] || 'Inspect the matching event and service logs.'),
    'Open Jobhunta Admin > System Status > Live System Logs & Telemetry Feed for details.'
  ]);
}

export function safeTelegramDigestItems(items = []) {
  return (Array.isArray(items) ? items : []).map(item => {
    const category = Object.hasOwn(categoryLabels,item.category) ? item.category : 'application_error';
    return { category, label: categoryLabels[category], count: Math.max(1,Math.min(1000000000,Number(item.count)||1)),
      route: safeArea(item.route), message: actionLabels[category] || 'Inspect the matching event and service logs.' };
  });
}
// The same two collections drive the Admin live feed. Only allowlisted metadata is exported.
const telemetryLevels = ['info','warn','error','critical'];
const knownWorkerRoutes = new Set(['/healthz','/v1/research','/v1/health','/v1/embeddings','/v1/chat/completions','/api/health','local/transformers']);
function telemetryArea(route) {
  const path = String(route || '').split('?')[0];
  return knownWorkerRoutes.has(path) ? path : safeArea(path);
}
export function collectSlackTelemetry(state, since, until) {
  const counts = {info:0,warn:0,error:0,critical:0};
  const groups = new Map();
  for (const [isError, rows] of [[false,state.apiUsageLogs],[true,state.errorEvents]]) {
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!row || typeof row !== 'object') continue;
      const when = Date.parse(isError ? row.lastSeenAt || row.time : row.time);
      if (!Number.isFinite(when) || when <= since || when > until) continue;
      const status = Number(row.status);
      const raw = normalizeSlackSeverity(row.severity);
      const level = telemetryLevels.includes(raw) ? raw : isError ? 'error' : status === 0 || status >= 500 ? 'critical' : status === 429 || (status < 400 && Number(row.latencyMs) >= 5000) ? 'warn' : status >= 400 ? 'error' : 'info';
      const service = knownServices.has(row.service) ? row.service : isError && knownSources.has(row.source) ? row.source : 'system';
      const area = telemetryArea(isError ? row.route : row.endpoint);
      const method = ['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'].includes(row.method) ? row.method : '';
      const http = !isError && status === 0 ? 'timeout' : Number.isInteger(status) && status >= 100 && status < 600 ? String(status) : '';
      const key = [level,service,method,area,http].join('|');
      const latency = !isError && Number.isFinite(Number(row.latencyMs)) ? Math.max(0,Math.min(3600000,Math.round(Number(row.latencyMs)))) : 0;
      const group = groups.get(key) || {level,service,method,area,http,count:0,maxLatency:0};
      group.count++; group.maxLatency=Math.max(group.maxLatency,latency);groups.set(key,group);
      counts[level]++;
    }
  }
  const extra=collectAdditionalTelemetry(state,since,until);
  for(const g of extra.groups){counts[g.level]+=g.count;groups.set(['additional',g.service,g.area,g.level].join('|'),g);}
  return { since, until, counts, discovery:extra.discovery,discoveryCount:extra.discoveryCount, groups:[...groups.values()].sort((a,b)=>telemetryLevels.indexOf(b.level)-telemetryLevels.indexOf(a.level)||b.count-a.count) };
}
export function claimSlackTelemetry(state, now = Date.now(), env = process.env) {
  const cfg=publicSlackConfig(state.opsConfig.slack,env);
  if(!cfg.enabled || !cfg.telemetryReady || !cfg.telemetryEnabled) return null;
  const meta=state.opsMeta ||= {};
  const interval=cfg.telemetryIntervalSec*1000;
  if(Number.isFinite(meta.slackTelemetryAttemptAt)&&now-meta.slackTelemetryAttemptAt<interval)return null;
  const since=Number.isFinite(meta.slackTelemetryAckAt) ? Math.max(now-86400000,meta.slackTelemetryAckAt) : now-interval;
  const snapshot=collectSlackTelemetry(state,since,now);
  if(!Number.isFinite(meta.slackTelemetryAckAt))meta.slackTelemetryAckAt=since;
  meta.slackTelemetryAttemptAt=now;
  if(!Object.values(snapshot.counts).some(Boolean)){meta.slackTelemetryAckAt=now;return null;}
  return snapshot;
}
export function acknowledgeSlackTelemetry(state,snapshot) {
  if(snapshot && Number.isFinite(snapshot.until)) state.opsMeta.slackTelemetryAckAt=Math.max(Number(state.opsMeta.slackTelemetryAckAt)||0,snapshot.until);
}
export function buildSlackTelemetryPayload(snapshot,{test=false}={}) {
  const {counts,groups,since,until,discovery=[],discoveryCount=0}=snapshot;
  const sum=Object.values(counts).reduce((a,b)=>a+b,0);
  const lines=[
    ...(test?['Simulated telemetry only; no real incident.']:[]),
    'Window (UTC): '+new Date(since).toISOString()+' to '+new Date(until).toISOString(),
    'Feed records: '+sum+' | INFO '+counts.info+' | WARNING '+counts.warn+' | ERROR '+counts.error+' | CRITICAL '+counts.critical,
    ...groups.slice(0,12).map(g=>[g.level==='warn'?'WARNING':g.level.toUpperCase(),g.service,g.method,g.area,g.http?'HTTP '+g.http:'', 'x'+g.count,g.maxLatency?'max '+g.maxLatency+'ms':''].filter(Boolean).join(' · ')),
    ...(groups.length>12?['+'+(groups.length-12)+' more groups; view the Admin feed.']:[]),
    ...discovery,
    ...(discoveryCount>discovery.length?['+'+(discoveryCount-discovery.length)+' more discovery operations; view Admin.']:[]),
    'API records and grouped application error records may describe the same incident.',
    'Admin > Status & Ops Guardrails > Live System Logs & Telemetry Feed for full details.'
  ];
  // Keep Slack section and Telegram text within provider message limits.
  const safeLines=[];let size=0;
  for(const line of lines){if(size+line.length+1>2750){safeLines.push('Additional records: open the Admin feed.');break;}safeLines.push(line);size+=line.length+1;}
  return plainTextPayload(test?'Jobhunta | TEST Live System Logs & Telemetry Feed':'Jobhunta | Live System Logs & Telemetry Feed',safeLines);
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
  if (!cfg.activityEnabled || !cfg.activityReady || !cfg.activityEvents.includes(kind) || n <= 0) return false;
  const meta = state.opsMeta ||= {};
  const pending = meta.slackActivityPending ||= {};
  pending[kind] = Math.min(1000000000, (Number(pending[kind]) || 0) + n);
  return true;
}
export function claimSlackActivity(state, now = Date.now(), env = process.env) {
  const cfg = publicSlackConfig(state.opsConfig.slack, env);
  const meta = state.opsMeta ||= {};
  if (!cfg.activityEnabled || !cfg.activityReady || (Number.isFinite(meta.slackActivityAttemptAt) && now - meta.slackActivityAttemptAt < cfg.activityIntervalSec * 1000)) return null;
  const pending = meta.slackActivityPending || {};
  const snapshot = Object.fromEntries(cfg.activityEvents.filter(key => Number(pending[key]) > 0).map(key => [key, Number(pending[key])]));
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
  if (!url) return { ok: false, error: 'Configure ' + (['SLACK_ACTIVITY_WEBHOOK_URL','SLACK_ADMIN_LOGS_WEBHOOK_URL'].includes(envName) ? envName : 'SLACK_WEBHOOK_URL') + ' in the server environment.' };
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
