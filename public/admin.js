import { iconEl, planBadgeEl } from './icons.mjs';
import { PERSONA_CATALOG } from './audit.mjs';
import { initGmailAuth, connectGmailPopup, getGmailAccessToken, getGmailConnectedEmail, clearGmailToken } from './gmail-auth.mjs';

const $ = sel => document.querySelector(sel);

let currentAdmin = null;
let overviewData = null;
let activePage = 'overview';
let chartMetric = 'searches';
let userQuery = '';
let planFilter = '';
let billingFilter = '';
let statusFilter = '';
let userSort = 'newest';
let txFilter = 'all';
let txQuery = '';
let promoQuery = '';
let auditQuery = '';
let auditActionFilter = '';
let b2bQuery = '';
let b2bStatusFilter = 'all';
let telemetryMetric = 'searches';
let subViewTab = 'all';
let subQuery = '';
let subPlanFilter = '';
let subLifecycleFilter = '';
let psLogQuery = '';
let psLogKindFilter = 'all';
let autoRefreshEnabled = false;
let autoRefreshTimer = null;
let activeDrawerUserId = null;
let eventQuery = '';
let eventSeverityFilter = 'all';
let eventSourceFilter = 'all';
let eventStatusFilter = 'open';
let statusWindow = '7d';
let liveStatusData = null;
let statusLoading = false;
let statusError = '';
let statusLogFilter = 'all';
let statusSeverityFilters = { info: true, warning: true, error: true, critical: true };
let pyAutoPingSec = 0;
let pyAutoPingTimer = null;
let pyAutoPingInFlight = false;
let pyPingHistory = [];
let localDiagQuery = '24/7 emergency plumber offering leak detection and burst pipe repair';
let localDiagSnippets = [
  'Apex Plumbing & Drain — 24 hour emergency pipe repair, leak detection, and water heater installation.',
  'Bright Smile Dental — cosmetic teeth whitening, Invisalign, and routine family dentistry.',
  'Rapid Rooters LLC — residential sewer line clearing, drain snaking, and urgent plumbing dispatch.',
  'Metro Bakery & Cafe — artisan sourdough bread, wedding cakes, and morning espresso bar.'
].join('\n');
let localDiagResult = null;
let localDiagRunning = false;
let tgVerifyResult = null;
let tgWebhookInfo = null;
let tgDetectedChats = null;

function buildSlackNotificationPanel({ slackCfg = {} } = {}) {
  const card = el('section', '', 'card stack');
  card.id = 'slack-notification-panel';
  card.append(el('h2', 'Slack notifications'),
    el('p', 'Separate operational warnings and errors from aggregate product activity. Telegram continues independently.', 'card-sub'));
  const status = el('p', '', 'card-sub');
  status.setAttribute('role', 'status');
  const info = el('p', '', 'card-sub');
  info.setAttribute('aria-live', 'polite');
  const setup = el('p', 'Set SLACK_WEBHOOK_URL for #user-errors and a separate SLACK_ACTIVITY_WEBHOOK_URL for #jobhunta-activity in the server environment. Keep both webhooks secret.', 'card-sub');
  const link = el('a', 'Set up a Slack incoming webhook');
  link.href = 'https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/';
  link.target = '_blank'; link.rel = 'noopener noreferrer';
  setup.append(document.createTextNode(' '), link);
  const checkbox = (label, checked) => {
    const row = el('label', '', 'broadcast-check-row');
    const input = document.createElement('input');
    input.type = 'checkbox'; input.checked = checked;
    row.append(input, document.createTextNode(label));
    return { row, input };
  };
  const enabled = checkbox('Enable automatic Slack alerts', Boolean(slackCfg.enabled));
  const errors = checkbox('Application warnings, errors and security events', slackCfg.errorAlertsEnabled !== false);
  const activity = checkbox('Enable product activity notifications', Boolean(slackCfg.activityEnabled));
  const outages = checkbox('Worker outages', slackCfg.outageAlertsEnabled !== false);
  const sevWrap = el('label');
  sevWrap.append(el('span', 'Minimum error severity'));
  const severity = el('select');
  for (const [v, label] of [['warn', 'Warnings and above'], ['error', 'Errors and critical'], ['critical', 'Critical only']]) {
    const option = el('option', label); option.value = v; severity.append(option);
  }
  severity.value = slackCfg.minErrorSeverity || 'warn';
  sevWrap.append(severity, el('small', 'Security and critical threats bypass this filter.', 'card-sub'));
  const cooldown = field('Repeat alert cooldown (seconds)', 'slackCooldown', slackCfg.errorCooldownSec || 120, { type: 'number', min: 30, max: 3600 });
  const grid = el('div', '', 'grid-2'); grid.append(sevWrap, cooldown);
  const telemetry = checkbox('Route Live System Logs & Telemetry Feed to Slack',slackCfg.telemetryEnabled !== false);
  const telemetryIntervalLabel=el('label');telemetryIntervalLabel.append(el('span','Telemetry digest interval'));
  const telemetryInterval=el('select');
  for(const [value,label] of [[60,'1 minute'],[300,'5 minutes'],[900,'15 minutes'],[1800,'30 minutes'],[3600,'1 hour']]){
    const opt=el('option',label);opt.value=String(value);telemetryInterval.append(opt);
  }
  telemetryInterval.value=String(slackCfg.telemetryIntervalSec||300);telemetryIntervalLabel.append(telemetryInterval);
  const telemetryInfo=el('p','','card-sub');
  const telemetryPanel=el('div','','tg-status-strip');
  telemetryPanel.append(telemetry.row,el('small','Sends grouped INFO, WARNING, ERROR and CRITICAL records, admin actions and discovery operation references to #admin-logs using a separate SLACK_ADMIN_LOGS_WEBHOOK_URL. Immediate warning/error alerts remain separate.'),telemetryIntervalLabel,telemetryInfo);
  const eventChoices = [['signups','New accounts'],['searches','Searches started'],['results','Lead results granted'],['leadsSaved','Saved or updated leads'],['discoveryMatches','Discovery matches saved'],['emails','Outreach emails sent'],['audits','Website audits'],['aiBriefs','AI analyses']];
  const subscriptions = el('div', '', 'stack');
  subscriptions.append(el('strong', 'Product activity subscriptions'), el('p', 'Select which aggregate counts are routed to #jobhunta-activity.', 'card-sub'));
  const eventGrid = el('div', '', 'tg-events-grid');
  const selectedEvents = Array.isArray(slackCfg.activityEvents) ? slackCfg.activityEvents : eventChoices.map(([key]) => key);
  const eventFields = eventChoices.map(([key, label]) => {
    const controls = checkbox(label, selectedEvents.includes(key));
    eventGrid.append(controls.row);
    return [key, controls.input];
  });
  const intervalLabel = el('label'); intervalLabel.append(el('span','Minimum activity delivery interval'));
  const interval = el('select');
  for (const [value, label] of [[60,'1 minute'],[300,'5 minutes'],[900,'15 minutes'],[1800,'30 minutes'],[3600,'1 hour']]) {
    const opt = el('option',label); opt.value = String(value); interval.append(opt);
  }
  interval.value = String(slackCfg.activityIntervalSec || 60);
  intervalLabel.append(interval, el('small','Counts are batched and delivered when the app processes requests.', 'card-sub'));
  subscriptions.append(eventGrid, intervalLabel);
  const testLevel = el('select');
  for (const [value, label] of [['','General test'],['warn','Warning test'],['error','Error test'],['critical','Critical test']]) {
    const opt = el('option',label); opt.value = value; testLevel.append(opt);
  }
  const testLevelLabel = el('label'); testLevelLabel.append(el('span','Simulated alert severity'),testLevel);
  const activityInfo = el('p', '', 'card-sub');
  activityInfo.setAttribute('aria-live', 'polite');
  let current = slackCfg;
  const renderStatus = () => {
    status.textContent = !current.ready ? 'Not connected: webhook environment variable missing or invalid.'
      : !current.enabled ? 'Webhook configured. Automatic alerts are disabled.'
      : 'Slack notifications enabled.';
    info.textContent = current.lastDeliveryAt
      ? 'Last delivery: ' + (current.lastDeliveryOk ? 'Successful' : 'Failed') + ' / ' + new Date(current.lastDeliveryAt).toLocaleString() + (current.lastDeliveryError ? ' / ' + current.lastDeliveryError : '')
      : 'No delivery tested yet.';
    telemetryInfo.textContent = !current.telemetryReady ? '#admin-logs: separate webhook required.' : current.telemetryLastDeliveryAt ? 'Last telemetry digest: '+(current.telemetryLastDeliveryOk?'Successful':'Failed')+' / '+new Date(current.telemetryLastDeliveryAt).toLocaleString() : 'No telemetry digest recorded yet.';
    telemetryTestBtn.disabled=!current.telemetryReady;
    testBtn.disabled = !current.ready;
    activityTestBtn.disabled = !current.activityReady;
    activityInfo.textContent = (!current.activityReady ? '#jobhunta-activity: separate webhook required.' : !current.activityEnabled ? '#jobhunta-activity: connected, notifications disabled.' : '#jobhunta-activity: enabled; counts batched to avoid noise.') + (current.activityLastDeliveryAt ? ' Last delivery: ' + (current.activityLastDeliveryOk ? 'Successful' : 'Failed') + ' / ' + new Date(current.activityLastDeliveryAt).toLocaleString() : '');
  };
  const sync = cfg => {
    if (!cfg) return;
    current = cfg;
    if (overviewData?.opsConfig) overviewData.opsConfig.slack = cfg;
    if (liveStatusData) liveStatusData.slack = cfg;
    renderStatus();
  };
  const saveBtn = btn('Save Slack settings', async () => {
    saveBtn.disabled = true; testBtn.disabled = true;
    try {
      const seconds = Number(cooldown.querySelector('input').value);
      if (!Number.isFinite(seconds) || seconds < 30 || seconds > 3600) throw new Error('Cooldown must be between 30 and 3600 seconds.');
      const res = await api('/api/admin/ops-config', { slack: {
        enabled: enabled.input.checked, errorAlertsEnabled: errors.input.checked,
        outageAlertsEnabled: outages.input.checked, minErrorSeverity: severity.value, errorCooldownSec: seconds, activityEnabled: activity.input.checked, activityEvents: eventFields.filter(([,input]) => input.checked).map(([key]) => key), activityIntervalSec: Number(interval.value), telemetryEnabled:telemetry.input.checked, telemetryIntervalSec:Number(telemetryInterval.value)
      } });
      sync(res.opsConfig?.slack);
      toast('Slack settings saved.');
    } catch (err) { toast(err.message || 'Unable to save Slack settings.', true); }
    finally { saveBtn.disabled = false; testBtn.disabled = !current.ready; }
  }, 'btn-primary');
  const testBtn = btn('Send test notification', async () => {
    testBtn.disabled = true; saveBtn.disabled = true;
    try {
      const res = await api('/api/admin/slack/test', { severity: testLevel.value });
      sync(res.slack);
      if (overviewData && res.notificationDeliveries) { overviewData.notificationDeliveries = res.notificationDeliveries; refreshNotificationHistory(); }
      toast('Slack test notification delivered.');
    } catch (err) {
      info.textContent = 'Test failed: ' + (err.message || 'Unable to deliver to Slack.');
      toast(err.message || 'Slack test failed.', true);
    } finally { testBtn.disabled = !current.ready; saveBtn.disabled = false; }
  }, 'btn-secondary');
  const activityTestBtn = btn('Test activity channel', async () => {
    activityTestBtn.disabled = true;
    try {
      const res = await api('/api/admin/slack/test', { kind: 'activity' });
      sync(res.slack);
      if (overviewData && res.notificationDeliveries) { overviewData.notificationDeliveries = res.notificationDeliveries; refreshNotificationHistory(); }
      toast('Slack activity test delivered.');
    } catch (err) {
      activityInfo.textContent = 'Activity test failed: ' + (err.message || 'Unable to deliver to Slack.');
      toast(err.message || 'Slack activity test failed.', true);
    } finally { activityTestBtn.disabled = !current.activityReady; }
  }, 'btn-secondary');
  const telemetryTestBtn=btn('Test telemetry feed',async()=>{
    telemetryTestBtn.disabled=true;
    try{
      const res=await api('/api/admin/slack/test',{kind:'telemetry'});
      sync(res.slack);
      if(overviewData && res.notificationDeliveries){overviewData.notificationDeliveries=res.notificationDeliveries;refreshNotificationHistory();}
      toast('Simulated telemetry digest delivered.');
    }catch(err){toast(err.message||'Telemetry test failed.',true);}
    finally{telemetryTestBtn.disabled=!current.telemetryReady;}
  },'btn-secondary');
  telemetryPanel.append(telemetryTestBtn);
  const actions = el('div', '', 'row'); actions.append(saveBtn, testBtn, activityTestBtn);
  card.append(status, setup, enabled.row, errors.row, outages.row, grid, telemetryPanel, activity.row, subscriptions, activityInfo, testLevelLabel, actions, info,
    el('small', 'Slack receives error type, source, area, HTTP status and log reference only. Activity messages contain aggregate counts only. Full details remain in Admin; no stack traces, customer data or credentials are sent.', 'card-sub'));
  renderStatus();
  return card;
}

function buildTelegramNotificationPanel({ tgCfg = {}, onReload = null } = {}) {
  const tgCard = el('section', '', 'card stack');
  tgCard.id = 'telegram-notification-panel';
  tgCard.append(
    el('h2', 'Telegram Webhook & Real-Time Phone Notifications'),
    el('p', 'Configure your Telegram bot webhook, choose which real-time events trigger phone alerts, and send one-click test notifications for system errors, payment webhooks, new user registrations, AI worker outages, and security anomalies.', 'card-sub')
  );
  const tgForm = el('form', '', 'stack');
  const tgReady = Boolean(tgCfg.ready);
  const tgStatusCls = tgCfg.lastDeliveryOk === false
    ? 'tg-status-strip is-danger'
    : (tgCfg.enabled && tgReady ? 'tg-status-strip is-ok' : 'tg-status-strip');
  const tgStatusBox = el('div', '', tgStatusCls);
  const tgHeadline = !tgReady
    ? 'Not configured — add a Bot Token (from @BotFather) and Admin Chat ID below, or set TELEGRAM_BOT_TOKEN & TELEGRAM_CHAT_ID in env.'
    : !tgCfg.enabled
      ? `Ready (relay currently disabled) · Token source: ${tgCfg.tokenSource || 'none'} · Webhook secret: ${tgCfg.webhookSecretConfigured ? 'Configured' : 'Not set'}`
      : tgCfg.lastDeliveryOk === false
        ? `Last delivery failed: ${tgCfg.lastDeliveryError || 'Check token & chat ID'}`
        : `Connected & active · Token source: ${tgCfg.tokenSource || 'saved'} · Webhook secret: ${tgCfg.webhookSecretConfigured ? 'Configured' : 'Not set'}`;
  tgStatusBox.append(el('strong', tgHeadline));
  if (tgCfg.lastDeliveryOk === false && /send messages to the bot|own ID/i.test(tgCfg.lastDeliveryError || '')) {
    tgStatusBox.append(el('small', 'Fix: Click "Detect Chat IDs" below to grab your personal or group Chat ID (not the bot ID), then click Save Telegram Settings.'));
  }
  const fmtAt = iso => (iso ? new Date(iso).toLocaleString() : 'Never');
  tgStatusBox.append(el('small', [
    `Threat: ${fmtAt(tgCfg.lastThreatSentAt)}`,
    `Error Digest: ${fmtAt(tgCfg.lastErrorDigestSentAt)} (${tgCfg.pendingErrorCount || 0} queued)`,
    `Error: ${fmtAt(tgCfg.lastErrorSentAt)}`,
    `Payment: ${fmtAt(tgCfg.lastPaymentSentAt)}`,
    `Signup: ${fmtAt(tgCfg.lastSignupSentAt)}`,
    `Outage: ${fmtAt(tgCfg.lastOutageSentAt)}`,
    `Summary: ${fmtAt(tgCfg.lastSummarySentAt)}`
  ].join(' · ')));
  if (tgVerifyResult) {
    tgStatusBox.append(el('small', tgVerifyResult.ok
      ? `Verified bot: @${tgVerifyResult.bot?.username || 'bot'} (${tgVerifyResult.bot?.firstName || ''}) · Webhook ${tgVerifyResult.webhookReady ? 'secret configured' : 'secret missing'}`
      : `Bot verification failed: ${tgVerifyResult.error || 'Unknown error'}`));
  }
  if (tgWebhookInfo) {
    tgStatusBox.append(el('small', tgWebhookInfo.ok
      ? `Telegram webhook: ${tgWebhookInfo.url || 'Not registered yet'} · Pending updates: ${tgWebhookInfo.pendingUpdateCount || 0}${tgWebhookInfo.lastErrorMessage ? ` · Last webhook error: ${tgWebhookInfo.lastErrorMessage}` : ''}`
      : `Webhook check failed: ${tgWebhookInfo.error || 'Unknown error'}`));
  }

  const syncTgPayload = tg => {
    if (!tg) return;
    if (liveStatusData) liveStatusData.telegram = tg;
    if (overviewData?.opsConfig) overviewData.opsConfig.telegram = tg;
  };

  const tgEnRow = el('label', '', 'broadcast-check-row');
  const tgEnCheck = document.createElement('input');
  tgEnCheck.type = 'checkbox';
  tgEnCheck.checked = Boolean(tgCfg.enabled);
  tgEnRow.append(tgEnCheck, document.createTextNode('Enable Telegram Real-Time Phone Alert Relay'));

  const tgGrid = el('div', '', 'grid-2');
  const botTokPlaceholder = tgCfg.tokenConfigured
    ? `Configured (${tgCfg.tokenSource || 'saved'} · ${tgCfg.tokenMasked || 'hidden'}) — leave blank to keep`
    : '123456789:ABCdefGhIJKlmNoPQRsTUVwxyZ';
  const botTokF = field('Telegram Bot Token', 'botToken', '', { type: 'password', placeholder: botTokPlaceholder, autocomplete: 'new-password' });
  const chatIdF = field('Admin Chat ID', 'chatId', tgCfg.chatId || '', { placeholder: '-100123456789 or 987654321' });
  chatIdF.append(el('small', 'Use a person or group chat ID, not another bot’s ID. Open your bot and send /start first; for group alerts, add the bot to the group.', 'card-sub'));
  tgGrid.append(botTokF, chatIdF);

  const tgExtraGrid = el('div', '', 'grid-2');
  const extraChatsF = field('Extra Admin Chat IDs (comma-separated, optional)', 'extraChatIds', Array.isArray(tgCfg.extraChatIds) ? tgCfg.extraChatIds.join(', ') : '', { placeholder: '111222333, -100999888' });
  const cooldownF = field('Error Alert Cooldown (seconds)', 'errorCooldownSec', String(tgCfg.errorCooldownSec ?? 60), { type: 'number', min: '10', max: '3600' });
  tgExtraGrid.append(extraChatsF, cooldownF);

  // Real-time event subscription toggles
  const eventsWrap = el('div', '', 'stack');
  eventsWrap.append(el('strong', 'Real-Time Notification Events'));
  const eventsGrid = el('div', '', 'tg-events-grid');
  const makeCheck = (lbl, checked) => {
    const row = el('label', '', 'broadcast-check-row');
    const inp = document.createElement('input');
    inp.type = 'checkbox';
    inp.checked = Boolean(checked);
    row.append(inp, document.createTextNode(lbl));
    return { row, inp };
  };
  const errCheck = makeCheck('System Errors & Exceptions', tgCfg.errorAlertsEnabled !== false);
  const apiErrCheck = makeCheck('Provider and API warnings/errors (including worker requests)', tgCfg.apiAlertsEnabled !== false);
  const telemetryCheck=makeCheck('Live system telemetry: requests, admin actions, discovery and all severity levels',tgCfg.telemetryEnabled!==false);
  const threatCheck = makeCheck('🚨 Threats & Critical Errors — Send Immediately (bypass digest interval)', tgCfg.immediateThreatsEnabled !== false);
  const payCheck = makeCheck('Payment Webhooks (Charges & Refunds)', tgCfg.paymentAlertsEnabled !== false);
  const sigCheck = makeCheck('New User Registrations', tgCfg.signupAlertsEnabled !== false);
  const outCheck = makeCheck('AI Worker & Python Outages', tgCfg.outageAlertsEnabled !== false);
  const anoCheck = makeCheck('Security & Rate-Limit Anomalies', tgCfg.anomalyAlertsEnabled !== false);
  const sumCheck = makeCheck('Scheduled Summary Digests', tgCfg.summaryAlertsEnabled !== false);
  const repCheck = makeCheck('Scheduled Performance Reports', tgCfg.reportsEnabled !== false);
  eventsGrid.append(threatCheck.row, errCheck.row, apiErrCheck.row, telemetryCheck.row, payCheck.row, sigCheck.row, outCheck.row, anoCheck.row, sumCheck.row, repCheck.row);
  eventsWrap.append(eventsGrid);

  const threatPolicyNote = el('div', '', 'tg-status-strip');
  threatPolicyNote.append(
    el('strong', 'Alert Priority & Delivery Tiers'),
    el('small', 'Immediate Threats (bypass digest): Security attacks / SSRF / webhook tampering, Database outages, Auth/API credential failures, Payment/billing failures, Runtime crashes & AI spend cap breaches.'),
    el('small', 'Batched Error Digest (follows Error Update Interval): Remote scrape timeouts, search provider 429 fallbacks, validation warnings, and minor application errors — grouped into one message with no phone spam.')
  );
  eventsWrap.append(threatPolicyNote);

  const tgSchedGrid = el('div', '', 'ai-routing-grid');
  const makeTgSel = (lbl, cur, opts) => {
    const w = el('label', '', 'ai-routing-field');
    w.append(el('span', lbl));
    const s = el('select');
    for (const [v, t] of opts) {
      const o = el('option', t); o.value = v; if (v === cur) o.selected = true; s.append(o);
    }
    w.append(s);
    return { w, s };
  };
  const errDigestIntSel = makeTgSel('Non-Threat Error Update Interval', tgCfg.errorDigestInterval || '30m', [
    ['immediate', 'Immediate (each error)'],
    ['5m', 'Every 5 minutes (batched)'],
    ['15m', 'Every 15 minutes (batched)'],
    ['30m', 'Every 30 minutes (Recommended)'],
    ['hourly', 'Hourly (batched)'],
    ['6h', 'Every 6 hours (batched)'],
    ['daily', 'Daily digest (batched)']
  ]);
  const threatCooldownF = field('Threat Dedupe Cooldown (sec)', 'threatCooldownSec', String(tgCfg.threatCooldownSec ?? 60), { type: 'number', min: '15', max: '600' });
  const minSevSel = makeTgSel('Minimum Error Severity', tgCfg.minErrorSeverity || 'error', [
    ['warn', 'Warning & above'],
    ['error', 'Error & Critical'],
    ['critical', 'Critical only']
  ]);
  const sumIntSel = makeTgSel('Activity Summary Interval', tgCfg.summaryInterval || 'daily', [
    ['hourly', 'Hourly'],
    ['6h', 'Every 6 hours'],
    ['daily', 'Daily'],
    ['weekly', 'Weekly']
  ]);
  const repCadSel = makeTgSel('Performance Report Cadence', tgCfg.reportCadence || 'weekly', [
    ['7d', 'Every 7 days'],
    ['weekly', 'Weekly'],
    ['monthly', 'Monthly'],
    ['yearly', 'Yearly']
  ]);
  const telemetryIntervalSel=makeTgSel('Live telemetry digest interval',String(tgCfg.telemetryIntervalSec||300),[['60','1 minute'],['300','5 minutes'],['900','15 minutes'],['1800','30 minutes'],['3600','1 hour']]);
  tgSchedGrid.append(errDigestIntSel.w, threatCooldownF, minSevSel.w, sumIntSel.w, repCadSel.w, telemetryIntervalSel.w);

  // Webhook URL & Registration Controls
  const defaultWebhookUrl = tgCfg.webhookUrlOverride || `${location.origin}/api/telegram/webhook`;
  const whControls = el('div', '', 'tg-webhook-controls');
  whControls.append(el('strong', 'Telegram Bot Webhook Configuration'));
  const whGrid = el('div', '', 'grid-2');
  const webhookUrlF = field('Public HTTPS Webhook URL', 'webhookUrlOverride', defaultWebhookUrl, { placeholder: `${location.origin}/api/telegram/webhook` });
  const webhookPlaceholder = tgCfg.webhookSecretConfigured
    ? 'Configured — leave blank to keep existing secret'
    : 'secret_token_verify';
  const webhookSecF = field('Webhook Secret Token (Recommended)', 'webhookSecret', '', { type: 'password', placeholder: webhookPlaceholder, autocomplete: 'new-password' });
  whGrid.append(webhookUrlF, webhookSecF);

  const whActs = el('div', '', 'actions');
  const callWebhook = async (action, okMsg) => {
    try {
      const res = await api('/api/admin/telegram/webhook', {
        action,
        webhookUrl: webhookUrlF.lastChild.value.trim()
      });
      syncTgPayload(res.telegram);
      if (action === 'info') tgWebhookInfo = res;
      else if (action === 'set') tgWebhookInfo = { ok: true, url: res.url, pendingUpdateCount: 0 };
      else if (action === 'delete') tgWebhookInfo = { ok: true, url: '', pendingUpdateCount: 0 };
      toast(okMsg || 'Webhook updated.');
    } catch (err) {
      tgWebhookInfo = { ok: false, error: err.message };
      toast(err.message || 'Webhook action failed.', true);
    } finally {
      renderCurrentPage();
    }
  };
  whActs.append(
    btn('Register Webhook', () => callWebhook('set', 'Registered Telegram webhook!'), 'btn-secondary btn-sm', 'zap'),
    btn('Check Webhook Info', () => callWebhook('info', 'Fetched live webhook status from Telegram.'), 'btn-soft btn-sm', 'refresh'),
    btn('Copy Webhook URL', async () => {
      const urlVal = webhookUrlF.lastChild.value.trim() || defaultWebhookUrl;
      try { await navigator.clipboard.writeText(urlVal); toast('Copied Telegram webhook URL.'); }
      catch { toast('Copy failed.', true); }
    }, 'btn-soft btn-sm', 'copy'),
    btn('Remove Webhook', () => callWebhook('delete', 'Removed Telegram webhook.'), 'btn-danger btn-sm')
  );
  whControls.append(whGrid, whActs);

  // Save & Verify Bot Actions
  const tgActs = el('div', '', 'actions');
  const saveTgBtn = btn('Save Telegram Settings', async () => {
    saveTgBtn.disabled = true;
    try {
      const tgPatch = {
        enabled: tgEnCheck.checked,
        chatId: chatIdF.querySelector('input').value.trim(),
        extraChatIds: extraChatsF.lastChild.value.split(',').map(x => x.trim()).filter(Boolean),
        errorCooldownSec: Number(cooldownF.lastChild.value) || 60,
        threatCooldownSec: Number(threatCooldownF.lastChild.value) || 60,
        errorDigestInterval: errDigestIntSel.s.value,
        immediateThreatsEnabled: threatCheck.inp.checked,
        minErrorSeverity: minSevSel.s.value,
        summaryInterval: sumIntSel.s.value,
        reportCadence: repCadSel.s.value,
        webhookUrlOverride: webhookUrlF.lastChild.value.trim(),
        errorAlertsEnabled: errCheck.inp.checked,
        apiAlertsEnabled: apiErrCheck.inp.checked,
        telemetryEnabled:telemetryCheck.inp.checked,
        telemetryIntervalSec:Number(telemetryIntervalSel.s.value),
        paymentAlertsEnabled: payCheck.inp.checked,
        signupAlertsEnabled: sigCheck.inp.checked,
        outageAlertsEnabled: outCheck.inp.checked,
        anomalyAlertsEnabled: anoCheck.inp.checked,
        summaryAlertsEnabled: sumCheck.inp.checked,
        reportsEnabled: repCheck.inp.checked
      };
      const newBotToken = botTokF.lastChild.value.trim();
      if (newBotToken) tgPatch.botToken = newBotToken;
      const newWebhookSecret = webhookSecF.lastChild.value.trim();
      if (newWebhookSecret) tgPatch.webhookSecret = newWebhookSecret;
      const res = await api('/api/admin/ops-config', { telegram: tgPatch });
      syncTgPayload(res.opsConfig?.telegram);
      toast('Saved Telegram webhook & notification settings.');
      if (typeof onReload === 'function') onReload();
      else renderCurrentPage();
    } catch (err) { toast(err.message, true); }
    finally { saveTgBtn.disabled = false; }
  }, 'btn-primary', 'check');

  const verifyTgBtn = btn('Verify Bot Token', async () => {
    verifyTgBtn.disabled = true;
    try {
      const res = await api('/api/admin/telegram/verify', {});
      tgVerifyResult = res;
      syncTgPayload(res.telegram);
      toast(`Verified Telegram bot @${res.bot?.username || 'bot'}!`);
    } catch (err) {
      tgVerifyResult = { ok: false, error: err.message };
      toast(err.message, true);
    } finally {
      verifyTgBtn.disabled = false;
      renderCurrentPage();
    }
  }, 'btn-soft', 'shieldCheck');

  const detectChatsBtn = btn('Detect Chat IDs', async () => {
    detectChatsBtn.disabled = true;
    try {
      const res = await api('/api/admin/telegram/detect-chats', {});
      tgDetectedChats = res;
      if (Array.isArray(res.chats) && res.chats.length) {
        toast(`Found ${res.chats.length} Telegram chat(s)! Click one to fill Admin Chat ID.`);
      } else {
        toast('No chats found yet — open your bot in Telegram and send /start first.', true);
      }
    } catch (err) {
      tgDetectedChats = { ok: false, error: err.message, chats: [] };
      toast(err.message || 'Could not detect Telegram chats.', true);
    } finally {
      detectChatsBtn.disabled = false;
      renderCurrentPage();
    }
  }, 'btn-soft', 'search');

  tgActs.append(saveTgBtn, verifyTgBtn, detectChatsBtn);
  if (tgDetectedChats && Array.isArray(tgDetectedChats.chats) && tgDetectedChats.chats.length) {
    const picker = el('div', '', 'tg-status-strip');
    picker.append(el('strong', 'Detected Telegram Chats (click to use):'));
    const pickRow = el('div', '', 'actions');
    for (const c of tgDetectedChats.chats) {
      const tag = `${c.type === 'private' ? 'DM' : 'Group'}: ${c.label} (${c.id})`;
      pickRow.append(btn(`Use ${tag}`, () => {
        chatIdF.querySelector('input').value = c.id;
        toast(`Filled Admin Chat ID with ${c.id} — click Save Telegram Settings.`);
      }, 'btn-secondary btn-sm'));
    }
    picker.append(pickRow);
    tgForm.append(picker);
  }
  if (tgCfg.tokenSource === 'saved') {
    tgActs.append(btn('Clear Saved Token', () => {
      openConfirmDialog({
        title: 'Clear Saved Telegram Bot Token',
        message: 'Remove the saved Telegram bot token from the admin store? Any TELEGRAM_BOT_TOKEN env var will still work as fallback.',
        confirmLabel: 'Clear Token',
        danger: true,
        onConfirm: async () => {
          const res = await api('/api/admin/ops-config', { telegram: { clearBotToken: true } });
          syncTgPayload(res.opsConfig?.telegram);
          tgVerifyResult = null;
          tgWebhookInfo = null;
          toast('Cleared saved Telegram bot token.');
          renderCurrentPage();
        }
      });
    }, 'btn-danger btn-sm'));
  }

  // Real-Time Test Alert Buttons
  const testPanel = el('div', '', 'tg-test-panel');
  testPanel.append(
    el('strong', 'Test Real-Time Phone Alerts'),
    el('small', 'Send a simulated notification to your configured Telegram chat(s) right now:')
  );
  const sendTgTest = async (kind, label) => {
    try {
      const res = await api('/api/admin/telegram/test', { kind });
      syncTgPayload(res.telegram);
      if (overviewData && res.notificationDeliveries) overviewData.notificationDeliveries = res.notificationDeliveries;
      toast(`Sent test ${label} to ${res.delivered || 1} chat(s)!`);
      renderCurrentPage();
    } catch (err) {
      toast(err.message, true);
      if (typeof onReload === 'function') onReload();
    }
  };
  const testActs = el('div', '', 'actions');
  testActs.append(
    btn('Test Threat Alert (Immediate)', () => sendTgTest('threat', 'immediate threat alert'), 'btn-danger btn-sm', 'shieldAlert'),
    btn(tgCfg.pendingErrorCount ? `Flush Error Digest (${tgCfg.pendingErrorCount})` : 'Test Error Digest', () => sendTgTest('error_digest', 'error digest'), 'btn-secondary btn-sm', 'fileText'),
    btn('Test System Error', () => sendTgTest('error', 'system error alert'), 'btn-secondary btn-sm', 'alertTriangle'),
    btn('Test Payment Webhook', () => sendTgTest('payment', 'payment webhook alert'), 'btn-secondary btn-sm', 'zap'),
    btn('Test New User Signup', () => sendTgTest('signup', 'new user registration alert'), 'btn-secondary btn-sm', 'users'),
    btn('Test AI Worker Outage', () => sendTgTest('outage', 'AI worker outage alert'), 'btn-secondary btn-sm', 'activity'),
    btn('Test Security Anomaly', () => sendTgTest('anomaly', 'security anomaly alert'), 'btn-secondary btn-sm', 'shieldCheck'),
    btn('Test Live Telemetry', () => sendTgTest('telemetry','live telemetry digest'), 'btn-secondary btn-sm','fileText'),
    btn('Test Daily Summary', () => sendTgTest('summary', 'daily summary digest'), 'btn-soft btn-sm', 'mail'),
    btn('Test Weekly Report', () => sendTgTest('report', 'weekly report'), 'btn-soft btn-sm', 'fileText')
  );
  testPanel.append(testActs);

  tgForm.append(tgStatusBox, tgEnRow, tgGrid, tgExtraGrid, eventsWrap, tgSchedGrid, whControls, tgActs, testPanel);
  tgCard.append(tgForm);
  return tgCard;
}

function recordPyPingSample(probe) {
  if (!probe) return;
  const st = String(probe.status || 'offline').toLowerCase();
  pyPingHistory.push({
    at: new Date().toISOString(),
    status: st,
    latencyMs: probe.latencyMs ?? null,
    detail: probe.detail || st
  });
  if (pyPingHistory.length > 12) pyPingHistory = pyPingHistory.slice(-12);
}

function stopPyAutoPing() {
  if (pyAutoPingTimer) {
    clearInterval(pyAutoPingTimer);
    pyAutoPingTimer = null;
  }
}

function configurePyAutoPing(sec, runPingFn) {
  stopPyAutoPing();
  pyAutoPingSec = Number(sec) || 0;
  if (pyAutoPingSec > 0 && typeof runPingFn === 'function') {
    pyAutoPingTimer = setInterval(() => {
      if (activePage !== 'status') {
        stopPyAutoPing();
        return;
      }
      runPingFn(true);
    }, pyAutoPingSec * 1000);
  }
}

function el(tag, text = '', className = '') {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function btn(label, onClick, className = 'btn-primary', ico = '') {
  const b = el('button', '', className);
  b.type = 'button';
  if (ico) b.append(iconEl(ico, 15));
  b.append(document.createTextNode(label));
  if (onClick) b.onclick = onClick;
  return b;
}

function field(labelText, name, value = '', attrs = {}) {
  const wrap = el('label');
  wrap.append(el('span', labelText));
  const input = el(attrs.tag || 'input');
  input.name = name;
  if (attrs.tag !== 'textarea') input.type = attrs.type || 'text';
  if (value !== undefined && value !== null) input.value = String(value);
  for (const [k, v] of Object.entries(attrs)) {
    if (k !== 'tag' && k !== 'type') input.setAttribute(k, String(v));
  }
  wrap.append(input);
  return wrap;
}

let toastTimer = null;
function toast(msg, isError = false) {
  const box = $('#admin-toast');
  if (!box) return;
  if (!msg) { box.hidden = true; return; }
  box.textContent = msg;
  box.className = 'admin-toast' + (isError ? ' error' : '');
  box.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, 4500);
}

async function api(url, body) {
  const token = getGmailAccessToken();
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const opts = body !== undefined
    ? { method: 'POST', headers, body: JSON.stringify(body) }
    : { method: 'GET', headers };
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function initials(str = '') {
  const parts = String(str || 'U').trim().split(/\s+/).slice(0, 2);
  return parts.map(p => p[0]?.toUpperCase() || '').join('') || 'U';
}

/* ---------------- AUTHENTICATION ---------------- */
function showLogin(errorMsg = '') {
  currentAdmin = null;
  overviewData = null;
  document.body.classList.remove('auth-checking');
  document.body.classList.add('auth-locked');
  const errEl = $('#admin-auth-error');
  if (errEl) {
    errEl.textContent = errorMsg;
    errEl.hidden = !errorMsg;
  }
}

async function loadOverview(showSpinnerToast = false) {
  try {
    overviewData = await api('/api/admin/overview');
    const k = overviewData.kpis || {};
    if ($('#nav-users-badge')) $('#nav-users-badge').textContent = String(k.totalUsers || 0);
    if ($('#nav-subs-badge')) $('#nav-subs-badge').textContent = String((k.paidSubscribers || 0) + (k.compedOrTrialUsers || 0));
    if ($('#nav-mrr-badge')) $('#nav-mrr-badge').textContent = `$${(k.netPaidMrr || 0).toLocaleString()}`;
    if ($('#nav-broadcast-badge')) {
      const activeAnnCount = (overviewData.announcements || []).filter(a => a.active !== false).length;
      $('#nav-broadcast-badge').textContent = String(activeAnnCount);
    }
    const evBadge = $('#nav-events-badge');
    if (evBadge) {
      const openErrCount = Number(overviewData.unresolvedErrorCount || 0);
      evBadge.textContent = String(openErrCount);
      evBadge.classList.toggle('danger', openErrCount > 0);
    }
    const dbPill = $('#topbar-db-pill');
    if (dbPill) {
      const h = overviewData.systemHealth || {};
      const label = h.supabaseConfigured
        ? (h.supabaseConnected ? `Supabase · ${h.supabaseLatencyMs}ms` : 'Supabase Offline')
        : 'Local Store';
      const syncTime = new Date(overviewData.generatedAt || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const dot = el('i', '', 'dot');
      dbPill.replaceChildren(dot, document.createTextNode(` ${label} · ${syncTime}`));
    }
    const navStatusBadge = $('#nav-status-badge');
    if (navStatusBadge) {
      const pyH = overviewData.pythonWorkerHealth || {};
      const gmH = overviewData.geminiApiHealth || {};
      const hfH = overviewData.huggingfaceHealth || {};
      const aiPaused = Boolean(overviewData.aiSpending?.paused);
      const anyOutage = (pyH.configured && pyH.status === 'outage') || (hfH.configured && hfH.status === 'outage') || gmH.status === 'outage';
      const anyWarn = aiPaused || gmH.status === 'degraded' || (pyH.configured && pyH.status !== 'operational') || (hfH.configured && hfH.status !== 'operational');
      navStatusBadge.textContent = anyOutage ? 'Down' : (anyWarn ? 'Warn' : 'Live');
      navStatusBadge.classList.remove('ok', 'warn', 'danger');
      navStatusBadge.classList.add(anyOutage ? 'danger' : (anyWarn ? 'warn' : 'ok'));
    }
    const navAiBadge = $('#nav-ai-models-badge');
    if (navAiBadge) {
      const hfH = overviewData.huggingfaceHealth || {};
      const pyH = overviewData.pythonWorkerHealth || {};
      const hfBad = hfH.configured && hfH.status === 'outage';
      const hfWarn = hfH.configured && hfH.status === 'degraded';
      const pyBad = pyH.configured && (pyH.status === 'outage' || pyH.status === 'degraded');
      const activeHfCount = Array.isArray(hfH.models) ? hfH.models.filter(m => m.configured).length : 0;
      navAiBadge.textContent = hfBad ? 'Issue' : (hfWarn || pyBad ? 'Warn' : (activeHfCount > 0 ? `${activeHfCount} HF` : 'Gemini'));
      navAiBadge.classList.remove('ok', 'warn', 'danger');
      navAiBadge.classList.add(hfBad ? 'danger' : (hfWarn || pyBad ? 'warn' : 'ok'));
    }
    renderCurrentPage();
    if (activeDrawerUserId) {
      const updatedUser = (overviewData.users || []).find(u => u.id === activeDrawerUserId);
      if (updatedUser) openCrmDrawer(updatedUser);
      else closeDrawer();
    }
    if (showSpinnerToast) toast('Refreshed live customer, usage, and revenue metrics.');
  } catch (err) {
    if (/401|403|authorized|Sign in/i.test(err.message)) {
      showLogin(err.message);
    } else {
      toast(err.message, true);
    }
  }
}

function enterAdminShell(user) {
  currentAdmin = user;
  document.body.classList.remove('auth-checking', 'auth-locked');
  if ($('#sidebar-admin-name')) $('#sidebar-admin-name').textContent = user.name || 'Super Admin';
  if ($('#sidebar-admin-email')) $('#sidebar-admin-email').textContent = user.email || 'admin@jobhunta.com';
  initGmailAuth(() => { if (activePage === 'broadcast' && overviewData) renderCurrentPage(); }).catch(() => {});
  syncRoute();
  loadOverview(false);
}

$('#admin-pwd-toggle').onclick = () => {
  const inp = $('#admin-password');
  const show = inp.type === 'password';
  inp.type = show ? 'text' : 'password';
  $('#admin-pwd-toggle').replaceChildren(iconEl(show ? 'eyeOff' : 'eye', 17));
};

$('#admin-login-form').onsubmit = async e => {
  e.preventDefault();
  const form = e.currentTarget;
  const submit = $('#admin-login-submit');
  const errEl = $('#admin-auth-error');
  errEl.hidden = true;
  submit.disabled = true;
  submit.textContent = 'Verifying Admin Access…';
  try {
    const fd = new FormData(form);
    const data = await api('/api/auth/login', {
      email: String(fd.get('email') || '').trim(),
      password: String(fd.get('password') || '')
    });
    if (!data.user?.isAdmin) {
      await api('/api/auth/logout', {}).catch(() => { });
      throw new Error('Access denied: This account does not have Super Admin privileges.');
    }
    if (form && typeof form.reset === 'function') form.reset();
    enterAdminShell(data.user);
  } catch (err) {
    errEl.textContent = err.message;
    errEl.hidden = false;
  } finally {
    submit.disabled = false;
    submit.textContent = 'Sign In to cPanel';
  }
};

$('#admin-logout-btn').onclick = async () => {
  try { await api('/api/auth/logout', {}); } catch { }
  closeDrawer();
  showLogin();
};

/* ---------------- NAVIGATION & TOPBAR ---------------- */
const VALID_PAGES = ['overview', 'users', 'subscriptions', 'monetization', 'plans', 'telemetry', 'broadcast', 'events', 'notifications', 'system', 'ai-models', 'status'];

function syncRoute() {
  document.body.classList.remove('nav-open');
  closeDrawer();
  const hash = location.hash.replace(/^#/, '');
  activePage = VALID_PAGES.includes(hash) ? hash : 'overview';
  for (const a of document.querySelectorAll('#admin-nav a, #admin-mobile-nav a')) {
    a.classList.toggle('active', a.dataset.page === activePage);
  }
  if (overviewData) renderCurrentPage();
}

window.addEventListener('hashchange', syncRoute);
window.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    closeDrawer();
    document.body.classList.remove('nav-open');
  }
});
if ($('#admin-toast')) {
  $('#admin-toast').onclick = () => { $('#admin-toast').hidden = true; };
}
$('#menu-toggle').onclick = () => document.body.classList.toggle('nav-open');
$('#sidebar-close').onclick = () => document.body.classList.remove('nav-open');
$('#sidebar-backdrop').onclick = () => document.body.classList.remove('nav-open');
$('#topbar-refresh').onclick = () => loadOverview(true);
$('#topbar-create-user').onclick = () => openCreateUserModal();

$('#topbar-user-search').oninput = e => {
  userQuery = e.target.value;
  if (activePage !== 'users') {
    location.hash = '#users';
  } else {
    renderCurrentPage();
  }
};

/* ---------------- SVG CHART & BAR HELPERS ---------------- */
function buildTrendSvg(series = [], key = 'searches') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 700 210');
  svg.setAttribute('class', 'chart-svg');

  const vals = series.map(s => Number(s[key]) || 0);
  const maxVal = Math.max(1, ...vals);
  const padL = 44; const padR = 14; const padT = 18; const padB = 30;
  const w = 700 - padL - padR;
  const h = 210 - padT - padB;

  for (let i = 0; i <= 3; i++) {
    const y = padT + (h * i) / 3;
    const ln = document.createElementNS(ns, 'line');
    ln.setAttribute('x1', String(padL));
    ln.setAttribute('x2', String(700 - padR));
    ln.setAttribute('y1', String(y));
    ln.setAttribute('y2', String(y));
    ln.setAttribute('stroke', '#e2ebe8');
    ln.setAttribute('stroke-dasharray', '3,3');
    svg.append(ln);

    const tv = Math.round(maxVal * (1 - i / 3));
    const tx = document.createElementNS(ns, 'text');
    tx.setAttribute('x', String(padL - 7));
    tx.setAttribute('y', String(y + 4));
    tx.setAttribute('text-anchor', 'end');
    tx.setAttribute('fill', '#64748b');
    tx.setAttribute('font-size', '11');
    tx.textContent = key === 'revenueUsd' ? `$${tv}` : String(tv);
    svg.append(tx);
  }

  const slot = w / Math.max(1, series.length);
  const barW = Math.min(30, Math.max(12, slot * 0.56));
  series.forEach((pt, idx) => {
    const v = Number(pt[key]) || 0;
    const bh = Math.max(v > 0 ? 4 : 1.5, (v / maxVal) * h);
    const x = padL + idx * slot + (slot - barW) / 2;
    const y = padT + h - bh;

    const r = document.createElementNS(ns, 'rect');
    r.setAttribute('x', String(x));
    r.setAttribute('y', String(y));
    r.setAttribute('width', String(barW));
    r.setAttribute('height', String(bh));
    r.setAttribute('rx', '6');
    r.setAttribute('fill', idx === series.length - 1 ? '#059669' : '#34d399');
    const ttl = document.createElementNS(ns, 'title');
    ttl.textContent = `${pt.date}: ${key === 'revenueUsd' ? '$' + v : v}`;
    r.append(ttl);
    svg.append(r);

    if (idx % 2 === 0 || idx === series.length - 1) {
      const lbl = document.createElementNS(ns, 'text');
      lbl.setAttribute('x', String(x + barW / 2));
      lbl.setAttribute('y', '200');
      lbl.setAttribute('text-anchor', 'middle');
      lbl.setAttribute('fill', '#64748b');
      lbl.setAttribute('font-size', '10.5');
      lbl.textContent = String(pt.date || '').slice(5);
      svg.append(lbl);
    }
  });
  return svg;
}

function makeKpiCard(label, val, sub, ico = 'barChart', tone = '') {
  const c = el('article', '', 'kpi-card');
  const top = el('div', '', 'kpi-top');
  const ic = el('span', '', 'kpi-ico' + (tone ? ' ' + tone : ''));
  ic.append(iconEl(ico, 18));
  top.append(el('span', label), ic);
  c.append(top, el('div', String(val), 'kpi-val'), el('div', sub, 'kpi-sub'));
  return c;
}

function makeBarList(rows = []) {
  const wrap = el('div', '', 'bar-list');
  const max = Math.max(1, ...rows.map(r => r.count || 0));
  for (const r of rows) {
    const item = el('div', '', 'bar-item');
    const top = el('div', '', 'bar-top');
    top.append(el('span', r.label), el('strong', `${r.count}${r.suffix || ''}`));
    const track = el('div', '', 'bar-track');
    const fill = el('div', '', 'bar-fill');
    fill.style.width = `${Math.round(((r.count || 0) / max) * 100)}%`;
    if (r.color) fill.style.background = r.color;
    track.append(fill);
    item.append(top, track);
    wrap.append(item);
  }
  return wrap;
}

function downloadCsv(filename, cols, rows) {
  const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = [cols.join(','), ...rows.map(r => r.map(esc).join(','))].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

function exportUsersCsv(users = []) {
  downloadCsv(
    `jobhunta-crm-accounts-${new Date().toISOString().slice(0, 10)}.csv`,
    ['ID', 'Name', 'Email', 'Plan', 'BillingType', 'BillingCycle', 'MonthlyUSD', 'Status', 'SubscriptionStatus', 'SearchesToday', 'LeadsToday', 'EmailsToday', 'SavedLeads', 'VerifiedEmails', 'AuditedLeads', 'OutreachSent', 'GmailMailbox', 'Persona', 'CreatedAt'],
    users.map(u => [
      u.id, u.name, u.email, u.tier, u.billingType, u.billingCycle || 'monthly', u.monthlyUsd, u.status, u.subscriptionStatus || '',
      u.searchesToday, u.resultsToday, u.emailsToday, u.leadsCount, u.leadsWithEmail,
      u.auditedCount, u.outreachSentCount, u.gmailConnected ? u.gmailMailbox : '', u.persona, u.createdAt || ''
    ])
  );
}

function exportTransactionsCsv(txs = []) {
  downloadCsv(
    `jobhunta-transactions-${new Date().toISOString().slice(0, 10)}.csv`,
    ['ID', 'Time', 'Kind', 'Email', 'Tier', 'BillingCycle', 'AmountUSD', 'Currency', 'Provider', 'Reference'],
    txs.map(t => [t.id, t.time, t.kind, t.email, t.tier, t.billingCycle || 'monthly', t.amountUsd, t.currency || 'USD', t.provider, t.reference || ''])
  );
}

function exportAuditCsv(logs = []) {
  downloadCsv(
    `jobhunta-audit-log-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Time', 'Action', 'Actor', 'Target', 'Details'],
    logs.map(l => [l.time, l.action, l.actorEmail, l.targetEmail || '', l.details || ''])
  );
}

function exportErrorEventsCsv(events = []) {
  downloadCsv(
    `jobhunta-error-events-${new Date().toISOString().slice(0, 10)}.csv`,
    ['FirstSeen', 'LastSeen', 'Count', 'Resolved', 'Severity', 'Source', 'Status', 'Method', 'Route', 'Page', 'UserEmail', 'Message', 'Stack'],
    events.map(e => [
      e.time || '',
      e.lastSeenAt || e.time || '',
      e.count || 1,
      e.resolved ? 'yes' : 'no',
      e.severity || 'error',
      e.source || 'server',
      e.status || '',
      e.method || '',
      e.route || '',
      e.page || '',
      e.userEmail || 'anonymous',
      e.message || '',
      e.stack || ''
    ])
  );
}

function exportApiLogsCsv(logs = []) {
  downloadCsv(
    `jobhunta-api-logs-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Time', 'Severity', 'Service', 'Endpoint', 'Method', 'Status', 'LatencyMs', 'Tokens', 'Source', 'Message'],
    logs.map(l => [l.time, l.severity || 'info', l.service, l.endpoint, l.method, l.status, l.latencyMs, l.tokens, l.source, l.message || ''])
  );
}

function exportBroadcastsCsv(announcements = []) {
  downloadCsv(
    `jobhunta-broadcasts-${new Date().toISOString().slice(0, 10)}.csv`,
    ['ID', 'Title', 'TargetTier', 'Active', 'CreatedAt', 'Message'],
    announcements.map(a => [a.id, a.title, a.targetTier || 'all', a.active !== false, a.createdAt, a.message || ''])
  );
}

function exportBroadcastMailCsv(campaigns = []) {
  downloadCsv(
    `jobhunta-broadcast-mail-${new Date().toISOString().slice(0, 10)}.csv`,
    ['ID', 'Subject', 'Audience', 'TestOnly', 'Recipients', 'Sent', 'Failed', 'Provider', 'Sender', 'SentBy', 'CreatedAt'],
    campaigns.map(c => [
      c.id || '',
      c.subject || '',
      c.audience || 'all',
      c.testOnly ? 'yes' : 'no',
      c.recipientCount ?? 0,
      c.sentCount ?? 0,
      c.failedCount ?? 0,
      c.provider || '',
      c.senderEmail || '',
      c.sentBy || '',
      c.createdAt || ''
    ])
  );
}

function exportPaystackLogsCsv(entries = []) {
  downloadCsv(
    `jobhunta-paystack-logs-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Time', 'Kind', 'Event', 'Status', 'Reference', 'Email', 'Tier', 'BillingCycle', 'AmountUSD', 'Currency', 'CustomerCode', 'SubscriptionCode', 'Source', 'Message'],
    entries.map(e => [
      e.time || '',
      e.kind || '',
      e.event || '',
      e.status || '',
      e.reference || '',
      e.email || '',
      e.tier || '',
      e.billingCycle || 'monthly',
      e.amountUsd ?? 0,
      e.currency || 'USD',
      e.customerCode || '',
      e.subscriptionCode || '',
      e.source || '',
      e.message || ''
    ])
  );
}

function exportB2bCsv(records = []) {
  downloadCsv(
    `jobhunta-b2b-index-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Name', 'Industry', 'City', 'Website', 'Email', 'EmailStatus', 'Platform', 'AuditScore'],
    records.map(r => [
      r.name || '',
      r.industry || '',
      r.city || '',
      r.website || '',
      r.email || '',
      r.emailStatus || '',
      r.platform || '',
      r.auditScore ?? ''
    ])
  );
}

function openConfirmDialog({ title = 'Confirm Action', message = '', confirmLabel = 'Confirm', danger = false, onConfirm }) {
  const dlg = $('#admin-dialog');
  if (!dlg) return;
  $('#dialog-title').textContent = title;
  const wrap = el('div', '', 'stack');
  const msgP = el('p', message);
  msgP.style.margin = '0';
  msgP.style.color = 'var(--muted)';
  const acts = el('div', '', 'actions');
  acts.style.justifyContent = 'flex-end';
  const cancelBtn = btn('Cancel', () => dlg.close(), 'btn-secondary');
  const okBtn = btn(confirmLabel, async () => {
    okBtn.disabled = true;
    try {
      await onConfirm();
      dlg.close();
    } catch (err) {
      toast(err?.message || 'Action failed.', true);
    } finally {
      okBtn.disabled = false;
    }
  }, danger ? 'btn-danger' : 'btn-primary');
  acts.append(cancelBtn, okBtn);
  wrap.append(msgP, acts);
  $('#dialog-body').replaceChildren(wrap);
  dlg.showModal();
}

/* ---------------- SLIDE-OVER CRM ACCOUNT DRAWER ---------------- */
function closeDrawer() {
  activeDrawerUserId = null;
  const drawer = $('#crm-drawer');
  const backdrop = $('#drawer-backdrop');
  if (drawer) drawer.hidden = true;
  if (backdrop) backdrop.hidden = true;
}
$('#drawer-close').onclick = closeDrawer;
$('#drawer-backdrop').onclick = closeDrawer;

function openCrmDrawer(rawUser) {
  const u = (overviewData?.users || []).find(item => item.id === rawUser?.id) || rawUser;
  if (!u) return;
  activeDrawerUserId = u.id;
  $('#drawer-title').textContent = u.name || u.email.split('@')[0];
  $('#drawer-subtitle').textContent = `${u.email} · ID: ${String(u.id).slice(0, 12)}…`;

  const body = $('#drawer-body');
  const meterBox = el('div', '', 'meter-box');
  meterBox.append(el('strong', `Live Today Quotas & Pipeline (${u.tierLabel})`));
  for (const [lbl, used, lim] of [
    ['Searches Today', u.searchesToday, u.dailySearchLimit],
    ['Leads Scraped Today', u.resultsToday, u.dailyResultLimit],
    ['Outreach Emails Today', u.emailsToday, u.dailyEmailLimit],
    ['Omnichannel Searches Today', u.advancedSearchesToday || 0, u.dailyAdvancedSearchLimit]
  ]) {
    const line = el('div', '', 'meter-line');
    const top = el('div', '', 'meter-top');
    const pct = lim === null ? 100 : (lim === 0 ? 0 : Math.min(100, Math.round((used / Math.max(1, lim)) * 100)));
    top.append(el('span', lbl), el('strong', lim === null ? `${used} / Unlimited` : `${used} / ${lim} (${pct}%)`));
    const bar = el('div', '', 'meter-bar');
    const fill = el('i');
    fill.style.width = `${lim === null ? 100 : Math.max(pct, used > 0 ? 4 : 0)}%`;
    if (lim !== null && pct >= 90) fill.style.background = '#dc2626';
    bar.append(fill);
    line.append(top, bar);
    meterBox.append(line);
  }
  const pipeNote = el('div', `Saved Leads: ${u.leadsCount} (${u.leadsWithEmail} w/ email) · Audits: ${u.auditedCount} · Sent Threads: ${u.outreachSentCount} · Interested: ${u.interestedCount} · Gmail: ${u.gmailConnected ? u.gmailMailbox : 'Not linked'}`);
  pipeNote.style.fontSize = '12px';
  pipeNote.style.color = 'var(--muted)';
  meterBox.append(pipeNote);

  const psCard = el('div', '', 'drawer-section-card');
  psCard.append(el('h3', 'Paystack & Subscription Lifecycle'));
  const kv = el('div', '', 'kv-grid');
  for (const [kLbl, kVal] of [
    ['Subscription State', u.subscriptionStatus || (u.billingType === 'paid' ? 'active' : u.billingType)],
    ['Billing Cycle', u.billingCycle === 'annual' ? 'Annual (20% off)' : 'Monthly'],
    ['Last Payment Ref', u.lastPaymentRef || '—'],
    ['Paystack Sub Code', u.paystackSubscriptionCode || '—'],
    ['Customer Code', u.paystackCustomerCode || '—'],
    ['Last Verified', u.lastVerifiedAt ? new Date(u.lastVerifiedAt).toLocaleDateString() : '—'],
    ['Manual Override By', u.manualOverrideBy ? `${u.manualOverrideBy} (${u.manualOverrideAt ? new Date(u.manualOverrideAt).toLocaleDateString() : ''})` : 'None'],
    ['Override Reason', u.overrideReason || '—']
  ]) {
    const cell = el('div', '', 'kv-item');
    cell.append(el('small', kLbl), el('strong', String(kVal)));
    kv.append(cell);
  }
  psCard.append(kv);

  const userTxs = (overviewData?.transactions || []).filter(t => t.userId === u.id || (t.email && t.email.toLowerCase() === String(u.email || '').toLowerCase())).slice(0, 5);
  if (userTxs.length) {
    const txBox = el('div', '', 'drawer-section-card');
    txBox.append(el('h3', `Recent Customer Transactions (${userTxs.length})`));
    for (const tx of userTxs) {
      const row = el('div', '', 'feed-row');
      row.append(
        el('span', `${tx.kind === 'refund' ? 'REFUND' : 'PAID'} $${tx.amountUsd} (${tx.billingCycle || 'monthly'}) · ${tx.provider}`),
        el('small', new Date(tx.time).toLocaleDateString())
      );
      txBox.append(row);
    }
    psCard.append(txBox);
  }

  const form = el('form', '', 'stack');
  const nameF = field('Customer Full Name', 'name', u.name || '');

  const g1 = el('div', '', 'grid-2');
  g1.style.marginBottom = '0';
  const tierWrap = el('label', '');
  tierWrap.append(el('span', 'Subscription Plan'));
  const tierSel = el('select');
  for (const t of overviewData?.tierCatalog || []) {
    const optLabel = t.key === 'basic' || String(t.displayLabel).includes(t.price)
      ? t.displayLabel
      : `${t.displayLabel} · ${t.price}`;
    const opt = new Option(optLabel, t.key);
    if (t.key === u.tier) opt.selected = true;
    tierSel.append(opt);
  }
  tierWrap.append(tierSel);

  const billWrap = el('label', '');
  billWrap.append(el('span', 'Billing Status'));
  const billSel = el('select');
  for (const [v, l] of [['paid', 'Paid Subscriber (MRR)'], ['trial', 'Timed Trial'], ['comped', 'Comped / Partner VIP'], ['free', 'Free Plan']]) {
    const opt = new Option(l, v);
    if (v === u.billingType) opt.selected = true;
    billSel.append(opt);
  }
  billWrap.append(billSel);
  g1.append(tierWrap, billWrap);

  const gCycle = el('div', '', 'grid-3');
  const cycleWrap = el('label', '');
  cycleWrap.append(el('span', 'Billing Cycle'));
  const cycleSel = el('select');
  cycleSel.append(new Option('Monthly', 'monthly'), new Option('Annual (20% Off)', 'annual'));
  cycleSel.value = u.billingCycle === 'annual' ? 'annual' : 'monthly';
  cycleWrap.append(cycleSel);
  const trialDaysLeft = u.trialEndsAt ? Math.max(1, Math.ceil((Date.parse(u.trialEndsAt) - Date.now()) / 86400000)) : 7;
  const trialF = field('Trial Days', 'trialDays', trialDaysLeft, { type: 'number', min: 0, max: 365 });
  const priceF = field('MRR Paid ($/mo)', 'monthlyPricePaid', u.monthlyUsd ?? 0, { type: 'number', min: 0, max: 9999, step: '0.01' });
  gCycle.append(cycleWrap, trialF, priceF);

  const gSub = el('div', '', 'grid-2');
  gSub.style.marginBottom = '0';
  const subStWrap = el('label', '');
  subStWrap.append(el('span', 'Subscription State'));
  const subStSel = el('select');
  for (const [v, l] of [
    ['active', 'Active'],
    ['trialing', 'Trialing'],
    ['manual_override', 'Manual Override'],
    ['past_due', 'Past Due'],
    ['payment_failed', 'Payment Failed'],
    ['not_renewing', 'Not Renewing'],
    ['disabled', 'Disabled']
  ]) {
    subStSel.append(new Option(l, v));
  }
  subStSel.value = u.subscriptionStatus || (u.billingType === 'trial' ? 'trialing' : 'active');
  subStWrap.append(subStSel);
  const reasonF = field('Override Reason (Logged)', 'overrideReason', u.overrideReason || '', { placeholder: 'e.g. Manual bank verification' });
  gSub.append(subStWrap, reasonF);

  const g3 = el('div', '', 'grid-3');
  const bS = field('+Bonus Searches', 'bonusSearches', u.bonusSearches || 0, { type: 'number', min: 0 });
  const bL = field('+Bonus Leads', 'bonusResults', u.bonusResults || 0, { type: 'number', min: 0 });
  const bE = field('+Bonus Emails', 'bonusEmails', u.bonusEmails || 0, { type: 'number', min: 0 });
  g3.append(bS, bL, bE);

  const g4 = el('div', '', 'grid-2');
  g4.style.marginBottom = '0';
  const stWrap = el('label', '');
  stWrap.append(el('span', 'Account State'));
  const stSel = el('select');
  stSel.append(new Option('Active', 'active'), new Option('Suspended (Blocked)', 'suspended'));
  stSel.value = u.status || 'active';
  stWrap.append(stSel);
  const pwdF = field('Reset Password (Optional)', 'newPassword', '', { placeholder: 'Min 6 chars to reset' });
  g4.append(stWrap, pwdF);

  const notesF = field('Internal CRM Notes', 'notes', u.notes || '', { tag: 'textarea', rows: 3, placeholder: 'Billing history, onboarding notes, upsell context…' });

  const acts = el('div', '', 'drawer-sticky-actions');
  const saveBtn = btn('Save Changes', null, 'btn-primary', 'check');
  saveBtn.type = 'submit';
  const resetBtn = btn('Reset Quotas', async () => {
    try {
      await api('/api/admin/reset-quota', { userId: u.id });
      toast(`Reset daily quotas to 0 for ${u.email}.`);
      loadOverview(false);
    } catch (err) { toast(err.message, true); }
  }, 'btn-soft', 'refresh');
  const cancelBtn = btn('Close', closeDrawer, 'btn-secondary');

  acts.append(saveBtn, resetBtn, cancelBtn);
  if (String(u.email).toLowerCase() !== 'admin@jobhunta.com') {
    acts.append(btn('Delete', () => {
      openConfirmDialog({
        title: 'Delete Customer Account',
        message: `Permanently delete ${u.email} and all their workspace data and saved leads? This cannot be undone.`,
        confirmLabel: 'Delete Permanently',
        danger: true,
        onConfirm: async () => {
          await api('/api/admin/delete-user', { userId: u.id });
          toast(`Deleted ${u.email}.`);
          closeDrawer();
          loadOverview(false);
        }
      });
    }, 'btn-danger'));
  }

  form.append(nameF, g1, gCycle, gSub, g3, g4, notesF, acts);
  form.onsubmit = async e => {
    e.preventDefault();
    saveBtn.disabled = true;
    try {
      await api('/api/admin/user-update', {
        userId: u.id,
        name: nameF.lastChild.value.trim(),
        tier: tierSel.value,
        billingType: billSel.value,
        billingCycle: cycleSel.value,
        subscriptionStatus: subStSel.value,
        overrideReason: reasonF.lastChild.value.trim(),
        trialDays: Number(trialF.lastChild.value) || 0,
        monthlyPricePaid: Number(priceF.lastChild.value) || 0,
        bonusSearches: Number(bS.lastChild.value) || 0,
        bonusResults: Number(bL.lastChild.value) || 0,
        bonusEmails: Number(bE.lastChild.value) || 0,
        status: stSel.value,
        newPassword: pwdF.lastChild.value.trim(),
        notes: notesF.lastChild.value.trim()
      });
      toast(`Saved CRM changes for ${u.email}.`);
      closeDrawer();
      loadOverview(false);
    } catch (err) {
      toast(err.message, true);
    } finally {
      saveBtn.disabled = false;
    }
  };

  body.replaceChildren(meterBox, psCard, form);
  $('#drawer-backdrop').hidden = false;
  $('#crm-drawer').hidden = false;
}

/* ---------------- CREATE NEW ACCOUNT MODAL ---------------- */
const dialog = $('#admin-dialog');
$('#dialog-close').onclick = () => dialog.close();

function openCreateUserModal() {
  $('#dialog-title').textContent = 'Create Customer / Team Account';
  const form = el('form', '', 'stack');
  const fName = field('Full Name', 'name', '', { placeholder: 'e.g. Sarah Jenkins', required: 'true' });
  const fEmail = field('Email Address', 'email', '', { type: 'email', placeholder: 'sarah@agency.com', required: 'true' });
  const fPwd = field('Initial Password', 'password', '', { placeholder: 'Minimum 6 characters', required: 'true' });

  const row = el('div', '', 'grid-2');
  row.style.marginBottom = '0';
  const tWrap = el('label'); tWrap.append(el('span', 'Starting Plan'));
  const tSel = el('select');
  for (const t of overviewData?.tierCatalog || [
    { key: 'basic', displayLabel: 'Basic (Free)' },
    { key: 'silver', displayLabel: 'Silver ($29/mo)' },
    { key: 'gold', displayLabel: 'Gold ($79/mo)' },
    { key: 'premium', displayLabel: 'Premium ($199/mo)' },
    { key: 'diamond', displayLabel: 'Diamond ($499/mo)' }
  ]) {
    tSel.append(new Option(t.displayLabel, t.key));
  }
  tWrap.append(tSel);

  const bWrap = el('label'); bWrap.append(el('span', 'Billing Type'));
  const bSel = el('select');
  bSel.append(new Option('Free', 'free'), new Option('Paid Subscriber', 'paid'), new Option('Timed Trial (7d)', 'trial'), new Option('Comped VIP', 'comped'));
  bWrap.append(bSel);
  row.append(tWrap, bWrap);

  const fNotes = field('CRM Notes (Optional)', 'notes', '', { placeholder: 'Onboarded via direct sales…' });
  const submit = btn('Create Account', null, 'btn-primary btn-lg', 'plus');
  submit.type = 'submit';
  form.append(fName, fEmail, fPwd, row, fNotes, submit);

  form.onsubmit = async e => {
    e.preventDefault();
    submit.disabled = true;
    try {
      await api('/api/admin/create-user', {
        name: fName.lastChild.value.trim(),
        email: fEmail.lastChild.value.trim(),
        password: fPwd.lastChild.value,
        tier: tSel.value,
        billingType: bSel.value,
        trialDays: 7,
        notes: fNotes.lastChild.value.trim()
      });
      dialog.close();
      toast('Created new customer account!');
      location.hash = '#users';
      loadOverview(false);
    } catch (err) {
      toast(err.message, true);
    } finally {
      submit.disabled = false;
    }
  };

  $('#dialog-body').replaceChildren(form);
  dialog.showModal();
}

function openManualOverrideModal(preselectedUser = null) {
  const users = overviewData?.users || [];
  if (!users.length) {
    toast('No customer accounts available to override.', true);
    return;
  }
  const initialUser = preselectedUser || users[0];
  $('#dialog-title').textContent = preselectedUser
    ? `Manual Plan Override · ${initialUser.email}`
    : 'Manual Plan & Subscription Override';

  const form = el('form', '', 'stack');
  const uWrap = el('label');
  uWrap.append(el('span', 'Customer Account'));
  const uSel = el('select');
  for (const usr of users) {
    uSel.append(new Option(`${usr.name || usr.email} (${usr.email}) — ${usr.tierLabel}`, usr.id));
  }
  uSel.value = initialUser.id;
  uWrap.append(uSel);

  const gPlan = el('div', '', 'grid-2');
  gPlan.style.marginBottom = '0';
  const tWrap = el('label'); tWrap.append(el('span', 'Target Plan Tier'));
  const tSel = el('select');
  for (const t of overviewData?.tierCatalog || []) {
    tSel.append(new Option(`${t.displayLabel} · ${t.price}`, t.key));
  }
  tWrap.append(tSel);

  const bWrap = el('label'); bWrap.append(el('span', 'Billing Type'));
  const bSel = el('select');
  for (const [v, l] of [['paid', 'Paid Subscriber'], ['comped', 'Comped / Partner VIP'], ['trial', 'Timed Trial'], ['free', 'Free Plan']]) {
    bSel.append(new Option(l, v));
  }
  bWrap.append(bSel);
  gPlan.append(tWrap, bWrap);

  const gSub = el('div', '', 'grid-3');
  const cyWrap = el('label'); cyWrap.append(el('span', 'Billing Cycle'));
  const cySel = el('select');
  cySel.append(new Option('Monthly', 'monthly'), new Option('Annual (20% Off)', 'annual'));
  cyWrap.append(cySel);

  const stWrap = el('label'); stWrap.append(el('span', 'Subscription State'));
  const stSel = el('select');
  for (const [v, l] of [
    ['active', 'Active'],
    ['manual_override', 'Manual Override'],
    ['trialing', 'Trialing'],
    ['past_due', 'Past Due'],
    ['payment_failed', 'Payment Failed'],
    ['not_renewing', 'Not Renewing'],
    ['disabled', 'Disabled']
  ]) {
    stSel.append(new Option(l, v));
  }
  stWrap.append(stSel);

  const mrrF = field('MRR Paid ($/mo)', 'monthlyPricePaid', initialUser.monthlyUsd ?? 0, { type: 'number', min: 0, max: 9999, step: '0.01' });
  gSub.append(cyWrap, stWrap, mrrF);

  const gExtra = el('div', '', 'grid-3');
  const bSearch = field('+Bonus Searches', 'bonusSearches', initialUser.bonusSearches || 0, { type: 'number', min: 0 });
  const bLead = field('+Bonus Leads', 'bonusResults', initialUser.bonusResults || 0, { type: 'number', min: 0 });
  const trialF = field('Trial Days (if Trial)', 'trialDays', 14, { type: 'number', min: 0, max: 365 });
  gExtra.append(bSearch, bLead, trialF);

  const gCodes = el('div', '', 'grid-2');
  gCodes.style.marginBottom = '0';
  const cusCodeF = field('Paystack Customer Code (Optional)', 'paystackCustomerCode', initialUser.paystackCustomerCode || '', { placeholder: 'CUS_...' });
  const subCodeF = field('Paystack Sub Code (Optional)', 'paystackSubscriptionCode', initialUser.paystackSubscriptionCode || '', { placeholder: 'SUB_...' });
  gCodes.append(cusCodeF, subCodeF);

  const reasonF = field('Override Audit Reason', 'overrideReason', initialUser.overrideReason || '', { placeholder: 'e.g. Verified Paystack bank transfer / Enterprise partner SLA', required: 'true' });

  const populateForUser = uid => {
    const usr = users.find(x => x.id === uid) || initialUser;
    tSel.value = usr.tier || 'basic';
    bSel.value = usr.billingType || 'free';
    cySel.value = usr.billingCycle === 'annual' ? 'annual' : 'monthly';
    stSel.value = usr.subscriptionStatus || (usr.billingType === 'paid' ? 'active' : 'manual_override');
    mrrF.lastChild.value = usr.monthlyUsd ?? 0;
    bSearch.lastChild.value = usr.bonusSearches || 0;
    bLead.lastChild.value = usr.bonusResults || 0;
    cusCodeF.lastChild.value = usr.paystackCustomerCode || '';
    subCodeF.lastChild.value = usr.paystackSubscriptionCode || '';
    reasonF.lastChild.value = usr.overrideReason || '';
  };
  populateForUser(initialUser.id);
  uSel.onchange = () => populateForUser(uSel.value);

  const acts = el('div', '', 'actions');
  acts.style.justifyContent = 'flex-end';
  const cancelBtn = btn('Cancel', () => dialog.close(), 'btn-secondary');
  const submitBtn = btn('Apply Manual Override', null, 'btn-primary', 'shieldCheck');
  submitBtn.type = 'submit';
  acts.append(cancelBtn, submitBtn);

  form.append(uWrap, gPlan, gSub, gExtra, gCodes, reasonF, acts);
  form.onsubmit = async e => {
    e.preventDefault();
    submitBtn.disabled = true;
    try {
      const target = users.find(x => x.id === uSel.value) || initialUser;
      await api('/api/admin/user-update', {
        userId: target.id,
        tier: tSel.value,
        billingType: bSel.value,
        billingCycle: cySel.value,
        subscriptionStatus: stSel.value,
        monthlyPricePaid: Number(mrrF.lastChild.value) || 0,
        bonusSearches: Number(bSearch.lastChild.value) || 0,
        bonusResults: Number(bLead.lastChild.value) || 0,
        trialDays: Number(trialF.lastChild.value) || 0,
        paystackCustomerCode: cusCodeF.lastChild.value.trim(),
        paystackSubscriptionCode: subCodeF.lastChild.value.trim(),
        overrideReason: reasonF.lastChild.value.trim()
      });
      dialog.close();
      toast(`Applied manual subscription override for ${target.email}.`);
      loadOverview(false);
    } catch (err) {
      toast(err.message, true);
    } finally {
      submitBtn.disabled = false;
    }
  };

  $('#dialog-body').replaceChildren(form);
  dialog.showModal();
}

function openPaystackLogDetailModal(entry) {
  if (!entry) return;
  $('#dialog-title').textContent = `Paystack Log · ${entry.event || entry.kind || 'Transaction'}`;
  const wrap = el('div', '', 'stack');
  const card = el('div', '', 'drawer-section-card');
  const kv = el('div', '', 'kv-grid');
  for (const [kLbl, kVal] of [
    ['Timestamp', entry.time ? new Date(entry.time).toLocaleString() : '—'],
    ['Status', String(entry.status || '—').toUpperCase()],
    ['Event Type', entry.event || entry.kind || '—'],
    ['Source / Actor', entry.source || '—'],
    ['Customer Email', entry.email || '—'],
    ['Plan & Cycle', `${String(entry.tier || '—').toUpperCase()} (${entry.billingCycle || 'monthly'})`],
    ['Amount (USD)', `$${Number(entry.amountUsd || 0).toLocaleString()}`],
    ['Currency & Minor', `${entry.currency || 'USD'}${entry.amountMinor ? ` (${entry.amountMinor} minor)` : ''}`],
    ['Reference', entry.reference || '—'],
    ['FX Rate', entry.exchangeRate ? String(entry.exchangeRate) : '—'],
    ['Paystack Customer Code', entry.customerCode || '—'],
    ['Paystack Sub Code', entry.subscriptionCode || '—']
  ]) {
    const cell = el('div', '', 'kv-item');
    cell.append(el('small', kLbl), el('strong', String(kVal)));
    kv.append(cell);
  }
  card.append(kv);

  const msgBox = el('div', '', 'drawer-section-card');
  msgBox.append(el('h3', 'Event Details'), el('div', entry.message || 'No additional notes recorded.', 'sub-meta-line'));

  const acts = el('div', '', 'actions');
  acts.style.justifyContent = 'flex-end';
  if (entry.reference && entry.reference !== 'MANUAL_OVERRIDE' && /^[A-Za-z0-9._-]{6,100}$/.test(entry.reference)) {
    const vBtn = btn('Verify Live with Paystack', async () => {
      vBtn.disabled = true;
      try {
        const res = await api('/api/admin/billing/verify-paystack', { reference: entry.reference });
        dialog.close();
        toast(res.alreadyVerified
          ? `Reference ${entry.reference} already verified (${String(res.tier || '').toUpperCase()}).`
          : `Verified ${entry.reference} -> ${String(res.tier || '').toUpperCase()}!`);
        loadOverview(false);
      } catch (err) {
        toast(err.message, true);
      } finally {
        vBtn.disabled = false;
      }
    }, 'btn-soft', 'shieldCheck');
    acts.append(vBtn);
  }
  acts.append(btn('Close', () => dialog.close(), 'btn-secondary'));

  wrap.append(card, msgBox, acts);
  $('#dialog-body').replaceChildren(wrap);
  dialog.showModal();
}

function buildQuotaAlertBanner(apiU = {}) {
  const alerts = apiU.activeAlerts || [];
  if (!alerts.length) return null;
  const banner = el('div', '', 'admin-alert-strip');
  banner.style.background = 'rgba(239, 68, 68, 0.08)';
  banner.style.border = '1px solid rgba(239, 68, 68, 0.3)';
  banner.style.color = '#b91c1c';
  const list = alerts.map(a => `⚠️ ${a.provider} (${a.window}) at ${a.pct}% capacity (${a.current.toLocaleString()} / ${a.limit.toLocaleString()}) — Low-balance email sent`).join(' · ');
  banner.replaceChildren(
    el('strong', `API Quota Warning (>85%): ${list}`),
    btn('Open System & API Logs →', () => { location.hash = '#system'; }, 'btn-danger btn-sm')
  );
  return banner;
}

/* ---------------- PAGE RENDERER ---------------- */
function refreshNotificationHistory() {
  const feed = $('#notification-delivery-feed'); if (!feed) return;
  const channel = $('#notification-channel-filter')?.value || 'all';
  const outcome = $('#notification-outcome-filter')?.value || 'all';
  const rows = (overviewData?.notificationDeliveries || []).filter(r => (channel === 'all' || r.channel === channel) && (outcome === 'all' || (outcome === 'ok') === r.ok));
  feed.replaceChildren();
  if (!rows.length) { feed.append(el('p','No matching delivery attempts yet.','card-sub')); return; }
  const names = {'slack-errors':'Slack errors','slack-activity':'Slack activity','slack-telemetry':'Slack admin logs','telegram':'Telegram'};
  for (const r of rows.slice(0,50)) {
    const row=el('div','','feed-row');
    const text=[names[r.channel] || 'Notification',r.kind.replaceAll('_',' '),r.severity?.toUpperCase(),r.category?.replaceAll('_',' '),r.test?'TEST':'',r.ok?'Delivered':'Failed'].filter(Boolean).join(' · ');
    row.append(el('span',text),el('small',new Date(r.time).toLocaleString())); feed.append(row);
  }
}
function renderCurrentPage() {
  const main = $('#admin-main');
  if (!main || !overviewData) return;
  const d = overviewData;
  const k = d.kpis || {};

  if (activePage === 'overview') {
    const h = d.systemHealth || {};
    const apiU = d.apiUsage || {};
    const head = el('div', '', 'page-head');
    const hLeft = el('div');
    hLeft.append(el('h1', 'Executive Overview & Pulse'), el('p', 'Real-time user growth, active subscriptions, platform usage, and revenue health.'));
    const ovActs = el('div', '', 'actions');
    const autoBtn = btn(autoRefreshEnabled ? 'Live Poll: On (30s)' : 'Auto-Refresh: Off', () => {
      autoRefreshEnabled = !autoRefreshEnabled;
      if (autoRefreshTimer) { clearInterval(autoRefreshTimer); autoRefreshTimer = null; }
      if (autoRefreshEnabled) {
        autoRefreshTimer = setInterval(() => {
          if (currentAdmin && !document.hidden && activePage !== 'notifications') loadOverview(false);
        }, 30000);
      }
      renderCurrentPage();
    }, autoRefreshEnabled ? 'btn-soft' : 'btn-secondary', 'refresh');
    ovActs.append(autoBtn, btn('Export CRM CSV', () => exportUsersCsv(d.users || []), 'btn-secondary', 'fileText'));
    head.append(hLeft, ovActs);

    const nodes = [head];
    const quotaBanner = buildQuotaAlertBanner(apiU);
    if (quotaBanner) nodes.push(quotaBanner);
    if ((h.pendingPaystackCount || 0) > 0 || (k.failedBillingUsers || 0) > 0) {
      const alertStrip = el('div', '', 'admin-alert-strip');
      const parts = [];
      if (h.pendingPaystackCount > 0) parts.push(`${h.pendingPaystackCount} pending Paystack checkout(s) awaiting callback or reconciliation`);
      if (k.failedBillingUsers > 0) parts.push(`${k.failedBillingUsers} subscriber account(s) flagged with payment_failed / not_renewing`);
      alertStrip.append(
        el('strong', `Billing Attention: ${parts.join(' · ')}`),
        btn('Open Billing & Reconciliation →', () => { location.hash = '#monetization'; }, 'btn-soft btn-sm')
      );
      nodes.push(alertStrip);
    }

    const kpis = el('div', '', 'kpi-grid-4');
    kpis.append(
      makeKpiCard('Total Accounts', k.totalUsers || 0, `+${k.newUsersToday || 0} today · +${k.newUsers7d || 0} in 7d`, 'users'),
      makeKpiCard('Active Users (DAU/WAU/MAU)', `${k.dau || 0} / ${k.wau || 0} / ${k.mau || 0}`, `${k.gmailConnectedUsers || 0} Gmail mailboxes linked`, 'zap', 'blue'),
      makeKpiCard('Net Paid MRR', `$${(k.netPaidMrr || 0).toLocaleString()}`, `ARR: $${(k.projectedArr || 0).toLocaleString()} · ${k.annualSubscribers || 0} Annual`, 'crown', 'amber'),
      makeKpiCard('Paid Subscribers', `${k.paidSubscribers || 0}`, `${k.conversionRate || 0}% conversion · ${k.compedOrTrialUsers || 0} Trial/VIP`, 'trendingUp', 'purple'),
      makeKpiCard('Searches Today', k.searchesToday || 0, `${k.resultsToday || 0} leads scraped today`, 'search'),
      makeKpiCard('Total Saved Leads', (k.totalLeads || 0).toLocaleString(), `${k.leadsWithEmail || 0} verified emails`, 'database', 'blue'),
      makeKpiCard('Outreach Sent Today', k.emailsToday || 0, `${k.totalOutreachThreads || 0} total threads tracked`, 'send'),
      makeKpiCard('Website Audits & Replies', `${k.auditedLeads || 0} Audits`, `${k.repliedLeads || 0} warm interested leads`, 'shieldCheck', 'amber')
    );

    const split = el('div', '', 'split-2');
    const chartCard = el('section', '', 'card');
    const cHead = el('div', '', 'card-head');
    cHead.append(el('h2', '14-Day Platform Activity & Revenue'));
    const pills = el('div', '', 'actions');
    for (const [mKey, mLbl] of [['searches', 'Searches'], ['results', 'Leads'], ['emails', 'Emails'], ['signups', 'Signups'], ['revenueUsd', 'Revenue $']]) {
      const b = btn(mLbl, () => { chartMetric = mKey; renderCurrentPage(); }, chartMetric === mKey ? 'btn-primary btn-sm' : 'btn-secondary btn-sm');
      pills.append(b);
    }
    cHead.append(pills);
    chartCard.append(cHead, buildTrendSvg(d.dailySeries || [], chartMetric));

    const planCard = el('section', '', 'card');
    const planHead = el('div', '', 'card-head');
    planHead.append(
      el('h2', 'Accounts by Subscription Tier'),
      btn('Edit Plans →', () => { location.hash = '#plans'; }, 'btn-soft btn-sm')
    );
    planCard.append(planHead);
    const td = d.tierDistribution || {};
    planCard.append(makeBarList([
      { label: 'Basic (Free)', count: td.basic || 0, color: '#94a3b8' },
      { label: 'Silver ($29/mo)', count: td.silver || 0, color: '#64748b' },
      { label: 'Gold ($79/mo)', count: td.gold || 0, color: '#d97706' },
      { label: 'Premium ($199/mo)', count: td.premium || 0, color: '#7c3aed' },
      { label: 'Diamond ($499/mo)', count: td.diamond || 0, color: '#059669' }
    ]));
    split.append(chartCard, planCard);

    const bottomGrid = el('div', '', 'grid-2');
    const upCard = el('section', '', 'card');
    const upHead = el('div', '', 'card-head');
    upHead.append(
      el('h2', 'Hot Upsell Candidates (>=80% Quota Today)'),
      btn('All Accounts →', () => { statusFilter = 'quota'; location.hash = '#users'; }, 'btn-soft btn-sm')
    );
    upCard.append(upHead);
    const upFeed = el('div', '', 'feed-list');
    if ((d.quotaHitUsers || []).length) {
      for (const qu of d.quotaHitUsers) {
        const r = el('div', '', 'feed-row');
        r.append(el('span', `${qu.name || qu.email} (${qu.tierLabel}) — ${qu.maxQuotaPct}% used`), btn('Inspect', () => openCrmDrawer(qu), 'btn-soft btn-sm'));
        upFeed.append(r);
      }
    } else {
      upFeed.append(el('p', 'No accounts are above 80% of their daily quota right now.', 'card-sub'));
    }
    upCard.append(upFeed);

    const evCard = el('section', '', 'card');
    const evHead = el('div', '', 'card-head');
    const evHeadActs = el('div', '', 'actions');
    const openErrCount = Number(d.unresolvedErrorCount || 0);
    if (openErrCount > 0) {
      evHeadActs.append(btn(`${openErrCount} Error${openErrCount === 1 ? '' : 's'} →`, () => { location.hash = '#events'; }, 'btn-danger btn-sm'));
    } else {
      evHeadActs.append(btn('Events →', () => { location.hash = '#events'; }, 'btn-soft btn-sm'));
    }
    evHead.append(
      el('h2', 'Live Platform Activity Stream'),
      evHeadActs
    );
    evCard.append(evHead);
    const evFeed = el('div', '', 'feed-list');
    if ((d.recentEvents || []).length) {
      for (const ev of d.recentEvents.slice(0, 20)) {
        const r = el('div', '', 'feed-row');
        r.append(el('span', ev.summary), el('small', new Date(ev.time).toLocaleString()));
        evFeed.append(r);
      }
    } else {
      evFeed.append(el('p', 'Live signups, searches, audits, outreach emails, and payments stream here.', 'card-sub'));
    }
    evCard.append(evFeed);
    bottomGrid.append(upCard, evCard);

    nodes.push(kpis, split, bottomGrid);
    main.replaceChildren(...nodes);
    return;
  }

  if (activePage === 'users') {
    const allUsers = d.users || [];
    const head = el('div', '', 'page-head');
    const hLeft = el('div');
    hLeft.append(el('h1', 'Accounts & Customer CRM'), el('p', 'Click any account to inspect usage meters, Paystack subscriptions, grant trials, reset quotas, or add CRM notes.'));
    const hActs = el('div', '', 'actions');
    hActs.append(
      btn('Export CSV', () => exportUsersCsv(allUsers), 'btn-secondary', 'fileText'),
      btn('Create Account', openCreateUserModal, 'btn-primary', 'plus')
    );
    head.append(hLeft, hActs);

    const fBar = el('div', '', 'filter-bar');
    const qIn = el('input');
    qIn.placeholder = 'Filter by name, email, notes, or account ID…';
    qIn.value = userQuery;
    qIn.oninput = e => { userQuery = e.target.value; renderCurrentPage(); };

    const pSel = el('select');
    pSel.append(new Option('All Plans', ''));
    for (const t of d.tierCatalog || []) pSel.append(new Option(t.displayLabel, t.key));
    pSel.value = planFilter;
    pSel.onchange = e => { planFilter = e.target.value; renderCurrentPage(); };

    const bSel = el('select');
    bSel.append(new Option('All Billing', ''), new Option('Paid Subscribers', 'paid'), new Option('Annual Plans', 'annual'), new Option('Timed Trials', 'trial'), new Option('Comped VIP', 'comped'), new Option('Free Plan', 'free'));
    bSel.value = billingFilter;
    bSel.onchange = e => { billingFilter = e.target.value; renderCurrentPage(); };

    const sSel = el('select');
    sSel.append(new Option('All States', ''), new Option('Active Only', 'active'), new Option('Suspended', 'suspended'), new Option('Near Quota (>=80%)', 'quota'), new Option('Gmail Connected', 'gmail'), new Option('Billing Issue', 'billing_issue'));
    sSel.value = statusFilter;
    sSel.onchange = e => { statusFilter = e.target.value; renderCurrentPage(); };

    const sortSel = el('select');
    sortSel.append(
      new Option('Sort: Newest Created', 'newest'),
      new Option('Sort: Last Active', 'active'),
      new Option('Sort: Highest Quota %', 'quota'),
      new Option('Sort: Highest Tier', 'tier'),
      new Option('Sort: Most Leads', 'leads')
    );
    sortSel.value = userSort;
    sortSel.onchange = e => { userSort = e.target.value; renderCurrentPage(); };

    fBar.append(qIn, pSel, bSel, sSel, sortSel);

    const q = userQuery.trim().toLowerCase();
    const rows = allUsers.filter(u => {
      if (q && !`${u.name} ${u.email} ${u.id} ${u.notes || ''} ${u.lastPaymentRef || ''}`.toLowerCase().includes(q)) return false;
      if (planFilter && u.tier !== planFilter) return false;
      if (billingFilter === 'annual' && (u.billingType !== 'paid' || u.billingCycle !== 'annual')) return false;
      else if (billingFilter && billingFilter !== 'annual' && u.billingType !== billingFilter) return false;
      if (statusFilter === 'active' && u.status !== 'active') return false;
      if (statusFilter === 'suspended' && u.status !== 'suspended') return false;
      if (statusFilter === 'quota' && (u.maxQuotaPct || 0) < 80) return false;
      if (statusFilter === 'gmail' && !u.gmailConnected) return false;
      if (statusFilter === 'billing_issue' && !['payment_failed', 'disabled', 'not_renewing'].includes(u.subscriptionStatus || '')) return false;
      return true;
    });

    rows.sort((a, b) => {
      if (userSort === 'active') return Date.parse(b.lastActiveAt || 0) - Date.parse(a.lastActiveAt || 0);
      if (userSort === 'quota') return (b.maxQuotaPct || 0) - (a.maxQuotaPct || 0);
      if (userSort === 'tier') return (b.tierLevel || 0) - (a.tierLevel || 0) || (b.monthlyUsd || 0) - (a.monthlyUsd || 0);
      if (userSort === 'leads') return (b.leadsCount || 0) - (a.leadsCount || 0);
      return Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0);
    });

    const hasFilters = Boolean(q || planFilter || billingFilter || statusFilter);
    const tCard = el('div', '', 'table-card');
    const metaBar = el('div', '', 'table-meta-bar');
    metaBar.append(el('span', `Showing ${rows.length} of ${allUsers.length} account(s)`));
    if (hasFilters) {
      metaBar.append(btn('Clear Filters', () => {
        userQuery = '';
        planFilter = '';
        billingFilter = '';
        statusFilter = '';
        if ($('#topbar-user-search')) $('#topbar-user-search').value = '';
        renderCurrentPage();
      }, 'btn-secondary btn-sm'));
    }
    tCard.append(metaBar);

    if (!rows.length) {
      const emptyBox = el('div', '', 'empty-state-box');
      emptyBox.append(
        el('strong', 'No matching customer accounts found'),
        el('span', 'Adjust your search query or status filters to view accounts.'),
        btn('Reset Filters', () => {
          userQuery = ''; planFilter = ''; billingFilter = ''; statusFilter = '';
          if ($('#topbar-user-search')) $('#topbar-user-search').value = '';
          renderCurrentPage();
        }, 'btn-soft')
      );
      tCard.append(emptyBox);
      main.replaceChildren(head, fBar, tCard);
      return;
    }

    const tWrap = el('div', '', 'table-wrap');
    const tbl = el('table', '', 'crm-table');
    tbl.innerHTML = '<thead><tr><th>Customer Account</th><th>Plan &amp; Billing</th><th>Today Quotas</th><th>CRM Pipeline</th><th>Last Active</th><th>Controls</th></tr></thead>';
    const tb = el('tbody');

    for (const u of rows) {
      const tr = el('tr', '', 'row-click');
      tr.onclick = () => openCrmDrawer(u);

      const tdU = el('td');
      const uCell = el('div', '', 'user-cell');
      uCell.append(el('div', initials(u.name || u.email), 'user-avatar'));
      const uTxt = el('div');
      uTxt.append(el('strong', u.name || u.email.split('@')[0]));
      const em = el('div', u.email); em.style.fontSize = '12px'; em.style.color = 'var(--muted)';
      const tags = el('div', '', 'actions'); tags.style.marginTop = '3px';
      if (u.isAdmin) tags.append(el('span', 'Super Admin', 'pill'));
      if (u.status === 'suspended') tags.append(el('span', 'Suspended', 'pill suspended'));
      if (['payment_failed', 'disabled'].includes(u.subscriptionStatus || '')) tags.append(el('span', u.subscriptionStatus, 'pill suspended'));
      if (u.gmailConnected) tags.append(el('span', 'Gmail Linked', 'pill neutral'));
      uTxt.append(em, tags);
      uCell.append(uTxt);
      tdU.append(uCell);

      const tdP = el('td');
      const pTop = el('div', '', 'actions');
      pTop.append(planBadgeEl(u.tier, 22), el('strong', u.tierLabel));
      const bCls = u.billingType === 'paid' ? 'pill paid' : u.billingType === 'trial' ? 'pill trial' : u.billingType === 'comped' ? 'pill comped' : 'pill neutral';
      const cycleSuffix = u.billingType === 'paid' ? (u.billingCycle === 'annual' ? ' · Annual' : ' · Monthly') : '';
      const bTxt = u.billingType === 'paid'
        ? `Paid ($${u.monthlyUsd}/mo${cycleSuffix})`
        : u.billingType === 'trial'
          ? `Trial${u.trialEndsAt ? ' → ' + u.trialEndsAt.slice(0, 10) : ''}`
          : u.billingType === 'comped' ? 'Comped VIP' : 'Free';
      const bWrap = el('div'); bWrap.style.marginTop = '4px'; bWrap.append(el('span', bTxt, bCls));
      tdP.append(pTop, bWrap);

      const tdQ = el('td');
      const qm = el('div', '', 'quota-mini');
      const fmt = (used, lim) => `${used} / ${lim === null ? '∞' : lim}`;
      for (const [l, used, lim] of [['Searches', u.searchesToday, u.dailySearchLimit], ['Leads', u.resultsToday, u.dailyResultLimit], ['Emails', u.emailsToday, u.dailyEmailLimit]]) {
        const dRow = el('div'); dRow.append(el('span', l), el('strong', fmt(used, lim)));
        qm.append(dRow);
      }
      tdQ.append(qm);

      const tdPipe = el('td');
      tdPipe.append(
        el('strong', `${u.leadsCount} leads`),
        el('div', `${u.leadsWithEmail} emails · ${u.auditedCount} audits · ${u.outreachSentCount} sent`, 'kpi-sub')
      );

      const tdAct = el('td', u.lastActiveAt ? new Date(u.lastActiveAt).toLocaleDateString() : '—');

      const tdCtl = el('td');
      const ctl = el('div', '', 'actions');
      ctl.onclick = e => e.stopPropagation();
      ctl.append(
        btn('CRM', () => openCrmDrawer(u), 'btn-soft btn-sm'),
        btn('Reset 0', async () => {
          try {
            await api('/api/admin/reset-quota', { userId: u.id });
            toast(`Reset quotas for ${u.email}.`);
            loadOverview(false);
          } catch (err) { toast(err.message, true); }
        }, 'btn-secondary btn-sm')
      );
      if (String(u.email).toLowerCase() !== 'admin@jobhunta.com') {
        const isSusp = u.status === 'suspended';
        ctl.append(btn(isSusp ? 'Activate' : 'Suspend', () => {
          const nextState = isSusp ? 'active' : 'suspended';
          openConfirmDialog({
            title: isSusp ? 'Reactivate Account' : 'Suspend Customer Account',
            message: isSusp
              ? `Restore workspace access for ${u.email}?`
              : `Suspend ${u.email}? They will be blocked from searches and outbound campaigns until reactivated.`,
            confirmLabel: isSusp ? 'Activate' : 'Suspend Account',
            danger: !isSusp,
            onConfirm: async () => {
              await api('/api/admin/user-update', { userId: u.id, status: nextState });
              toast(`${isSusp ? 'Reactivated' : 'Suspended'} ${u.email}.`);
              loadOverview(false);
            }
          });
        }, isSusp ? 'btn-soft btn-sm' : 'btn-danger btn-sm'));
      }
      tdCtl.append(ctl);

      tr.append(tdU, tdP, tdQ, tdPipe, tdAct, tdCtl);
      tb.append(tr);
    }
    tbl.append(tb);
    tWrap.append(tbl);
    tCard.append(tWrap);

    main.replaceChildren(head, fBar, tCard);
    return;
  }

  if (activePage === 'subscriptions') {
    const h = d.systemHealth || {};
    const allUsers = d.users || [];
    const overrideCount = allUsers.filter(u => Boolean(u.manualOverrideAt || u.manualOverrideBy)).length;
    const paidUsers = allUsers.filter(u => u.billingType === 'paid');
    const verifiedTxs = (d.transactions || []).filter(t => t.kind === 'payment');

    // Merge Paystack event logs, historical transactions, and live pending checkouts into one unified log timeline
    const rawLogs = Array.isArray(d.paystackLogs) ? d.paystackLogs : [];
    const logRefKeys = new Set(rawLogs.map(l => `${l.reference}:${l.kind}:${l.status}`));
    const mergedLogs = [...rawLogs];

    for (const p of d.pendingPaystackRefs || []) {
      const k1 = `${p.reference}:checkout_init:pending`;
      if (!logRefKeys.has(k1)) {
        mergedLogs.push({
          id: `pending_${p.reference}`,
          time: p.createdAt || d.generatedAt,
          kind: 'checkout_init',
          event: 'transaction.initialize',
          status: 'pending',
          reference: p.reference,
          email: p.email,
          tier: p.tier,
          billingCycle: p.billingCycle || 'monthly',
          amountUsd: p.amountUsd || 0,
          amountMinor: p.amountMinor || null,
          currency: p.currency || 'USD',
          exchangeRate: p.exchangeRate || null,
          source: 'pending_queue',
          message: `Awaiting Paystack callback or webhook verification (${p.currency})`
        });
      }
    }
    for (const tx of d.transactions || []) {
      const hasMatchingLog = rawLogs.some(l => l.reference && l.reference === tx.reference && (
        (tx.kind === 'refund' && l.status === 'refunded') ||
        (tx.kind === 'payment' && l.status === 'success')
      ));
      if (!hasMatchingLog) {
        mergedLogs.push({
          id: `tx_${tx.id}`,
          time: tx.time,
          kind: tx.kind === 'refund' ? 'manual_refund' : (String(tx.provider || '').toLowerCase().includes('paystack') ? 'checkout_verify' : 'manual_payment'),
          event: tx.kind === 'refund' ? 'refund.processed' : 'charge.success',
          status: tx.kind === 'refund' ? 'refunded' : 'success',
          reference: tx.reference || '',
          email: tx.email || '',
          userId: tx.userId || null,
          tier: tx.tier || '',
          billingCycle: tx.billingCycle || 'monthly',
          amountUsd: tx.amountUsd || 0,
          currency: tx.currency || 'USD',
          source: tx.provider || 'Ledger',
          message: `${tx.provider || 'Billing'} ${tx.kind}: $${tx.amountUsd} (${String(tx.tier || '').toUpperCase()})`
        });
      }
    }
    mergedLogs.sort((a, b) => Date.parse(b.time || 0) - Date.parse(a.time || 0));

    const head = el('div', '', 'page-head');
    const hLeft = el('div');
    hLeft.append(
      el('h1', 'Subscriptions & Paystack Transaction Logs'),
      el('p', 'Verify active subscription plans, inspect Paystack checkout/webhook logs, reconcile references, and apply audited manual overrides.')
    );
    const hActs = el('div', '', 'actions');
    hActs.append(
      btn('Export Paystack Logs CSV', () => exportPaystackLogsCsv(mergedLogs), 'btn-secondary', 'fileText'),
      btn('Manual Plan Override', () => openManualOverrideModal(), 'btn-primary', 'shieldCheck')
    );
    head.append(hLeft, hActs);

    const kpis = el('div', '', 'kpi-grid-4');
    kpis.append(
      makeKpiCard(
        'Active Paid Plans',
        String(paidUsers.length),
        `${k.annualSubscribers || 0} Annual (20% off) · ${Math.max(0, paidUsers.length - (k.annualSubscribers || 0))} Monthly`,
        'crown',
        'amber'
      ),
      makeKpiCard(
        'Trials, VIP & Manual Overrides',
        `${k.compedOrTrialUsers || 0} / ${overrideCount}`,
        `${overrideCount} account(s) with audited admin overrides`,
        'shieldCheck',
        'purple'
      ),
      makeKpiCard(
        'Paystack Logs & Payments',
        `${mergedLogs.length}`,
        `${verifiedTxs.length} verified payment(s) · $${(k.netPaidMrr || 0).toLocaleString()} MRR`,
        'database',
        'blue'
      ),
      makeKpiCard(
        'Pending & Billing Alerts',
        String((h.pendingPaystackCount || 0) + (k.failedBillingUsers || 0)),
        `${h.pendingPaystackCount || 0} pending refs · ${k.failedBillingUsers || 0} failed/not renewing`,
        'alertTriangle'
      )
    );

    const seg = el('div', '', 'segmented-tabs');
    for (const [tabKey, tabLbl] of [
      ['all', 'All Subscriptions & Logs'],
      ['active_plans', `Active Plans & Overrides (${allUsers.length})`],
      ['paystack_logs', `Paystack Log Viewer (${mergedLogs.length})`]
    ]) {
      const tb = btn(tabLbl, () => { subViewTab = tabKey; renderCurrentPage(); }, subViewTab === tabKey ? 'active' : '');
      seg.append(tb);
    }

    const pageNodes = [head, kpis, seg];

    // -------- SECTION A: ACTIVE SUBSCRIPTIONS & MANUAL OVERRIDES VERIFICATION --------
    if (subViewTab === 'all' || subViewTab === 'active_plans') {
      const subSection = el('section', '', 'stack');
      subSection.style.marginBottom = '22px';

      const subFilterBar = el('div', '', 'filter-bar');
      const sqIn = el('input');
      sqIn.placeholder = 'Search subscribers by email, name, Paystack ref, CUS_ / SUB_ code, or override reason…';
      sqIn.value = subQuery;
      sqIn.oninput = e => { subQuery = e.target.value; renderCurrentPage(); };

      const spSel = el('select');
      spSel.append(new Option('All Tiers', ''));
      for (const t of d.tierCatalog || []) spSel.append(new Option(t.displayLabel, t.key));
      spSel.value = subPlanFilter;
      spSel.onchange = e => { subPlanFilter = e.target.value; renderCurrentPage(); };

      const slSel = el('select');
      slSel.append(
        new Option('All Subscription States', ''),
        new Option('Paid Subscribers', 'paid'),
        new Option('Annual Billing (20% Off)', 'annual'),
        new Option('Manual Overrides Only', 'override'),
        new Option('Timed Trials', 'trial'),
        new Option('Comped VIP', 'comped'),
        new Option('Billing Alerts (Failed/Disabled)', 'issue'),
        new Option('Free Tier', 'free')
      );
      slSel.value = subLifecycleFilter;
      slSel.onchange = e => { subLifecycleFilter = e.target.value; renderCurrentPage(); };
      subFilterBar.append(sqIn, spSel, slSel);

      const sq = subQuery.trim().toLowerCase();
      const subRows = allUsers.filter(u => {
        if (sq && !`${u.name} ${u.email} ${u.lastPaymentRef || ''} ${u.paystackCustomerCode || ''} ${u.paystackSubscriptionCode || ''} ${u.overrideReason || ''} ${u.manualOverrideBy || ''}`.toLowerCase().includes(sq)) {
          return false;
        }
        if (subPlanFilter && u.tier !== subPlanFilter) return false;
        if (subLifecycleFilter === 'paid' && u.billingType !== 'paid') return false;
        if (subLifecycleFilter === 'annual' && (u.billingType !== 'paid' || u.billingCycle !== 'annual')) return false;
        if (subLifecycleFilter === 'override' && !u.manualOverrideAt && !u.manualOverrideBy) return false;
        if (subLifecycleFilter === 'trial' && u.billingType !== 'trial') return false;
        if (subLifecycleFilter === 'comped' && u.billingType !== 'comped') return false;
        if (subLifecycleFilter === 'free' && u.billingType !== 'free') return false;
        if (subLifecycleFilter === 'issue' && !['payment_failed', 'past_due', 'disabled', 'not_renewing'].includes(u.subscriptionStatus || '')) return false;
        return true;
      });

      // Default sort: paid / overridden / issue accounts first, then newest
      subRows.sort((a, b) => {
        const rank = u => (u.billingType === 'paid' ? 4 : u.manualOverrideAt ? 3 : u.billingType === 'trial' ? 2 : u.billingType === 'comped' ? 1 : 0);
        return rank(b) - rank(a) || (b.tierLevel || 0) - (a.tierLevel || 0);
      });

      const subCard = el('div', '', 'table-card');
      const subMeta = el('div', '', 'table-meta-bar');
      subMeta.append(el('span', `Active Plan Verification · Showing ${subRows.length} of ${allUsers.length} accounts`));
      if (sq || subPlanFilter || subLifecycleFilter) {
        subMeta.append(btn('Clear Filters', () => {
          subQuery = '';
          subPlanFilter = '';
          subLifecycleFilter = '';
          renderCurrentPage();
        }, 'btn-secondary btn-sm'));
      }
      subCard.append(subMeta);

      if (!subRows.length) {
        const empty = el('div', '', 'empty-state-box');
        empty.append(
          el('strong', 'No matching subscriptions found'),
          el('span', 'Adjust your subscriber search or lifecycle filter to verify plans.'),
          btn('Reset Subscription Filters', () => {
            subQuery = '';
            subPlanFilter = '';
            subLifecycleFilter = '';
            renderCurrentPage();
          }, 'btn-soft')
        );
        subCard.append(empty);
      } else {
        const wrap = el('div', '', 'table-wrap');
        const tbl = el('table', '', 'crm-table');
        tbl.innerHTML = '<thead><tr><th>Account</th><th>Verified Plan &amp; Billing</th><th>Paystack Lifecycle &amp; Codes</th><th>Manual Override / Verification</th><th>Controls</th></tr></thead>';
        const tb = el('tbody');

        for (const u of subRows) {
          const tr = el('tr');
          const tdAcc = el('td');
          tdAcc.append(
            el('strong', u.name || u.email.split('@')[0]),
            el('div', `${u.email}${u.status === 'suspended' ? ' · Suspended' : ''}`, 'sub-meta-line')
          );

          const tdPlan = el('td');
          const pRow = el('div', '', 'actions');
          pRow.append(planBadgeEl(u.tier, 22), el('strong', u.tierLabel));
          const cad = u.billingType === 'paid'
            ? `Paid · ${u.billingCycle === 'annual' ? 'Annual (20% off)' : 'Monthly'} · $${u.monthlyUsd}/mo`
            : u.billingType === 'trial'
              ? `Trial${u.trialEndsAt ? ' until ' + u.trialEndsAt.slice(0, 10) : ''}`
              : u.billingType === 'comped' ? 'Comped VIP' : 'Free Plan';
          tdPlan.append(pRow, el('div', cad, 'sub-meta-line tabular-num'));

          const tdPs = el('td');
          const stText = u.subscriptionStatus || (u.billingType === 'paid' ? 'active' : u.billingType);
          const stTone = ['payment_failed', 'disabled', 'past_due'].includes(stText)
            ? 'err'
            : stText === 'not_renewing'
              ? 'warn'
              : stText === 'manual_override'
                ? 'info'
                : (stText === 'active' || stText === 'trialing') ? 'ok' : 'muted';
          const stEl = el('span', `State: ${stText}`, `status-label ${stTone}`);
          const codeParts = [];
          if (u.paystackCustomerCode) codeParts.push(`Cus: ${u.paystackCustomerCode}`);
          if (u.paystackSubscriptionCode) codeParts.push(`Sub: ${u.paystackSubscriptionCode}`);
          if (u.lastPaymentRef) codeParts.push(`Ref: ${u.lastPaymentRef}`);
          tdPs.append(stEl);
          if (codeParts.length) {
            tdPs.append(el('div', codeParts.join(' · '), 'mono-ref sub-meta-line'));
          } else {
            tdPs.append(el('div', 'No Paystack codes linked', 'sub-meta-line'));
          }

          const tdOv = el('td');
          if (u.manualOverrideAt || u.manualOverrideBy) {
            tdOv.append(
              el('span', 'Manual Override', 'status-label info'),
              el('div', `${u.manualOverrideBy || 'Admin'}${u.manualOverrideAt ? ' · ' + new Date(u.manualOverrideAt).toLocaleDateString() : ''}`, 'sub-meta-line'),
              u.overrideReason ? el('div', u.overrideReason, 'sub-meta-line') : document.createTextNode('')
            );
          } else if (u.lastVerifiedAt) {
            tdOv.append(
              el('span', 'Paystack Verified', 'status-label ok'),
              el('div', `Verified ${new Date(u.lastVerifiedAt).toLocaleDateString()}`, 'sub-meta-line')
            );
          } else {
            tdOv.append(
              el('span', 'Standard', 'status-label muted'),
              el('div', u.bonusSearches || u.bonusResults || u.bonusEmails ? `Bonus quotas: +${u.bonusSearches}S / +${u.bonusResults}L / +${u.bonusEmails}E` : 'No overrides', 'sub-meta-line')
            );
          }

          const tdAct = el('td');
          const actBox = el('div', '', 'actions');
          actBox.append(
            btn('Override', () => openManualOverrideModal(u), 'btn-soft btn-sm'),
            btn('CRM', () => openCrmDrawer(u), 'btn-secondary btn-sm')
          );
          if (u.lastPaymentRef && /^[A-Za-z0-9._-]{6,100}$/.test(u.lastPaymentRef)) {
            actBox.append(btn('Verify Ref', async () => {
              try {
                const res = await api('/api/admin/billing/verify-paystack', { reference: u.lastPaymentRef });
                toast(res.alreadyVerified
                  ? `Confirmed ${u.lastPaymentRef} is verified (${String(res.tier || '').toUpperCase()}).`
                  : `Verified ${u.lastPaymentRef} -> ${String(res.tier || '').toUpperCase()}.`);
                loadOverview(false);
              } catch (err) { toast(err.message, true); }
            }, 'btn-secondary btn-sm'));
          }
          tdAct.append(actBox);

          tr.append(tdAcc, tdPlan, tdPs, tdOv, tdAct);
          tb.append(tr);
        }
        tbl.append(tb);
        wrap.append(tbl);
        subCard.append(wrap);
      }

      subSection.append(subFilterBar, subCard);
      pageNodes.push(subSection);
    }

    // -------- SECTION B: PAYSTACK TRANSACTION & EVENT LOG VIEWER --------
    if (subViewTab === 'all' || subViewTab === 'paystack_logs') {
      const logCard = el('section', '', 'card stack');
      const logHead = el('div', '', 'card-head');
      const lTitle = el('div');
      lTitle.append(
        el('h2', 'Paystack Transaction, Webhook & Override Log Viewer'),
        el('p', 'Inspect every Paystack checkout initialization, callback verification, webhook event, refund, and manual admin override.', 'card-sub')
      );
      const refreshFxBtn = btn('Refresh Live FX', async () => {
        refreshFxBtn.disabled = true;
        try {
          await api('/api/admin/billing/refresh-fx', {});
          toast('Refreshed live USD FX rates.');
          loadOverview(false);
        } catch (err) { toast(err.message, true); }
        finally { refreshFxBtn.disabled = false; }
      }, 'btn-soft btn-sm', 'refresh');
      logHead.append(lTitle, refreshFxBtn);

      const verifyBar = el('form', '', 'inline-verify-form');
      const vRefIn = el('input');
      vRefIn.placeholder = 'Verify Paystack reference live (paste trxref / jh_... reference)…';
      vRefIn.maxLength = 100;
      vRefIn.required = true;
      const vRefBtn = btn('Verify Reference', null, 'btn-primary', 'shieldCheck');
      vRefBtn.type = 'submit';
      verifyBar.append(vRefIn, vRefBtn);
      verifyBar.onsubmit = async e => {
        e.preventDefault();
        const ref = vRefIn.value.trim();
        if (!ref) return;
        vRefBtn.disabled = true;
        try {
          const res = await api('/api/admin/billing/verify-paystack', { reference: ref });
          toast(res.alreadyVerified
            ? `Reference ${ref} already verified (${String(res.tier || '').toUpperCase()}).`
            : `Verified ${ref}! Account upgraded to ${String(res.tier || '').toUpperCase()}.`);
          vRefIn.value = '';
          loadOverview(false);
        } catch (err) { toast(err.message, true); }
        finally { vRefBtn.disabled = false; }
      };

      const lTools = el('div', '', 'feed-toolbar');
      const lSearch = el('input');
      lSearch.placeholder = 'Search logs by Paystack ref, email, CUS_/SUB_ code, event, or message…';
      lSearch.value = psLogQuery;
      lSearch.oninput = e => { psLogQuery = e.target.value; renderCurrentPage(); };

      const lKind = el('select');
      lKind.append(
        new Option('All Log Events', 'all'),
        new Option('Verified Payments', 'verified'),
        new Option('Pending Checkouts', 'pending'),
        new Option('Webhook Events', 'webhook'),
        new Option('Manual Overrides', 'override'),
        new Option('Refunds & Failed', 'refund_failed')
      );
      lKind.value = psLogKindFilter;
      lKind.onchange = e => { psLogKindFilter = e.target.value; renderCurrentPage(); };
      lTools.append(lSearch, lKind);

      const pq = psLogQuery.trim().toLowerCase();
      const filteredLogs = mergedLogs.filter(item => {
        if (psLogKindFilter === 'verified' && !['checkout_verify', 'admin_verify', 'webhook_charge', 'manual_payment'].includes(item.kind)) return false;
        if (psLogKindFilter === 'pending' && item.status !== 'pending' && item.kind !== 'checkout_init') return false;
        if (psLogKindFilter === 'webhook' && !String(item.kind || '').startsWith('webhook')) return false;
        if (psLogKindFilter === 'override' && item.kind !== 'manual_override') return false;
        if (psLogKindFilter === 'refund_failed' && !['refunded', 'payment_failed', 'disabled', 'past_due'].includes(item.status)) return false;
        if (pq && !`${item.reference} ${item.email} ${item.event} ${item.customerCode || ''} ${item.subscriptionCode || ''} ${item.source} ${item.message}`.toLowerCase().includes(pq)) return false;
        return true;
      });

      const logWrap = el('div', '', 'table-wrap');
      if (!filteredLogs.length) {
        const empty = el('div', '', 'empty-state-box');
        empty.append(
          el('strong', 'No Paystack transaction logs match your filter'),
          el('span', 'Start a checkout, receive a webhook, or apply a manual plan override to see live audit entries here.'),
          btn('Reset Log Filters', () => { psLogQuery = ''; psLogKindFilter = 'all'; renderCurrentPage(); }, 'btn-soft')
        );
        logWrap.append(empty);
      } else {
        const tbl = el('table', '', 'crm-table');
        tbl.innerHTML = '<thead><tr><th>Timestamp</th><th>Event &amp; Source</th><th>Customer &amp; Codes</th><th>Plan &amp; Amount</th><th>Reference &amp; Status</th><th>Inspect</th></tr></thead>';
        const tb = el('tbody');

        for (const entry of filteredLogs.slice(0, 80)) {
          const tr = el('tr');
          const tdT = el('td', entry.time ? new Date(entry.time).toLocaleString() : '—', 'tabular-num');
          tdT.style.whiteSpace = 'nowrap';
          tdT.style.fontSize = '12px';

          const tdEv = el('td');
          tdEv.append(
            el('strong', entry.event || entry.kind || 'event'),
            el('div', `${entry.source || 'system'}${entry.message ? ' · ' + entry.message : ''}`, 'sub-meta-line')
          );

          const tdCust = el('td');
          tdCust.append(el('div', entry.email || '—'));
          if (entry.customerCode || entry.subscriptionCode) {
            tdCust.append(el('div', `${entry.customerCode || ''}${entry.customerCode && entry.subscriptionCode ? ' · ' : ''}${entry.subscriptionCode || ''}`, 'mono-ref sub-meta-line'));
          }

          const tdAmt = el('td', '', 'tabular-num');
          tdAmt.append(
            el('strong', `$${Number(entry.amountUsd || 0).toLocaleString()} ${entry.currency || 'USD'}`),
            el('div', `${String(entry.tier || '—').toUpperCase()} · ${entry.billingCycle || 'monthly'}`, 'sub-meta-line')
          );

          const tdRef = el('td');
          const sTone = entry.status === 'success'
            ? 'ok'
            : entry.status === 'pending'
              ? 'warn'
              : ['refunded', 'payment_failed', 'disabled', 'past_due'].includes(entry.status)
                ? 'err'
                : 'info';
          tdRef.append(
            el('span', `Status: ${String(entry.status || 'logged').toUpperCase()}`, `status-label ${sTone}`),
            el('div', entry.reference || '—', 'mono-ref sub-meta-line')
          );

          const tdAct = el('td');
          const acts = el('div', '', 'actions');
          acts.append(btn('Details', () => openPaystackLogDetailModal(entry), 'btn-secondary btn-sm'));
          const matchedUsr = allUsers.find(u => u.id === entry.userId || (entry.email && u.email.toLowerCase() === entry.email.toLowerCase()));
          if (matchedUsr) {
            acts.append(btn('Override', () => openManualOverrideModal(matchedUsr), 'btn-soft btn-sm'));
          }
          if (entry.status === 'pending' && entry.reference && /^[A-Za-z0-9._-]{6,100}$/.test(entry.reference)) {
            acts.append(btn('Verify', async () => {
              try {
                const res = await api('/api/admin/billing/verify-paystack', { reference: entry.reference });
                toast(`Verified ${entry.reference} -> ${String(res.tier || '').toUpperCase()}.`);
                loadOverview(false);
              } catch (err) { toast(err.message, true); }
            }, 'btn-primary btn-sm'));
          }
          tdAct.append(acts);

          tr.append(tdT, tdEv, tdCust, tdAmt, tdRef, tdAct);
          tb.append(tr);
        }
        tbl.append(tb);
        logWrap.append(tbl);
      }

      logCard.append(logHead, verifyBar, lTools, logWrap);
      pageNodes.push(logCard);
    }

    main.replaceChildren(...pageNodes);
    return;
  }

  if (activePage === 'monetization') {
    const h = d.systemHealth || {};
    const head = el('div', '', 'page-head');
    const hLeft = el('div');
    hLeft.append(el('h1', 'Subscriptions, Monetization & Billing'), el('p', 'MRR analytics, Paystack payment gateway & reconciliation, annual discount (20%), promo codes, and ledger.'));
    head.append(hLeft, btn('Export Ledger CSV', () => exportTransactionsCsv(d.transactions || []), 'btn-secondary', 'fileText'));

    const kpis = el('div', '', 'kpi-grid-4');
    kpis.append(
      makeKpiCard('Net Paid MRR', `$${(k.netPaidMrr || 0).toLocaleString()}`, `Gross Value: $${(k.grossPlanValueMrr || 0).toLocaleString()}/mo · ${k.annualSubscribers || 0} Annual`, 'crown', 'amber'),
      makeKpiCard('Projected ARR', `$${(k.projectedArr || 0).toLocaleString()}`, `${k.paidSubscribers || 0} active paid subscribers`, 'trendingUp'),
      makeKpiCard('ARPU', `$${k.arpu || 0}`, `${k.conversionRate || 0}% free-to-paid conversion`, 'barChart', 'blue'),
      makeKpiCard('Ledger Revenue', `$${(k.totalRevenueRecorded || 0).toLocaleString()}`, `${(d.transactions || []).length} recorded transactions`, 'database', 'purple')
    );

    const psCard = el('section', '', 'card stack');
    psCard.style.marginBottom = '18px';
    const psHead = el('div', '', 'card-head');
    const psTitle = el('div');
    psTitle.append(
      el('h2', 'Paystack Payment Gateway & Reconciliation'),
      el('p', `Live Paystack API status, multi-currency FX rates (${d.annualDiscountPct || 20}% annual discount active), webhook verification, and one-click reconciliation.`, 'card-sub')
    );
    const psHeaderActs = el('div', '', 'actions');
    const refreshFxBtn = btn('Refresh Live FX', async () => {
      refreshFxBtn.disabled = true;
      try {
        await api('/api/admin/billing/refresh-fx', {});
        toast('Refreshed live USD exchange rates from FX provider!');
        loadOverview(false);
      } catch (err) {
        toast(err.message, true);
      } finally {
        refreshFxBtn.disabled = false;
      }
    }, 'btn-soft btn-sm', 'refresh');
    const psStatusPill = el('span', h.paystackConfigured ? 'Paystack API Active' : 'Secret Key Missing', h.paystackConfigured ? 'pill paid' : 'pill trial');
    psHeaderActs.append(refreshFxBtn, psStatusPill);
    psHead.append(psTitle, psHeaderActs);

    const psStats = el('div', '', 'gateway-status-grid');
    const addPsStat = (label, value, sub) => {
      const box = el('div', '', 'gateway-stat-box');
      box.append(el('small', label), el('strong', value), el('span', sub));
      psStats.append(box);
    };
    addPsStat(
      'Paystack API Key',
      h.paystackConfigured ? 'Configured' : 'Not Set',
      h.paystackConfigured ? 'Server-side PAYSTACK_SECRET_KEY active' : 'Set PAYSTACK_SECRET_KEY in environment'
    );
    const fxRates = h.fxRates || {};
    const fxSummary = ['NGN', 'GHS', 'KES', 'ZAR'].map(code => `${code} ${Number(fxRates[code] || 0).toLocaleString()}`).join(' · ');
    addPsStat(
      'Checkout Currency',
      h.paystackCurrencyPinned ? `${h.paystackCurrency} (Pinned)` : 'Auto-Detected per User',
      fxSummary ? `Live FX ($1): ${fxSummary}` : `Rate: $1 USD = ₦${(h.paystackNgnRate || 1600).toLocaleString()} NGN`
    );
    addPsStat(
      'Webhook Security',
      h.webhookSecretConfigured ? 'HMAC-SHA512 Active' : 'Open (Add Secret)',
      'Verifies x-paystack-signature on /api/webhooks/paystack'
    );
    addPsStat(
      'Pending Checkouts',
      String(h.pendingPaystackCount || 0),
      h.fxUpdatedAt ? `FX synced ${new Date(h.fxUpdatedAt).toLocaleTimeString()}` : 'Unverified Paystack checkout sessions'
    );

    const verifyForm = el('form', '', 'inline-verify-form');
    const refInput = el('input');
    refInput.placeholder = 'Paste Paystack transaction reference (e.g. jh_gold_... or trxref) to verify & upgrade…';
    refInput.maxLength = 100;
    refInput.required = true;
    const verifyBtn = btn('Verify Paystack Reference', null, 'btn-primary', 'shieldCheck');
    verifyBtn.type = 'submit';
    verifyForm.append(refInput, verifyBtn);
    verifyForm.onsubmit = async e => {
      e.preventDefault();
      const reference = refInput.value.trim();
      if (!reference) return;
      verifyBtn.disabled = true;
      try {
        const res = await api('/api/admin/billing/verify-paystack', { reference });
        if (res.alreadyVerified) {
          toast(`Reference ${reference} was already verified (${String(res.tier || '').toUpperCase()}).`);
        } else {
          toast(`Paystack reference ${reference} verified! Upgraded ${res.transaction?.email || 'customer'} to ${String(res.tier || '').toUpperCase()}.`);
        }
        refInput.value = '';
        loadOverview(false);
      } catch (err) {
        toast(err.message, true);
      } finally {
        verifyBtn.disabled = false;
      }
    };

    psCard.append(psHead, psStats, verifyForm);
    if ((d.pendingPaystackRefs || []).length) {
      const pWrap = el('div', '', 'stack');
      pWrap.style.gap = '8px';
      const pBar = el('div', '', 'card-head');
      pBar.style.marginBottom = '2px';
      pBar.append(
        el('small', 'Pending Paystack Checkouts (click Verify Now or Dismiss stale sessions):', 'card-sub'),
        btn('Dismiss All Pending', () => {
          openConfirmDialog({
            title: 'Clear All Pending Checkouts',
            message: `Dismiss all ${d.pendingPaystackRefs.length} pending Paystack checkout references? Completed webhooks or manual reference verification will still work.`,
            confirmLabel: 'Dismiss All',
            danger: true,
            onConfirm: async () => {
              await api('/api/admin/billing/dismiss-pending', { clearAll: true });
              toast('Cleared pending Paystack checkout queue.');
              loadOverview(false);
            }
          });
        }, 'btn-secondary btn-sm')
      );
      const pendingList = el('div', '', 'feed-list');
      for (const pRef of d.pendingPaystackRefs) {
        const r = el('div', '', 'feed-row');
        const rowActs = el('div', '', 'actions');
        rowActs.append(
          btn('Verify Now', async () => {
            try {
              const res = await api('/api/admin/billing/verify-paystack', { reference: pRef.reference });
              toast(`Verified ${pRef.reference} -> ${String(res.tier || '').toUpperCase()}`);
              loadOverview(false);
            } catch (err) {
              toast(err.message, true);
            }
          }, 'btn-soft btn-sm'),
          btn('Dismiss', async () => {
            try {
              await api('/api/admin/billing/dismiss-pending', { reference: pRef.reference });
              toast(`Dismissed pending reference ${pRef.reference}.`);
              loadOverview(false);
            } catch (err) { toast(err.message, true); }
          }, 'btn-secondary btn-sm')
        );
        r.append(
          el('span', `${pRef.email || 'Unknown user'} · ${String(pRef.tier || '').toUpperCase()} (${pRef.billingCycle || 'monthly'}) · $${pRef.amountUsd || 0} / ${pRef.currency} · Ref: ${pRef.reference}`),
          rowActs
        );
        pendingList.append(r);
      }
      pWrap.append(pBar, pendingList);
      psCard.append(pWrap);
    }

    const checkoutCard = el('section', '', 'card stack');
    checkoutCard.style.marginBottom = '18px';
    const chHead = el('div', '', 'card-head');
    const chCopy = el('div');
    chCopy.append(
      el('h2', 'Fallback Checkout URLs & Webhook Endpoint'),
      el('p', 'When PAYSTACK_SECRET_KEY is configured, upgrades initialize directly via Paystack API. Optional links below act as fallback URLs.', 'card-sub')
    );
    chHead.append(chCopy);
    const webhookUrl = `${location.origin}/api/webhooks/paystack`;
    const whBanner = el('div', '', 'webhook-banner');
    whBanner.append(
      el('span', `Paystack Webhook URL: ${webhookUrl} (also accepts /api/webhooks/billing)`),
      btn('Copy Webhook URL', async () => {
        try { await navigator.clipboard.writeText(webhookUrl); toast('Copied Paystack Webhook URL!'); } catch { }
      }, 'btn-soft btn-sm', 'copy')
    );
    const urlGrid = el('div', '', 'grid-2');
    urlGrid.style.marginBottom = '0';
    const urlInputs = {};
    for (const [tKey, lbl] of [['silver', 'Silver ($29/mo) Checkout URL'], ['gold', 'Gold ($79/mo) Checkout URL'], ['premium', 'Premium ($199/mo) Checkout URL'], ['diamond', 'Diamond ($499/mo) Checkout URL']]) {
      const f = field(lbl, tKey, d.checkoutUrls?.[tKey] || '', { placeholder: 'https://paystack.com/pay/... or https://buy.stripe.com/...' });
      urlInputs[tKey] = f.lastChild;
      urlGrid.append(f);
    }
    const saveUrlsBtn = btn('Save Checkout Links', async () => {
      try {
        await api('/api/admin/billing/config', {
          checkoutUrls: {
            silver: urlInputs.silver.value.trim(),
            gold: urlInputs.gold.value.trim(),
            premium: urlInputs.premium.value.trim(),
            diamond: urlInputs.diamond.value.trim()
          }
        });
        toast('Saved live checkout links!');
        loadOverview(false);
      } catch (err) { toast(err.message, true); }
    }, 'btn-primary', 'check');
    const urlFoot = el('div', '', 'actions'); urlFoot.append(saveUrlsBtn);
    checkoutCard.append(chHead, whBanner, urlGrid, urlFoot);

    // Seasonal Promo Banner & Checkout Voucher Configurator
    const bannerCfg = d.promoBanner || {};
    const bannerCard = el('section', '', 'card stack');
    bannerCard.style.marginBottom = '18px';
    const bHead = el('div', '', 'card-head');
    const bCopy = el('div');
    bCopy.append(
      el('h2', 'Seasonal Promo Banner (Above Pricing)'),
      el('p', 'Activate a dismissible discount banner above the Pricing section so visitors can apply vouchers straight into Paystack checkout.', 'card-sub')
    );
    const bStatusPill = el(
      'span',
      bannerCfg.enabled && bannerCfg.code ? `Live: ${bannerCfg.code} (${bannerCfg.discountPct || 25}% Off)` : 'Hidden (Inactive)',
      bannerCfg.enabled && bannerCfg.code ? 'pill paid' : 'pill neutral'
    );
    bHead.append(bCopy, bStatusPill);

    const bForm = el('form', '', 'stack');
    const bGrid = el('div', '', 'grid-3');
    const bActiveW = el('label'); bActiveW.append(el('span', 'Banner Visibility'));
    const bActiveSel = el('select');
    bActiveSel.append(new Option('Active — Show on Pricing Page', 'on'), new Option('Off — Hidden from Visitors', 'off'));
    bActiveSel.value = bannerCfg.enabled ? 'on' : 'off';
    bActiveW.append(bActiveSel);

    const bCode = field('Voucher Code', 'bannerCode', bannerCfg.code || 'SEASON25', { placeholder: 'e.g. SPRING25', required: 'true', maxlength: '24' });
    bCode.lastChild.style.textTransform = 'uppercase';
    const bDisc = field('Paystack Discount (%)', 'discountPct', bannerCfg.discountPct || 25, { type: 'number', min: 1, max: 90, required: 'true' });

    const bBadge = field('Badge Label', 'badgeText', bannerCfg.badgeText || 'Seasonal Offer', { placeholder: 'e.g. Spring Promo', maxlength: '40' });
    const bTierW = el('label'); bTierW.append(el('span', 'Eligible Plan'));
    const bTierSel = el('select');
    for (const [val, lbl] of [['all', 'All Paid Plans'], ['silver', 'Silver Only'], ['gold', 'Gold Only'], ['premium', 'Premium Only'], ['diamond', 'Diamond Only']]) {
      bTierSel.append(new Option(lbl, val));
    }
    bTierSel.value = bannerCfg.targetTier || 'all';
    bTierW.append(bTierSel);
    const bEnds = field('Ends On (Optional)', 'endsAt', bannerCfg.endsAt ? String(bannerCfg.endsAt).slice(0, 10) : '', { type: 'date' });
    bGrid.append(bActiveW, bCode, bDisc, bBadge, bTierW, bEnds);

    const bHeadline = field('Banner Headline', 'headline', bannerCfg.headline || 'Save 25% on your first Paystack subscription checkout', {
      placeholder: 'e.g. Save 25% on your first Paystack subscription checkout',
      maxlength: '140'
    });

    const bActs = el('div', '', 'actions');
    const bSaveBtn = btn(bannerCfg.enabled ? 'Update Active Banner' : 'Save & Activate Banner', null, 'btn-primary', 'check');
    bSaveBtn.type = 'submit';
    bActs.append(bSaveBtn);
    if (bannerCfg.enabled) {
      bActs.append(btn('Deactivate Banner', async () => {
        try {
          await api('/api/admin/billing/config', {
            promoBanner: {
              ...bannerCfg,
              enabled: false
            }
          });
          toast('Seasonal promo banner hidden from pricing page.');
          loadOverview(false);
        } catch (err) { toast(err.message, true); }
      }, 'btn-secondary'));
    }
    bForm.append(bGrid, bHeadline, bActs);
    bForm.onsubmit = async e => {
      e.preventDefault();
      const rawCode = bCode.lastChild.value.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      const isEnabled = bActiveSel.value === 'on';
      const pct = Math.max(1, Math.min(90, Math.round(Number(bDisc.lastChild.value) || 25)));
      const endDateStr = bEnds.lastChild.value.trim();
      const endsAtIso = endDateStr ? new Date(`${endDateStr}T23:59:59Z`).toISOString() : null;
      if (isEnabled && !rawCode) {
        toast('Enter an alphanumeric voucher code before activating.', true);
        return;
      }
      bSaveBtn.disabled = true;
      try {
        await api('/api/admin/billing/config', {
          promoBanner: {
            enabled: isEnabled,
            code: rawCode,
            discountPct: pct,
            badgeText: bBadge.lastChild.value.trim() || 'Seasonal Offer',
            headline: bHeadline.lastChild.value.trim(),
            targetTier: bTierSel.value,
            endsAt: endsAtIso
          }
        });
        toast(isEnabled ? `Activated seasonal banner (${rawCode} · ${pct}% off)!` : 'Saved seasonal banner settings (hidden).');
        loadOverview(false);
      } catch (err) {
        toast(err.message, true);
      } finally {
        bSaveBtn.disabled = false;
      }
    };
    bannerCard.append(bHead, bForm);

    const mid = el('div', '', 'grid-2');

    // Promo Codes & Discount Vouchers
    const promoCard = el('section', '', 'card stack');
    promoCard.append(el('h2', 'Promo & Discount Vouchers'), el('p', 'Create Paystack checkout % discount vouchers or quota trial unlock codes.', 'card-sub'));
    const pForm = el('form', '', 'grid-2');
    pForm.style.marginBottom = '0';
    const pCode = field('Promo Code', 'code', '', { placeholder: 'e.g. SPRING25', required: 'true', maxlength: '24' });
    pCode.lastChild.style.textTransform = 'uppercase';
    const pDisc = field('Paystack Discount % (0 = Trial)', 'discountPct', 25, { type: 'number', min: 0, max: 90 });
    const pTargetW = el('label'); pTargetW.append(el('span', 'Voucher Applies To'));
    const pTarget = el('select');
    for (const [tv, tl] of [['all', 'All Paid Plans'], ['silver', 'Silver'], ['gold', 'Gold'], ['premium', 'Premium'], ['diamond', 'Diamond']]) {
      pTarget.append(new Option(tl, tv));
    }
    pTarget.value = 'all';
    pTargetW.append(pTarget);
    const pTierW = el('label'); pTierW.append(el('span', 'Trial Unlock Plan'));
    const pTier = el('select');
    for (const tk of ['silver', 'gold', 'premium', 'diamond']) pTier.append(new Option(tk.toUpperCase(), tk));
    pTier.value = 'gold';
    pTierW.append(pTier);
    const pDays = field('Trial Days (if 0% Disc.)', 'days', 0, { type: 'number', min: 0 });
    const pMax = field('Max Redemptions', 'max', 200, { type: 'number', min: 1 });
    const syncPromoModeFields = () => {
      const hasDisc = Number(pDisc.lastChild.value || 0) > 0;
      pTargetW.style.display = hasDisc ? '' : 'none';
      pTierW.style.display = hasDisc ? 'none' : '';
      pDays.style.display = hasDisc ? 'none' : '';
    };
    pDisc.lastChild.addEventListener('input', syncPromoModeFields);
    syncPromoModeFields();

    const pSubmit = btn('Create Voucher / Promo', null, 'btn-soft', 'plus'); pSubmit.type = 'submit';
    pForm.append(pCode, pDisc, pTargetW, pTierW, pDays, pMax, pSubmit);
    pForm.onsubmit = async e => {
      e.preventDefault();
      try {
        const discVal = Math.max(0, Math.min(90, Math.round(Number(pDisc.lastChild.value) || 0)));
        await api('/api/admin/billing/config', {
          addPromo: {
            code: pCode.lastChild.value.trim(),
            discountPct: discVal,
            targetTier: discVal > 0 ? pTarget.value : 'all',
            tier: discVal > 0 ? (pTarget.value === 'all' ? 'gold' : pTarget.value) : pTier.value,
            durationDays: discVal > 0 ? 0 : (Number(pDays.lastChild.value) || 0),
            maxUses: Number(pMax.lastChild.value) || 50
          }
        });
        toast(discVal > 0 ? `Created ${discVal}% Paystack discount voucher!` : 'Created promo unlock code!');
        loadOverview(false);
      } catch (err) { toast(err.message, true); }
    };

    const pSearchBar = el('div', '', 'feed-toolbar');
    const pSearchIn = el('input');
    pSearchIn.placeholder = 'Search promo codes…';
    pSearchIn.value = promoQuery;
    pSearchIn.oninput = e => { promoQuery = e.target.value; renderCurrentPage(); };
    pSearchBar.append(pSearchIn);

    const pFeed = el('div', '', 'feed-list');
    const filteredPromos = (d.promoCodes || []).filter(pr => !promoQuery.trim() || `${pr.code} ${pr.tier} ${pr.targetTier || ''} ${pr.discountPct || 0}`.toLowerCase().includes(promoQuery.trim().toLowerCase()));
    if (filteredPromos.length) {
      for (const pr of filteredPromos) {
        const r = el('div', '', 'feed-row');
        const leftBox = el('div', '', 'actions');
        const hasDisc = Number(pr.discountPct || 0) > 0;
        const summaryText = hasDisc
          ? `${pr.code} → ${pr.discountPct}% OFF Paystack (${!pr.targetTier || pr.targetTier === 'all' ? 'All paid plans' : pr.targetTier.toUpperCase()}) · ${pr.usesCount || 0}/${pr.maxUses} used`
          : `${pr.code} → ${pr.tier.toUpperCase()} (${pr.durationDays ? pr.durationDays + 'd trial' : 'Permanent'}) · ${pr.usesCount || 0}/${pr.maxUses} used`;
        leftBox.append(
          el('span', pr.active !== false ? 'Active' : 'Paused', pr.active !== false ? 'pill paid' : 'pill neutral'),
          el('span', summaryText)
        );
        const rActs = el('div', '', 'actions');
        if (hasDisc) {
          const isFeaturedBanner = bannerCfg.enabled && String(bannerCfg.code || '').toUpperCase() === String(pr.code || '').toUpperCase();
          rActs.append(
            btn(isFeaturedBanner ? 'Live in Banner' : 'Feature in Banner', async () => {
              await api('/api/admin/billing/config', {
                promoBanner: {
                  enabled: true,
                  code: pr.code,
                  discountPct: pr.discountPct,
                  targetTier: pr.targetTier || 'all',
                  badgeText: bannerCfg.badgeText || 'Seasonal Offer',
                  headline: bannerCfg.headline || `Save ${pr.discountPct}% on your first Paystack subscription checkout`,
                  endsAt: pr.expiresAt || bannerCfg.endsAt || null
                }
              });
              toast(`Featured ${pr.code} in pricing promo banner.`);
              loadOverview(false);
            }, isFeaturedBanner ? 'btn-soft btn-sm' : 'btn-secondary btn-sm')
          );
        }
        rActs.append(
          btn(pr.active !== false ? 'Pause' : 'Resume', async () => {
            await api('/api/admin/billing/config', { togglePromoCode: pr.code });
            toast(`${pr.active !== false ? 'Paused' : 'Activated'} promo code ${pr.code}.`);
            loadOverview(false);
          }, 'btn-secondary btn-sm'),
          btn('Delete', () => {
            openConfirmDialog({
              title: 'Delete Promo Code',
              message: `Delete promo code ${pr.code}?`,
              confirmLabel: 'Delete',
              danger: true,
              onConfirm: async () => {
                await api('/api/admin/billing/config', { deletePromoCode: pr.code });
                toast(`Deleted promo code ${pr.code}.`);
                loadOverview(false);
              }
            });
          }, 'btn-danger btn-sm')
        );
        r.append(leftBox, rActs);
        pFeed.append(r);
      }
    } else {
      pFeed.append(el('p', 'No promo codes match this filter.', 'card-sub'));
    }
    promoCard.append(pForm, pSearchBar, pFeed);

    // Manual Payment / Refund Ledger
    const txCard = el('section', '', 'card stack');
    txCard.append(el('h2', 'Payment & Refund Ledger'), el('p', 'Paystack verified charges appear automatically. Log manual transfers, filter ledger history, or record refunds.', 'card-sub'));
    const txForm = el('form', '', 'grid-2');
    txForm.style.marginBottom = '0';
    const txEm = field('Customer Email', 'email', '', { type: 'email', placeholder: 'customer@domain.com', required: 'true' });
    const txTW = el('label'); txTW.append(el('span', 'Plan'));
    const txT = el('select');
    for (const [tk, usd] of [['silver', 29], ['gold', 79], ['premium', 199], ['diamond', 499]]) txT.append(new Option(`${tk.toUpperCase()} ($${usd})`, tk));
    txT.value = 'gold';
    txTW.append(txT);
    const txAmt = field('Amount USD ($)', 'amount', 79, { type: 'number', min: 0, step: '0.01' });
    txT.onchange = () => { txAmt.lastChild.value = ({ silver: 29, gold: 79, premium: 199, diamond: 499 })[txT.value] || 79; };
    const txKW = el('label'); txKW.append(el('span', 'Type'));
    const txK = el('select'); txK.append(new Option('Payment (Auto-Upgrade)', 'payment'), new Option('Refund (Downgrade Option)', 'refund'));
    txKW.append(txK);
    const txPW = el('label'); txPW.append(el('span', 'Provider'));
    const txP = el('select');
    txP.append(new Option('Paystack (Manual)', 'Paystack (Manual)'), new Option('Bank Transfer', 'Bank Transfer'), new Option('Stripe', 'Stripe'), new Option('Admin cPanel', 'Admin cPanel'));
    txPW.append(txP);
    const txRef = field('Reference (Optional)', 'reference', '', { placeholder: 'e.g. PSK_123456' });
    const txBtn = btn('Record Transaction', null, 'btn-primary', 'check'); txBtn.type = 'submit';
    txForm.append(txEm, txTW, txAmt, txKW, txPW, txRef, txBtn);
    txForm.onsubmit = async e => {
      e.preventDefault();
      try {
        await api('/api/admin/billing/transaction', {
          email: txEm.lastChild.value.trim(),
          tier: txT.value,
          amountUsd: Number(txAmt.lastChild.value) || 0,
          kind: txK.value,
          autoDowngrade: txK.value === 'refund',
          provider: txP.value,
          reference: txRef.lastChild.value.trim() || undefined
        });
        toast('Recorded transaction & updated customer account!');
        loadOverview(false);
      } catch (err) { toast(err.message, true); }
    };

    const txTools = el('div', '', 'feed-toolbar');
    const txSearchIn = el('input');
    txSearchIn.placeholder = 'Search ledger by email, ref, or provider…';
    txSearchIn.value = txQuery;
    txSearchIn.oninput = e => { txQuery = e.target.value; renderCurrentPage(); };
    const txKindSel = el('select');
    txKindSel.append(new Option('All Entries', 'all'), new Option('Payments Only', 'payment'), new Option('Refunds Only', 'refund'));
    txKindSel.value = txFilter;
    txKindSel.onchange = e => { txFilter = e.target.value; renderCurrentPage(); };
    txTools.append(txSearchIn, txKindSel);

    const txFeed = el('div', '', 'feed-list');
    const tq = txQuery.trim().toLowerCase();
    const filteredTx = (d.transactions || []).filter(tx => {
      if (txFilter !== 'all' && tx.kind !== txFilter) return false;
      if (tq && !`${tx.email} ${tx.reference || ''} ${tx.provider || ''} ${tx.tier || ''}`.toLowerCase().includes(tq)) return false;
      return true;
    });
    if (filteredTx.length) {
      for (const tx of filteredTx.slice(0, 40)) {
        const r = el('div', '', 'feed-row');
        const refTxt = tx.reference ? ` · Ref: ${tx.reference}` : '';
        const cycleTxt = tx.billingCycle === 'annual' ? ' · Annual' : '';
        const rightBox = el('div', '', 'actions');
        rightBox.append(el('small', new Date(tx.time).toLocaleDateString()));
        if (tx.kind !== 'refund') {
          rightBox.append(btn('Refund', () => {
            txEm.lastChild.value = tx.email || '';
            txT.value = tx.tier || 'gold';
            txAmt.lastChild.value = tx.amountUsd || 0;
            txK.value = 'refund';
            txP.value = tx.provider || 'Paystack (Manual)';
            txRef.lastChild.value = tx.reference ? `REFUND-${tx.reference}` : '';
            txEm.lastChild.focus();
            toast('Prefilled refund form above — review & click Record Transaction.');
          }, 'btn-secondary btn-sm'));
        }
        r.append(
          el('span', `${tx.kind === 'refund' ? 'REFUND' : 'PAID'} $${tx.amountUsd} (${tx.currency || 'USD'}${cycleTxt}) · ${tx.email} (${String(tx.tier || '').toUpperCase()} · ${tx.provider}${refTxt})`),
          rightBox
        );
        txFeed.append(r);
      }
    } else {
      txFeed.append(el('p', 'No ledger entries match the current filter.', 'card-sub'));
    }
    txCard.append(txForm, txTools, txFeed);
    mid.append(promoCard, txCard);

    // Upgrade Intents Queue
    const intCard = el('section', '', 'card stack');
    const intHead = el('div', '', 'card-head');
    const intCopy = el('div');
    intCopy.append(el('h2', 'Customer Upgrade Intent Queue (Paywall & Checkout Triggers)'), el('p', 'Accounts that clicked locked features or started Paystack checkout.', 'card-sub'));
    intHead.append(intCopy);
    if ((d.upgradeIntents || []).length) {
      intHead.append(btn('Clear Queue', () => {
        openConfirmDialog({
          title: 'Clear Upgrade Intent Queue',
          message: `Clear all ${d.upgradeIntents.length} upgrade intent entries from the queue?`,
          confirmLabel: 'Clear Queue',
          danger: true,
          onConfirm: async () => {
            await api('/api/admin/billing/clear-intents', {});
            toast('Cleared upgrade intent queue.');
            loadOverview(false);
          }
        });
      }, 'btn-secondary btn-sm'));
    }
    const intFeed = el('div', '', 'feed-list');
    if ((d.upgradeIntents || []).length) {
      for (const it of d.upgradeIntents) {
        const matched = (d.users || []).find(u => u.id === it.userId || u.email === it.email);
        const r = el('div', '', 'feed-row');
        r.append(
          el('span', `${it.name || it.email} (${it.currentTier.toUpperCase()} → ${it.targetTier.toUpperCase()}) clicked "${it.featureTitle}"`),
          matched ? btn('Open in CRM', () => openCrmDrawer(matched), 'btn-soft btn-sm') : el('small', new Date(it.time).toLocaleString())
        );
        intFeed.append(r);
      }
    } else {
      intFeed.append(el('p', 'Paywall upgrade clicks and Paystack checkout starts appear here automatically.', 'card-sub'));
    }
    intCard.append(intHead, intFeed);

    main.replaceChildren(head, kpis, psCard, checkoutCard, bannerCard, mid, intCard);
    return;
  }

  if (activePage === 'plans') {
    const discPct = d.annualDiscountPct || 20;
    const head = el('div', '', 'page-head');
    const hLeft = el('div');
    hLeft.append(el('h1', 'Plans, Pricing & Daily Quotas Configurator'), el('p', `Live-edit monthly USD pricing (annual ${discPct}% off Paystack billing auto-scales), omnichannel limits, broadcast batch caps, and daily quotas. Leave a limit blank for Unlimited.`));
    head.append(hLeft, btn('Reset to Defaults', () => {
      openConfirmDialog({
        title: 'Reset All Tier Overrides',
        message: 'Restore all 5 subscription plans (pricing, search/lead/email quotas, omnichannel runs, and broadcast limits) to factory defaults?',
        confirmLabel: 'Reset Defaults',
        danger: true,
        onConfirm: async () => {
          await api('/api/admin/billing/config', { resetTierOverrides: true });
          toast('Restored default tier pricing & quotas.');
          loadOverview(false);
        }
      });
    }, 'btn-secondary'));

    const card = el('section', '', 'card stack');
    const wrap = el('div', '', 'table-wrap');
    const tbl = el('table', '', 'crm-table');
    tbl.innerHTML = `<thead><tr><th>Subscription Tier</th><th>Monthly USD ($)</th><th>Annual (${discPct}% Off)</th><th>Searches / Day</th><th>Leads / Day</th><th>Emails / Day</th><th>Omnichannel / Day</th><th>Broadcast Cap</th><th>Search Pages</th></tr></thead>`;
    const tb = el('tbody');
    const inputs = {};

    for (const t of d.tierCatalog || []) {
      const tr = el('tr');
      const mk = (v, ph = 'Unlimited', width = '104px') => {
        const inp = el('input');
        inp.type = 'number';
        inp.value = v === null || v === undefined ? '' : String(v);
        inp.placeholder = ph;
        inp.style.width = width;
        return inp;
      };
      inputs[t.key] = {
        monthlyUsd: mk(t.monthlyUsd ?? 0, '0', '96px'),
        dailySearchLimit: mk(t.dailySearchLimit, 'Unlimited', '104px'),
        dailyResultLimit: mk(t.dailyResultLimit, 'Unlimited', '104px'),
        dailyEmailLimit: mk(t.dailyEmailLimit, 'Unlimited', '104px'),
        dailyAdvancedSearchLimit: mk(t.dailyAdvancedSearchLimit, 'Unlimited', '104px'),
        maxBroadcastRecipients: mk(t.features?.maxBroadcastRecipients ?? 150, '150', '104px'),
        maxSearchPages: mk(t.maxSearchPages, '8', '88px')
      };
      const annualCell = el('td');
      const updateAnnualPreview = () => {
        const m = Math.max(0, Number(inputs[t.key].monthlyUsd.value) || 0);
        if (m === 0) {
          annualCell.textContent = 'Free ($0/yr)';
        } else {
          const eff = Math.round(m * (1 - discPct / 100) * 100) / 100;
          const yr = Math.round(m * 12 * (1 - discPct / 100) * 100) / 100;
          annualCell.textContent = `$${eff}/mo ($${yr}/yr)`;
        }
      };
      inputs[t.key].monthlyUsd.oninput = updateAnnualPreview;
      updateAnnualPreview();

      const td0 = el('td');
      const pRow = el('div', '', 'actions');
      pRow.append(planBadgeEl(t.key, 26), el('strong', t.displayLabel));
      td0.append(pRow);

      const td1 = el('td'); td1.append(inputs[t.key].monthlyUsd);
      const td2 = el('td'); td2.append(inputs[t.key].dailySearchLimit);
      const td3 = el('td'); td3.append(inputs[t.key].dailyResultLimit);
      const td4 = el('td'); td4.append(inputs[t.key].dailyEmailLimit);
      const td5 = el('td'); td5.append(inputs[t.key].dailyAdvancedSearchLimit);
      const td6 = el('td'); td6.append(inputs[t.key].maxBroadcastRecipients);
      const td7 = el('td'); td7.append(inputs[t.key].maxSearchPages);
      tr.append(td0, td1, annualCell, td2, td3, td4, td5, td6, td7);
      tb.append(tr);
    }
    tbl.append(tb);
    wrap.append(tbl);

    const saveBtn = btn('Save Live Tier Pricing & Quotas', async () => {
      const tierOverrides = {};
      for (const [key, f] of Object.entries(inputs)) {
        const usd = Number(f.monthlyUsd.value) || 0;
        tierOverrides[key] = {
          monthlyUsd: usd,
          price: key === 'basic' && usd === 0 ? 'Free' : `$${usd}/mo`,
          dailySearchLimit: f.dailySearchLimit.value === '' ? null : Number(f.dailySearchLimit.value),
          dailyResultLimit: f.dailyResultLimit.value === '' ? null : Number(f.dailyResultLimit.value),
          dailyEmailLimit: f.dailyEmailLimit.value === '' ? null : Number(f.dailyEmailLimit.value),
          dailyAdvancedSearchLimit: f.dailyAdvancedSearchLimit.value === '' ? null : Number(f.dailyAdvancedSearchLimit.value),
          maxBroadcastRecipients: f.maxBroadcastRecipients.value === '' ? null : Number(f.maxBroadcastRecipients.value),
          maxSearchPages: Number(f.maxSearchPages.value) || 8
        };
      }
      try {
        await api('/api/admin/billing/config', { tierOverrides });
        toast('Updated live pricing & daily quotas across all accounts!');
        loadOverview(false);
      } catch (err) { toast(err.message, true); }
    }, 'btn-primary', 'check');
    const foot = el('div', '', 'actions'); foot.append(saveBtn);
    card.append(wrap, foot);
    main.replaceChildren(head, card);
    return;
  }

  if (activePage === 'telemetry') {
    const h = d.systemHealth || {};
    const series = d.dailySeries || [];
    const verifiedRate = (k.b2bIndexCount || 0) > 0
      ? Math.round(((k.b2bVerifiedCount || 0) / k.b2bIndexCount) * 100)
      : 0;
    const replyRate = (k.totalOutreachThreads || 0) > 0
      ? ((k.repliedLeads || 0) / k.totalOutreachThreads * 100).toFixed(1)
      : '0.0';

    const head = el('div', '', 'page-head');
    const hLeft = el('div');
    hLeft.append(
      el('h1', 'Usage, Engine Telemetry & B2B Index'),
      el('p', '14-day discovery & outreach volume, pipeline conversion funnel, omnichannel breakdowns, and verified B2B records.')
    );
    const tActs = el('div', '', 'actions');
    const autoBtn = btn(autoRefreshEnabled ? 'Live Poll: On (30s)' : 'Auto-Refresh: Off', () => {
      autoRefreshEnabled = !autoRefreshEnabled;
      if (autoRefreshTimer) { clearInterval(autoRefreshTimer); autoRefreshTimer = null; }
      if (autoRefreshEnabled) {
        autoRefreshTimer = setInterval(() => {
          if (currentAdmin && !document.hidden && activePage !== 'notifications') loadOverview(false);
        }, 30000);
      }
      renderCurrentPage();
    }, autoRefreshEnabled ? 'btn-soft' : 'btn-secondary', 'refresh');
    tActs.append(autoBtn, btn('Export B2B Index CSV', () => exportB2bCsv(d.b2bSample || []), 'btn-secondary', 'fileText'));
    head.append(hLeft, tActs);

    // 8-Card Executive Telemetry KPI Strip
    const intelKpis = el('div', '', 'kpi-grid-4');
    intelKpis.append(
      makeKpiCard('Searches Today', (k.searchesToday || 0).toLocaleString(), `${(k.resultsToday || 0).toLocaleString()} leads scraped today`, 'search'),
      makeKpiCard('Outreach Sent Today', (k.emailsToday || 0).toLocaleString(), `${(k.totalOutreachThreads || 0).toLocaleString()} total threads tracked`, 'send', 'blue'),
      makeKpiCard('Audits & Warm Replies', `${(k.auditedLeads || 0).toLocaleString()} Audits`, `${(k.repliedLeads || 0).toLocaleString()} interested (${replyRate}% reply rate)`, 'shieldCheck', 'amber'),
      makeKpiCard('Active Users (DAU/WAU/MAU)', `${k.dau || 0} / ${k.wau || 0} / ${k.mau || 0}`, `${k.gmailConnectedUsers || 0} Gmail mailboxes linked`, 'zap', 'purple'),
      makeKpiCard('Indexed B2B Companies', (k.b2bIndexCount || 0).toLocaleString(), 'Auto-indexed public business directory', 'database'),
      makeKpiCard('MX / Reply-Verified Emails', (k.b2bVerifiedCount || 0).toLocaleString(), `${verifiedRate}% deliverable verification coverage`, 'checkCircle', 'blue'),
      makeKpiCard('Research Batches & Pixel', `${(k.researchBatchesTotal || 0).toLocaleString()} Batches`, `${(k.visitorPingsTotal || 0).toLocaleString()} visitor pixel reveals`, 'eye', 'amber'),
      makeKpiCard('Cold Calls Logged', (k.callsLoggedTotal || 0).toLocaleString(), 'Multichannel call outcomes tracked', 'phone', 'purple')
    );

    // Executive Split Hero: 14-Day Telemetry Chart + Lead-to-Reply Funnel
    const split = el('div', '', 'split-2');
    const chartCard = el('section', '', 'card');
    const cHead = el('div', '', 'card-head');
    cHead.append(el('h2', '14-Day Engine Usage & Telemetry'));
    const metricBtns = el('div', '', 'actions');
    for (const [mKey, mLbl] of [
      ['searches', 'Searches'],
      ['results', 'Leads'],
      ['emails', 'Emails'],
      ['audits', 'Audits'],
      ['signups', 'Signups']
    ]) {
      metricBtns.append(btn(mLbl, () => { telemetryMetric = mKey; renderCurrentPage(); }, telemetryMetric === mKey ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'));
    }
    cHead.append(metricBtns);

    const metricVals = series.map(pt => Number(pt[telemetryMetric]) || 0);
    const metricTotal = metricVals.reduce((a, b) => a + b, 0);
    const metricPeak = Math.max(0, ...metricVals);
    const metricAvg = series.length ? Math.round((metricTotal / series.length) * 10) / 10 : 0;
    const summaryStrip = el('div', '', 'chart-summary-strip tabular-num');
    summaryStrip.append(
      el('span', `14-day total: ${metricTotal.toLocaleString()}`),
      el('span', `Daily avg: ${metricAvg.toLocaleString()}`),
      el('span', `Peak day: ${metricPeak.toLocaleString()}`)
    );
    chartCard.append(cHead, buildTrendSvg(series, telemetryMetric), summaryStrip);

    const funnelCard = el('section', '', 'card');
    const funnelHead = el('div', '', 'card-head');
    funnelHead.append(
      el('h2', 'Lead-to-Reply Conversion Funnel'),
      btn('All Accounts →', () => { location.hash = '#users'; }, 'btn-soft btn-sm')
    );
    funnelCard.append(funnelHead);
    funnelCard.append(makeBarList([
      { label: 'Total Saved Leads', count: k.totalLeads || 0, color: '#0f766e' },
      { label: 'Leads With Email', count: k.leadsWithEmail || 0, color: '#2563eb' },
      { label: 'Websites Audited', count: k.auditedLeads || 0, color: '#7c3aed' },
      { label: 'Outreach Threads Sent', count: k.totalOutreachThreads || 0, color: '#d97706' },
      { label: 'Warm / Interested Replies', count: k.repliedLeads || 0, color: '#059669' }
    ]));
    split.append(chartCard, funnelCard);

    // Omnichannel Breakdown & Customer Personas
    const ch = d.channelBreakdown || {};
    const g1 = el('div', '', 'grid-2');
    const chCard = el('section', '', 'card stack');
    const chHead = el('div', '', 'card-head');
    chHead.append(
      el('h2', 'Leads Discovered by Omnichannel Engine'),
      el('span', `${((ch.mapsLocal || 0) + (ch.shopifyEcom || 0) + (ch.rentedDirectory || 0) + (ch.newDomainsLaunches || 0) + (ch.hiringRedditAds || 0)).toLocaleString()} categorized`, 'sub-meta-line tabular-num')
    );
    chCard.append(chHead, makeBarList([
      { label: 'Bing Maps, Google Maps & Local Web', count: ch.mapsLocal || 0, color: '#059669' },
      { label: 'Shopify, Klaviyo/ESPs & Etsy/Faire', count: ch.shopifyEcom || 0, color: '#2563eb' },
      { label: 'Link-in-Bio, Booking & Chamber Directories', count: ch.rentedDirectory || 0, color: '#d97706' },
      { label: 'Newly Registered Domains (crt.sh) & Launches', count: ch.newDomainsLaunches || 0, color: '#7c3aed' },
      { label: 'Hiring Job Boards, Reddit & Paid-Ad Funnels', count: ch.hiringRedditAds || 0, color: '#dc2626' }
    ]));

    const perCard = el('section', '', 'card stack');
    const perHead = el('div', '', 'card-head');
    perHead.append(el('h2', 'Customer Outreach Personas'), el('span', `${PERSONA_CATALOG.length} active personas`, 'sub-meta-line'));
    const pb = d.personaBreakdown || {};
    perCard.append(perHead, makeBarList(PERSONA_CATALOG.map(p => ({ label: p.title, count: pb[p.id] || 0, color: '#0f766e' }))));
    g1.append(chCard, perCard);

    // Top Searched Markets + Provider Readiness
    const g2 = el('div', '', 'grid-2');
    const indCard = el('section', '', 'card stack');
    indCard.append(el('h2', 'Top Searched Industries'));
    indCard.append((d.topIndustries || []).length
      ? makeBarList(d.topIndustries.map(x => ({ label: x.name, count: x.count, suffix: ' searches' })))
      : el('p', 'Customer search terms will populate here automatically.', 'card-sub'));

    const cityCard = el('section', '', 'card stack');
    cityCard.append(el('h2', 'Top Searched Cities & Markets'));
    cityCard.append((d.topCities || []).length
      ? makeBarList(d.topCities.map(x => ({ label: x.name, count: x.count, suffix: ' searches', color: '#2563eb' })))
      : el('p', 'Target cities searched by customers will populate here automatically.', 'card-sub'));
    g2.append(indCard, cityCard);

    const provCard = el('section', '', 'card stack');
    provCard.style.marginBottom = '18px';
    const provHead = el('div', '', 'card-head');
    const provCopy = el('div');
    provCopy.append(el('h2', 'Search, Audit & Delivery Providers'), el('p', 'Live backend engine readiness across discovery, AI briefs, and billing pipelines.', 'card-sub'));
    provHead.append(provCopy, btn('System Health →', () => { location.hash = '#system'; }, 'btn-soft btn-sm'));
    const pGrid = el('div', '', 'readiness-grid');
    for (const [pName, ok, detail] of [
      ['Serper Search API', h.serperConfigured, h.serperConfigured ? 'Configured & primary' : 'Public RSS/DDG fallback'],
      ['Tavily Search API', h.tavilyConfigured, h.tavilyConfigured ? 'Configured & active' : 'Optional deep search fallback'],
      ['Gemini AI Briefs', h.geminiConfigured, h.geminiConfigured ? 'Live AI personalization' : 'Deterministic smart fallback'],
      ['Paystack Billing', h.paystackConfigured, h.paystackCurrencyPinned ? `Pinned ${h.paystackCurrency}` : 'Auto FX Multi-Currency']
    ]) {
      const box = el('div', '', 'readiness-item');
      const txt = el('div');
      txt.append(el('strong', pName), el('small', detail));
      box.append(txt, el('span', ok ? 'Active' : 'Fallback', `status-label ${ok ? 'ok' : 'muted'}`));
      pGrid.append(box);
    }
    provCard.append(provHead, pGrid);

    // Structured Shared B2B Index Table (matching Executive/CRM table aesthetic)
    const b2bFilterBar = el('div', '', 'filter-bar');
    const b2bSearch = el('input');
    b2bSearch.placeholder = 'Filter indexed B2B companies by name, city, industry, website, or email…';
    b2bSearch.value = b2bQuery;
    b2bSearch.oninput = e => { b2bQuery = e.target.value; renderCurrentPage(); };

    const b2bStatSel = el('select');
    b2bStatSel.append(
      new Option('All Verification States', 'all'),
      new Option('MX / Active Verified', 'verified'),
      new Option('Unverified / Pending', 'unverified')
    );
    b2bStatSel.value = b2bStatusFilter;
    b2bStatSel.onchange = e => { b2bStatusFilter = e.target.value; renderCurrentPage(); };
    b2bFilterBar.append(b2bSearch, b2bStatSel);

    const bq = b2bQuery.trim().toLowerCase();
    const allB2b = d.b2bSample || [];
    const bRows = allB2b.filter(c => {
      const isVerified = c.emailStatus === 'verified_active' || c.emailStatus === 'mx_valid';
      if (b2bStatusFilter === 'verified' && !isVerified) return false;
      if (b2bStatusFilter === 'unverified' && isVerified) return false;
      if (bq && !`${c.name} ${c.industry} ${c.city} ${c.email || ''} ${c.website || ''} ${c.platform || ''}`.toLowerCase().includes(bq)) return false;
      return true;
    });

    const b2bTableCard = el('section', '', 'table-card');
    const b2bMetaBar = el('div', '', 'table-meta-bar');
    b2bMetaBar.append(el('span', `Shared B2B Contact Index · Showing ${bRows.length} of ${allB2b.length} previewed (${(k.b2bIndexCount || 0).toLocaleString()} total indexed)`));
    if (bq || b2bStatusFilter !== 'all') {
      b2bMetaBar.append(btn('Clear Filters', () => {
        b2bQuery = '';
        b2bStatusFilter = 'all';
        renderCurrentPage();
      }, 'btn-secondary btn-sm'));
    }
    b2bTableCard.append(b2bMetaBar);

    if (!bRows.length) {
      const emptyBox = el('div', '', 'empty-state-box');
      emptyBox.append(
        el('strong', 'No indexed B2B records match your query'),
        el('span', 'Run a business search in the customer workspace or clear filters to inspect indexed companies.'),
        btn('Reset Index Filters', () => { b2bQuery = ''; b2bStatusFilter = 'all'; renderCurrentPage(); }, 'btn-soft')
      );
      b2bTableCard.append(emptyBox);
    } else {
      const tWrap = el('div', '', 'table-wrap');
      const tbl = el('table', '', 'crm-table');
      tbl.innerHTML = '<thead><tr><th>Company &amp; Domain</th><th>Industry &amp; Market</th><th>Contact Email</th><th>Platform &amp; Audit Score</th><th>Verification</th></tr></thead>';
      const tb = el('tbody');
      for (const c of bRows) {
        const tr = el('tr');
        const tdName = el('td');
        tdName.append(
          el('strong', c.name || 'Unnamed Business'),
          el('div', c.website || 'No website recorded', 'mono-ref sub-meta-line')
        );

        const tdInd = el('td');
        tdInd.append(
          el('div', c.industry || 'General Business'),
          el('div', c.city || 'Unspecified market', 'sub-meta-line')
        );

        const tdEmail = el('td', c.email || '—', 'mono-ref');

        const tdPlat = el('td', '', 'tabular-num');
        tdPlat.append(
          el('div', c.platform || 'Custom / Website'),
          el('div', c.auditScore !== null && c.auditScore !== undefined ? `Audit Score: ${c.auditScore}/100` : 'Audit pending', 'sub-meta-line')
        );

        const tdVer = el('td');
        const isOk = c.emailStatus === 'verified_active' || c.emailStatus === 'mx_valid';
        const stLbl = c.emailStatus === 'verified_active'
          ? 'Verified Active'
          : c.emailStatus === 'mx_valid'
            ? 'MX Valid'
            : (c.emailStatus || 'Indexed');
        tdVer.append(el('span', stLbl, `status-label ${isOk ? 'ok' : 'muted'}`));

        tr.append(tdName, tdInd, tdEmail, tdPlat, tdVer);
        tb.append(tr);
      }
      tbl.append(tb);
      tWrap.append(tbl);
      b2bTableCard.append(tWrap);
    }

    main.replaceChildren(head, intelKpis, split, g1, g2, provCard, b2bFilterBar, b2bTableCard);
    return;
  }

  if (activePage === 'broadcast') {
    const h = d.systemHealth || {};
    const announcements = Array.isArray(d.announcements) ? d.announcements : [];
    const mailCampaigns = Array.isArray(d.broadcastEmails) ? d.broadcastEmails : [];
    const totalAnn = announcements.length;
    const activeAnn = announcements.filter(a => a.active !== false).length;
    const realMailCampaigns = mailCampaigns.filter(c => !c.testOnly);
    const totalMailDelivered = realMailCampaigns.reduce((sum, c) => sum + (Number(c.sentCount) || 0), 0);
    const connectedGmail = getGmailConnectedEmail() || d.adminGmailMailbox || '';
    const resendReady = Boolean(h.resendConfigured);
    const anyMailTransport = resendReady || Boolean(connectedGmail);

    const head = el('div', '', 'page-head');
    const hLeft = el('div');
    hLeft.append(
      el('h1', 'Broadcast Center'),
      el('p', 'Publish Global Customer Notification Broadcasts to in-app bells and send Broadcast Mail directly to users’ email inboxes.')
    );
    const hActs = el('div', '', 'actions');
    hActs.append(
      btn('Export Notifications CSV', () => exportBroadcastsCsv(announcements), 'btn-secondary', 'fileText'),
      btn('Export Mail History CSV', () => exportBroadcastMailCsv(mailCampaigns), 'btn-secondary', 'mail')
    );
    head.append(hLeft, hActs);

    const kpis = el('div', '', 'kpi-grid-4');
    kpis.append(
      makeKpiCard('Active In-App Broadcasts', activeAnn, `${totalAnn} total notification(s) configured`, 'bell', 'blue'),
      makeKpiCard('Mail Campaigns Sent', realMailCampaigns.length, `${mailCampaigns.length} total incl. tests`, 'send', 'purple'),
      makeKpiCard('Emails Delivered', totalMailDelivered, 'Sent directly to user inboxes', 'mail', 'green'),
      makeKpiCard('Email Delivery Engine', resendReady ? 'Resend Relay' : (connectedGmail ? 'Admin Gmail' : 'Needs Setup'), connectedGmail ? `Gmail: ${connectedGmail}` : (resendReady ? (h.broadcastFromEmail || 'Resend API Ready') : 'Connect Gmail or set RESEND_API_KEY'), 'zap', anyMailTransport ? 'green' : 'amber')
    );

    // Row 1: Global Customer Notification Broadcast (in-app bells) + History
    const notifGrid = el('div', '', 'grid-2');
    const annCard = el('section', '', 'card stack');
    annCard.append(
      el('h2', 'Global Customer Notification Broadcast'),
      el('p', 'Push, pause, resume, or remove announcements in customers’ in-app notification bells with target tier filtering.', 'card-sub')
    );
    const annForm = el('form', '', 'stack');
    const aTitle = field('Broadcast Title', 'title', '', { placeholder: 'e.g. Flash Offer: Use LAUNCH7 for 7 Days of Gold!', required: 'true' });
    const aMsg = field('Announcement Message', 'message', '', { tag: 'textarea', rows: '3', placeholder: 'Detailed message body shown inside customer notification bells…', required: 'true' });
    const annSubRow = el('div', '', 'broadcast-two-col');
    const aTW = el('label'); aTW.append(el('span', 'Target Audience Tier'));
    const aT = el('select');
    aT.append(
      new Option('All Customers', 'all'),
      new Option('Basic (Free) Only', 'basic'),
      new Option('Silver Only', 'silver'),
      new Option('Gold Only', 'gold'),
      new Option('Premium Only', 'premium'),
      new Option('Diamond Only', 'diamond')
    );
    aTW.append(aT);
    const aCtaW = el('label'); aCtaW.append(el('span', 'Destination Tab'));
    const aCta = el('select');
    aCta.append(
      new Option('Billing & Profile (#profile)', '#profile'),
      new Option('Lead Search (#search)', '#search'),
      new Option('Saved Leads (#leads)', '#leads'),
      new Option('Agent Studio (#agents)', '#agents'),
      new Option('Outreach Inbox (#inbox)', '#inbox')
    );
    aCtaW.append(aCta);
    annSubRow.append(aTW, aCtaW);
    const aBtn = btn('Publish Global Notification', null, 'btn-primary', 'megaphone'); aBtn.type = 'submit';
    annForm.append(aTitle, aMsg, annSubRow, aBtn);
    annForm.onsubmit = async e => {
      e.preventDefault();
      aBtn.disabled = true;
      try {
        await api('/api/admin/broadcast', {
          addAnnouncement: {
            title: aTitle.lastChild.value.trim(),
            message: aMsg.lastChild.value.trim(),
            targetTier: aT.value,
            ctaHash: aCta.value
          }
        });
        toast('Published global customer notification broadcast.');
        loadOverview(false);
      } catch (err) {
        toast(err.message, true);
      } finally {
        aBtn.disabled = false;
      }
    };
    annCard.append(annForm);

    const historyCard = el('section', '', 'card stack');
    const histHead = el('div', '', 'card-head');
    histHead.append(el('h2', 'Active & Past Notification Broadcasts'), el('span', `${activeAnn} live`, 'status-label ok'));
    historyCard.append(histHead, el('p', 'Pause, resume, or remove in-app bell broadcasts.', 'card-sub'));
    const aFeed = el('div', '', 'feed-list');
    if (announcements.length) {
      for (const a of announcements) {
        const r = el('div', '', 'broadcast-mail-row');
        const rTop = el('div', '', 'broadcast-mail-row-head');
        const leftMeta = el('span', `${a.active !== false ? 'Live' : 'Paused'} · ${String(a.targetTier || 'all').toUpperCase()}`, a.active !== false ? 'status-label ok' : 'status-label muted');
        const rActs = el('div', '', 'actions');
        rActs.append(
          btn(a.active !== false ? 'Pause' : 'Resume', async () => {
            await api('/api/admin/broadcast', { toggleAnnouncementId: a.id });
            toast(`${a.active !== false ? 'Paused' : 'Resumed'} announcement.`);
            loadOverview(false);
          }, 'btn-secondary btn-sm'),
          btn('Remove', () => {
            openConfirmDialog({
              title: 'Remove Announcement',
              message: `Permanently delete broadcast "${a.title}"?`,
              confirmLabel: 'Remove',
              danger: true,
              onConfirm: async () => {
                await api('/api/admin/broadcast', { deleteAnnouncementId: a.id });
                toast('Removed customer announcement.');
                loadOverview(false);
              }
            });
          }, 'btn-danger btn-sm')
        );
        rTop.append(leftMeta, rActs);
        r.append(
          rTop,
          el('div', a.title || 'Announcement', 'broadcast-mail-subject'),
          el('p', a.message || '', 'broadcast-mail-preview')
        );
        aFeed.append(r);
      }
    } else {
      aFeed.append(el('p', 'No global notification broadcasts have been published yet.', 'card-sub'));
    }
    historyCard.append(aFeed);
    notifGrid.append(annCard, historyCard);

    // Row 2: Broadcast Mail (Email directly to Users' Inboxes) + Mail History
    const mailGrid = el('div', '', 'grid-2');
    const mailCard = el('section', '', 'card stack');
    mailCard.append(
      el('h2', 'Broadcast Mail to Users’ Inboxes'),
      el('p', 'Compose and deliver real emails directly to registered users’ email inboxes via Resend or your connected Admin Gmail.', 'card-sub')
    );

    const transportBar = el('div', '', 'broadcast-transport-bar');
    const tMeta = el('div', '', 'broadcast-transport-meta');
    if (resendReady) {
      tMeta.append(
        el('span', 'Resend Relay Ready', 'status-label ok'),
        el('span', `· From: ${h.broadcastFromEmail || 'onboarding@resend.dev'}`, 'sub-meta-line')
      );
    }
    if (connectedGmail) {
      tMeta.append(
        el('span', resendReady ? '· Admin Gmail Connected' : 'Admin Gmail Ready', 'status-label ok'),
        el('span', `(${connectedGmail})`, 'sub-meta-line')
      );
    }
    if (!anyMailTransport) {
      tMeta.append(
        el('span', 'Email Sender Needed', 'status-label warn'),
        el('span', 'Connect Gmail below or set RESEND_API_KEY in server env.', 'sub-meta-line')
      );
    }
    const tActs = el('div', '', 'actions');
    const connectBtn = btn(connectedGmail ? 'Switch Gmail Sender' : 'Connect Gmail Sender', async () => {
      connectBtn.disabled = true;
      try {
        const res = await connectGmailPopup();
        toast(`Connected Gmail sender: ${res.email}`);
        loadOverview(false);
      } catch (err) {
        toast(err.message, true);
      } finally {
        connectBtn.disabled = false;
      }
    }, connectedGmail ? 'btn-secondary btn-sm' : 'btn-soft btn-sm', 'mail');
    tActs.append(connectBtn);
    if (getGmailAccessToken()) {
      tActs.append(btn('Disconnect', async () => {
        await clearGmailToken();
        toast('Disconnected browser Gmail sender.');
        renderCurrentPage();
      }, 'btn-secondary btn-sm'));
    }
    transportBar.append(tMeta, tActs);
    mailCard.append(transportBar);

    const mailForm = el('form', '', 'stack');
    const mConfigRow = el('div', '', 'broadcast-two-col');
    const mAudW = el('label'); mAudW.append(el('span', 'Target Email Audience'));
    const mAud = el('select');
    mAud.append(
      new Option('All Active Users', 'all'),
      new Option('Basic (Free) Users', 'basic'),
      new Option('Silver Users', 'silver'),
      new Option('Gold Users', 'gold'),
      new Option('Premium Users', 'premium'),
      new Option('Diamond Users', 'diamond'),
      new Option('Custom Recipient Emails', 'custom')
    );
    mAudW.append(mAud);

    const mChanW = el('label'); mChanW.append(el('span', 'Delivery Channel'));
    const mChan = el('select');
    mChan.append(
      new Option('Auto (Resend → Admin Gmail)', 'auto'),
      new Option('Resend Email Relay', 'resend'),
      new Option('Connected Admin Gmail', 'gmail')
    );
    mChanW.append(mChan);
    mConfigRow.append(mAudW, mChanW);

    const mHint = el('p', '', 'broadcast-recipient-hint');
    const mCustomWrap = field('Recipient Emails (comma or line separated)', 'customEmails', '', {
      tag: 'textarea',
      rows: '2',
      placeholder: 'user1@example.com, user2@example.com'
    });
    mCustomWrap.hidden = true;

    const allRegisteredUsers = Array.isArray(d.users) ? d.users : [];
    const countMatchingRecipients = () => {
      const aud = mAud.value;
      if (aud === 'custom') {
        const list = String(mCustomWrap.lastChild.value || '').split(/[\s,;]+/).map(s => s.trim()).filter(s => s.includes('@'));
        return new Set(list.map(s => s.toLowerCase())).size;
      }
      return allRegisteredUsers.filter(u => {
        if (!u?.email || u.status === 'suspended') return false;
        return aud === 'all' || String(u.tier || 'basic').toLowerCase() === aud;
      }).length;
    };
    const updateRecipientHint = () => {
      const aud = mAud.value;
      mCustomWrap.hidden = aud !== 'custom';
      const cnt = countMatchingRecipients();
      mHint.textContent = aud === 'custom'
        ? `Ready to deliver to ${cnt} valid custom email address${cnt === 1 ? '' : 'es'}.`
        : `Targets ${cnt} active user inbox${cnt === 1 ? '' : 'es'} (suspended accounts excluded).`;
    };
    mAud.onchange = updateRecipientHint;
    mCustomWrap.lastChild.oninput = updateRecipientHint;
    updateRecipientHint();

    const mSubject = field('Email Subject', 'subject', '', {
      placeholder: 'e.g. Important Update: New Agent Studio Capabilities',
      maxlength: '160',
      required: 'true'
    });
    const mBody = field('Email Body', 'body', '', {
      tag: 'textarea',
      rows: '6',
      placeholder: 'Write your message here. Multi-paragraph line breaks are formatted cleanly into an HTML + plain text email that lands right in users’ inboxes.',
      required: 'true'
    });

    const mCtaRow = el('div', '', 'broadcast-two-col');
    const mCtaLabel = field('Optional Button Label', 'ctaLabel', '', { placeholder: 'e.g. Open Job Hunta', maxlength: '60' });
    const mCtaUrl = field('Optional Button Link (HTTPS)', 'ctaUrl', '', { placeholder: 'Defaults to your app workspace if left blank' });
    mCtaRow.append(mCtaLabel, mCtaUrl);

    const mAlsoBellLabel = el('label', '', 'broadcast-check-row');
    const mAlsoBell = document.createElement('input');
    mAlsoBell.type = 'checkbox';
    mAlsoBellLabel.append(mAlsoBell, document.createTextNode('Also publish this broadcast to in-app notification bells'));

    const mActions = el('div', '', 'actions');
    const sendTestBtn = btn('Send Test to My Inbox', async () => {
      const subjectVal = mSubject.lastChild.value.trim();
      const bodyVal = mBody.lastChild.value.trim();
      if (!subjectVal || !bodyVal) {
        toast('Enter both an email subject and message before sending a test.', true);
        return;
      }
      sendTestBtn.disabled = true;
      sendTestBtn.textContent = 'Sending Test…';
      try {
        const res = await api('/api/admin/broadcast-mail', {
          subject: subjectVal,
          body: bodyVal,
          channel: mChan.value,
          ctaLabel: mCtaLabel.lastChild.value.trim(),
          ctaUrl: mCtaUrl.lastChild.value.trim(),
          testOnly: true,
          testEmail: currentAdmin?.email || ''
        });
        toast(`Test email delivered to ${currentAdmin?.email || 'your inbox'} via ${res.campaign?.provider || 'mail'}.`);
        loadOverview(false);
      } catch (err) {
        toast(err.message, true);
      } finally {
        sendTestBtn.disabled = false;
        sendTestBtn.replaceChildren(iconEl('mail', 15), document.createTextNode('Send Test to My Inbox'));
      }
    }, 'btn-secondary', 'mail');

    const sendBlastBtn = btn('Send Broadcast Mail', null, 'btn-primary', 'send');
    sendBlastBtn.type = 'submit';
    mActions.append(sendTestBtn, sendBlastBtn);

    mailForm.append(mConfigRow, mHint, mCustomWrap, mSubject, mBody, mCtaRow, mAlsoBellLabel, mActions);
    mailForm.onsubmit = e => {
      e.preventDefault();
      const subjectVal = mSubject.lastChild.value.trim();
      const bodyVal = mBody.lastChild.value.trim();
      if (!subjectVal || !bodyVal) {
        toast('Enter a subject and email message.', true);
        return;
      }
      const targetCount = countMatchingRecipients();
      if (!targetCount) {
        toast('No matching user email addresses found for the selected audience.', true);
        return;
      }
      openConfirmDialog({
        title: 'Confirm Broadcast Mail',
        message: `Send "${subjectVal}" to ${targetCount} user inbox${targetCount === 1 ? '' : 'es'} now?`,
        confirmLabel: `Send to ${targetCount} User${targetCount === 1 ? '' : 's'}`,
        onConfirm: async () => {
          sendBlastBtn.disabled = true;
          sendBlastBtn.textContent = 'Sending Broadcast…';
          try {
            const res = await api('/api/admin/broadcast-mail', {
              subject: subjectVal,
              body: bodyVal,
              audience: mAud.value,
              customEmails: mCustomWrap.lastChild.value,
              channel: mChan.value,
              ctaLabel: mCtaLabel.lastChild.value.trim(),
              ctaUrl: mCtaUrl.lastChild.value.trim(),
              alsoNotifyInApp: Boolean(mAlsoBell.checked)
            });
            const c = res.campaign || {};
            toast(`Delivered ${c.sentCount || 0} of ${c.recipientCount || 0} emails via ${c.provider || 'email'}${c.failedCount ? ` (${c.failedCount} failed)` : ''}.`, (c.sentCount || 0) === 0);
            loadOverview(false);
          } catch (err) {
            toast(err.message, true);
          } finally {
            sendBlastBtn.disabled = false;
            sendBlastBtn.replaceChildren(iconEl('send', 15), document.createTextNode('Send Broadcast Mail'));
          }
        }
      });
    };
    mailCard.append(mailForm);

    const mailHistoryCard = el('section', '', 'card stack');
    const mhHead = el('div', '', 'card-head');
    mhHead.append(el('h2', 'Broadcast Mail History'), el('span', `${mailCampaigns.length} logged`, 'status-label muted tabular-num'));
    mailHistoryCard.append(mhHead, el('p', 'Delivery receipts, provider used, and recipient counts for sent user inbox broadcasts.', 'card-sub'));
    const mailFeed = el('div', '', 'feed-list');
    if (mailCampaigns.length) {
      for (const c of mailCampaigns) {
        const row = el('div', '', 'broadcast-mail-row');
        const top = el('div', '', 'broadcast-mail-row-head');
        let stText = 'Delivered';
        let stCls = 'status-label ok';
        if (c.testOnly) { stText = 'Test'; stCls = 'status-label info'; }
        else if ((Number(c.sentCount) || 0) === 0 && (Number(c.failedCount) || 0) > 0) { stText = 'Failed'; stCls = 'status-label err'; }
        else if ((Number(c.failedCount) || 0) > 0) { stText = 'Partial'; stCls = 'status-label warn'; }

        top.append(
          el('span', `${stText} · ${c.sentCount ?? 0}/${c.recipientCount ?? 0} delivered`, `${stCls} tabular-num`),
          el('small', new Date(c.createdAt || Date.now()).toLocaleString(), 'tabular-num')
        );
        const metaParts = [
          `Audience: ${String(c.audience || 'all').toUpperCase()}`,
          `Via: ${String(c.provider || 'email').toUpperCase()}`,
          c.senderEmail ? `From: ${c.senderEmail}` : '',
          c.alsoNotifiedInApp ? 'Bell synced' : '',
          c.failedCount ? `${c.failedCount} failed` : ''
        ].filter(Boolean);
        row.append(
          top,
          el('div', c.subject || '(No Subject)', 'broadcast-mail-subject'),
          el('p', c.preview || '', 'broadcast-mail-preview'),
          el('div', metaParts.join(' · '), 'sub-meta-line')
        );
        mailFeed.append(row);
      }
    } else {
      mailFeed.append(el('p', 'No Broadcast Mail campaigns have been sent yet. Send a test email or compose your first user broadcast on the left.', 'card-sub'));
    }
    mailHistoryCard.append(mailFeed);
    mailGrid.append(mailCard, mailHistoryCard);

    main.replaceChildren(head, kpis, notifGrid, mailGrid);
    return;
  }

  if (activePage === 'events') {
    const allErrors = Array.isArray(d.errorEvents) ? d.errorEvents : [];
    const openErrors = allErrors.filter(e => !e.resolved);
    const criticalOpen = openErrors.filter(e => e.severity === 'critical').length;
    const affectedUsers = new Set(openErrors.map(e => e.userEmail || e.userId).filter(Boolean)).size;
    const resolvedCount = allErrors.filter(e => e.resolved).length;

    const head = el('div', '', 'page-head');
    const hLeft = el('div');
    hLeft.append(
      el('h1', 'Events & Application Errors'),
      el('p', 'Server crashes, API failures, background worker issues, and browser errors collected privately here—never dumped to end users.')
    );
    const hActs = el('div', '', 'actions');
    const resolveAllBtn = btn('Resolve All', async () => {
      try {
        const res = await api('/api/admin/events', { action: 'resolve_all' });
        overviewData.errorEvents = res.errorEvents || [];
        overviewData.unresolvedErrorCount = res.unresolvedErrorCount || 0;
        const badge = $('#nav-events-badge');
        if (badge) { badge.textContent = String(overviewData.unresolvedErrorCount); badge.classList.toggle('danger', overviewData.unresolvedErrorCount > 0); }
        toast('Marked all open errors as resolved.');
        renderCurrentPage();
      } catch (err) { toast(err.message, true); }
    }, 'btn-soft', 'checkCircle');
    resolveAllBtn.disabled = !openErrors.length;
    const clearResolvedBtn = btn('Clear Resolved', async () => {
      try {
        const res = await api('/api/admin/events', { action: 'clear_resolved' });
        overviewData.errorEvents = res.errorEvents || [];
        overviewData.unresolvedErrorCount = res.unresolvedErrorCount || 0;
        toast('Cleared resolved error events.');
        renderCurrentPage();
      } catch (err) { toast(err.message, true); }
    }, 'btn-secondary', 'trash');
    clearResolvedBtn.disabled = !resolvedCount;
    hActs.append(
      btn('Export CSV', () => exportErrorEventsCsv(allErrors), 'btn-secondary', 'fileText'),
      resolveAllBtn,
      clearResolvedBtn
    );
    head.append(hLeft, hActs);

    const kpis = el('div', '', 'kpi-grid-4');
    kpis.append(
      makeKpiCard('Open Errors', openErrors.length, `${openErrors.reduce((s, e) => s + (Number(e.count) || 1), 0)} total occurrences`, 'alertTriangle', openErrors.length ? 'amber' : ''),
      makeKpiCard('Critical Issues', criticalOpen, criticalOpen ? 'Immediate attention suggested' : 'No critical issues open', 'zap', criticalOpen ? 'purple' : ''),
      makeKpiCard('Affected Accounts', affectedUsers, 'Unique signed-in users impacted', 'users', 'blue'),
      makeKpiCard('Resolved Events', resolvedCount, `${allErrors.length} tracked in buffer`, 'checkCircle')
    );

    const eventsCard = el('section', '', 'card stack');
    const toolbar = el('div', '', 'feed-toolbar events-toolbar');
    const searchIn = el('input');
    searchIn.type = 'search';
    searchIn.placeholder = 'Search message, route, page, user, or stack…';
    searchIn.value = eventQuery;
    const sevSel = el('select');
    sevSel.append(new Option('All Severities', 'all'), new Option('Critical', 'critical'), new Option('Error', 'error'), new Option('Warning', 'warn'));
    sevSel.value = eventSeverityFilter;
    const srcSel = el('select');
    srcSel.append(
      new Option('All Sources', 'all'),
      new Option('Server', 'server'),
      new Option('Client', 'client'),
      new Option('Worker', 'worker'),
      new Option('API', 'api'),
      new Option('Cron', 'cron')
    );
    srcSel.value = eventSourceFilter;
    const stSel = el('select');
    stSel.append(new Option('Open Only', 'open'), new Option('Resolved Only', 'resolved'), new Option('All Statuses', 'all'));
    stSel.value = eventStatusFilter;
    toolbar.append(searchIn, sevSel, srcSel, stSel);
    const listWrap = el('div', '', 'events-error-list');
    const syncBadge = count => {
      const badge = $('#nav-events-badge');
      if (badge) {
        badge.textContent = String(count);
        badge.classList.toggle('danger', count > 0);
      }
    };
    const mutateEvent = async (action, id, doneMsg) => {
      try {
        const res = await api('/api/admin/events', { action, id });
        overviewData.errorEvents = res.errorEvents || [];
        overviewData.unresolvedErrorCount = res.unresolvedErrorCount || 0;
        syncBadge(overviewData.unresolvedErrorCount);
        toast(doneMsg);
        renderCurrentPage();
      } catch (err) { toast(err.message, true); }
    };

    const renderEventRows = () => {
      const q = eventQuery.trim().toLowerCase();
      const filtered = allErrors.filter(ev => {
        if (eventStatusFilter === 'open' && ev.resolved) return false;
        if (eventStatusFilter === 'resolved' && !ev.resolved) return false;
        if (eventSeverityFilter !== 'all' && ev.severity !== eventSeverityFilter) return false;
        if (eventSourceFilter !== 'all' && ev.source !== eventSourceFilter) return false;
        if (q && !`${ev.message} ${ev.route} ${ev.page} ${ev.userEmail} ${ev.source} ${ev.code} ${ev.stack}`.toLowerCase().includes(q)) return false;
        return true;
      });
      listWrap.replaceChildren();
      if (!filtered.length) {
        const emptyMsg = allErrors.length
          ? 'No error events match your current filters.'
          : 'All clear — no bugs or application errors have been reported yet.';
        listWrap.append(el('p', emptyMsg, 'card-sub'));
        return;
      }
      for (const ev of filtered) {
        const row = el('article', '', `event-error-card${ev.resolved ? ' is-resolved' : ''} is-${ev.severity || 'error'}`);
        const top = el('div', '', 'event-error-head');
        const tags = el('div', '', 'event-error-tags');
        const sevCls = ev.severity === 'critical' ? 'pill danger' : ev.severity === 'warn' ? 'pill amber' : 'pill trial';
        tags.append(
          el('span', (ev.severity || 'error').toUpperCase(), sevCls),
          el('span', (ev.source || 'server').toUpperCase(), 'pill neutral')
        );
        if (ev.status) tags.append(el('span', `HTTP ${ev.status}`, 'pill neutral'));
        if ((Number(ev.count) || 1) > 1) tags.append(el('span', `×${ev.count}`, 'pill comped'));
        if (ev.resolved) tags.append(el('span', 'RESOLVED', 'pill paid'));

        const tsText = ev.lastSeenAt && ev.lastSeenAt !== ev.time
          ? `Last seen ${new Date(ev.lastSeenAt).toLocaleString()} (first ${new Date(ev.time).toLocaleString()})`
          : new Date(ev.time).toLocaleString();
        const acts = el('div', '', 'actions');
        acts.append(
          btn(ev.resolved ? 'Reopen' : 'Resolve', () => mutateEvent(ev.resolved ? 'reopen' : 'resolve', ev.id, ev.resolved ? 'Error reopened.' : 'Error marked as resolved.'), ev.resolved ? 'btn-secondary btn-sm' : 'btn-soft btn-sm'),
          btn('Delete', () => mutateEvent('delete', ev.id, 'Error event removed.'), 'btn-danger btn-sm')
        );
        top.append(tags, acts);

        const msgEl = el('p', ev.message || 'Application error', 'event-error-msg');
        const metaParts = [
          ev.userEmail ? `User: ${ev.userEmail}` : 'Anonymous visitor',
          ev.route ? `Route: ${ev.method ? ev.method + ' ' : ''}${ev.route}` : '',
          ev.page ? `Page: ${ev.page}` : '',
          tsText
        ].filter(Boolean);
        const metaEl = el('div', metaParts.join(' · '), 'sub-meta-line');

        row.append(top, msgEl, metaEl);
        if (ev.stack) {
          const det = el('details', '', 'event-error-details');
          det.append(el('summary', 'View stack trace'));
          const pre = el('pre', ev.stack, 'event-error-stack');
          det.append(pre);
          row.append(det);
        }
        listWrap.append(row);
      }
    };

    searchIn.oninput = e => {
      eventQuery = e.target.value;
      renderEventRows();
    };
    sevSel.onchange = e => { eventSeverityFilter = e.target.value; renderEventRows(); };
    srcSel.onchange = e => { eventSourceFilter = e.target.value; renderEventRows(); };
    stSel.onchange = e => { eventStatusFilter = e.target.value; renderEventRows(); };
    renderEventRows();
    eventsCard.append(toolbar, listWrap);

    const activityCard = el('section', '', 'card stack');
    const actHead = el('div', '', 'card-head');
    actHead.append(el('h2', 'Recent Platform Activity'), el('span', `${(d.recentEvents || []).length} events`, 'pill neutral'));
    const actFeed = el('div', '', 'feed-list');
    if ((d.recentEvents || []).length) {
      for (const ev of d.recentEvents.slice(0, 30)) {
        const r = el('div', '', 'feed-row');
        r.append(el('span', ev.summary), el('small', new Date(ev.time).toLocaleString()));
        actFeed.append(r);
      }
    } else {
      actFeed.append(el('p', 'Recent signups, searches, payments, and error summaries appear here.', 'card-sub'));
    }
    activityCard.append(actHead, actFeed);

    const discoveryCard=el('section','','card stack');
    discoveryCard.append(el('h2','Discovery operation history'),el('p','Run reference, workspace, progress, result counts and daily allowance. Only administrators see workspace identifiers.','card-sub'));
    const operations=el('div','','feed-list');
    for(const row of (d.discoveryOperations||[]).slice(0,100)){
      const u=row.resultUsage;const item=el('div','','feed-row');
      item.append(el('strong',row.outcome+' · '+row.phase+' · Stage '+row.stage),el('span','Saved '+row.savedCount+(u?' · Daily results '+u.used+'/'+(u.limit===null?'unlimited':u.limit)+(u.percent===null?'':' ('+u.percent+'%)'):'')),el('small','Run '+row.runId+' · Workspace '+row.userId+' · '+new Date(row.time).toLocaleString()));operations.append(item);
    }
    if(!operations.childNodes.length)operations.append(el('p','Discovery operations will appear here as users run searches.','card-sub'));
    discoveryCard.append(operations);
    const supportCard=el('section','','card stack');supportCard.append(el('h2','Support inquiries'),el('p','Private customer questions and feedback. Slack and Telegram receive the reference only.','card-sub'));
    const supportRows=el('div','','feed-list');
    for(const row of (d.supportInquiries||[])){
      const item=el('div','','feed-row');item.append(el('strong',row.category+' · '+row.status),el('span',row.message),el('small','Ref '+row.id+' · Workspace '+row.userId+' · '+new Date(row.time).toLocaleString()));
      item.append(btn(row.status==='open'?'Mark resolved':'Reopen',async()=>{try{const res=await api('/api/admin/support/inquiries',{id:row.id,status:row.status==='open'?'resolved':'open'});row.status=res.status;renderCurrentPage();}catch(error){toast(error.message,true);}},'btn-secondary btn-sm'));supportRows.append(item);
    }
    if(!supportRows.childNodes.length)supportRows.append(el('p','No support inquiries yet.','card-sub'));supportCard.append(supportRows);
    main.replaceChildren(head, kpis, eventsCard, activityCard,discoveryCard,supportCard);
    return;
  }

  if (activePage === 'notifications') {
    const head = el('div', '', 'page-head');
    const copy = el('div'); copy.append(el('h1','Notifications'), el('p','Manage Slack and Telegram alerts, activity digests, and delivery history.'));
    const actions = el('div', '', 'actions');
    const scheduleStatus = el('p', '', 'card-sub');
    scheduleStatus.setAttribute('aria-live', 'polite');
    const onDeliveryUpdate = res => {
      overviewData.notificationDeliveries = res.notificationDeliveries || [];
      overviewData.notificationSchedule = res.schedule;
      showSchedule(res.schedule);
      refreshNotificationHistory();
    };
    const showSchedule = schedule => {
      scheduleStatus.textContent = schedule?.time
        ? `${schedule.ok ? 'Last scheduled check completed' : 'Last scheduled check had a delivery failure'} · ${new Date(schedule.time).toLocaleString()}`
        : 'No scheduled check recorded yet.';
    };
    showSchedule(d.notificationSchedule);
    const runDue = btn('Run due notifications', async () => {
      runDue.disabled = true;
      try {
        const res = await api('/api/admin/notifications/run', {});
        onDeliveryUpdate(res);
        toast(res.skipped ? 'A notification check is already running.' : res.ok ? 'Notification check completed.' : 'Check recent deliveries for failures.', res.ok === false);
      } catch (error) { toast(error.message, true); }
      finally { runDue.disabled = false; }
    }, 'btn-primary', 'zap');
    actions.append(runDue, btn('Refresh delivery history', async () => { try { onDeliveryUpdate(await api('/api/admin/notifications/history')); toast('Delivery history refreshed.'); } catch(err) { toast(err.message,true); } }, 'btn-secondary','refresh'),
      btn('Open Events & Errors', () => { location.hash = '#events'; }, 'btn-secondary','alertTriangle'));
    head.append(copy, actions);
    const slack = d.opsConfig?.slack || {}, tg = d.opsConfig?.telegram || {};
    const summary = el('div', '', 'notification-overview');
    for (const [label, ready, enabled, last, success] of [
      ['Slack · Operational alerts',slack.ready,slack.enabled,slack.lastDeliveryAt,slack.lastDeliveryOk],
      ['Slack · Product activity',slack.activityReady,slack.activityEnabled,slack.activityLastDeliveryAt,slack.activityLastDeliveryOk],
      ['Telegram · Phone alerts',tg.ready,tg.enabled,tg.lastDeliveryAt,tg.lastDeliveryOk]
    ]) {
      const tile = el('section', '', 'card stack');
      tile.append(el('h3',label),el('strong', !ready ? 'Not configured' : enabled ? 'Enabled' : 'Disabled'),
        el('small',last ? (success ? 'Last delivery succeeded · ' : 'Last delivery failed · ') + new Date(last).toLocaleString() : 'No delivery recorded','card-sub'));
      summary.append(tile);
    }
    const policy = el('section', '', 'card stack');
    policy.append(el('h2','Routing and priority'), el('p','Operational alerts and product activity are separate. Full application logs remain in Admin.','card-sub'));
    const routes = el('div','','notification-overview');
    for (const [title, description] of [
      ['Critical and security','Slack errors and Telegram priority alerts when enabled; bypass minimum severity for immediate threats.'],
      ['Warnings and errors','Slack minimum severity and cooldown; Telegram immediate or batched routine error digests.'],
      ['Usage and activities','Slack aggregate activity subscriptions; Telegram signup, payment, summary and report preferences.']
    ]) { const tile = el('div','','tg-status-strip'); tile.append(el('strong',title),el('small',description)); routes.append(tile); }
    policy.append(routes, scheduleStatus);
    const history = el('section','','card stack'); history.id = 'notification-delivery-history';
    const channel = el('select'); channel.id = 'notification-channel-filter';
    channel.setAttribute('aria-label', 'Delivery destination');
    for (const [value,label] of [['all','All destinations'],['slack-errors','Slack errors'],['slack-activity','Slack activity'],['slack-telemetry','Slack admin logs'],['telegram','Telegram']]) { const opt=el('option',label);opt.value=value;channel.append(opt); }
    const outcome = el('select'); outcome.id='notification-outcome-filter';
    outcome.setAttribute('aria-label', 'Delivery outcome');
    for (const [value,label] of [['all','All outcomes'],['ok','Delivered'],['failed','Failed']]) { const opt=el('option',label);opt.value=value;outcome.append(opt); }
    const filters=el('div','','grid-2'); filters.append(channel,outcome);
    const feed=el('div','','feed-list'); feed.id='notification-delivery-feed';
    channel.onchange=refreshNotificationHistory; outcome.onchange=refreshNotificationHistory;
    history.append(el('h2','Recent delivery attempts'),el('p','Transport acceptance, not confirmation that the message was read. Includes new attempts after this release; the full event log is separate.','card-sub'),filters,feed);
    main.replaceChildren(head,summary,policy,buildSlackNotificationPanel({slackCfg:slack}),buildTelegramNotificationPanel({tgCfg:tg,onReload:()=>loadOverview(false)}),history);
    refreshNotificationHistory();
    return;
  }
  if (activePage === 'system') {
    const h = d.systemHealth || {};
    const apiU = d.apiUsage || {};
    const head = el('div', '', 'page-head');
    const hLeft = el('div');
    hLeft.append(el('h1', 'System Health, API Monitoring & Audit Log'), el('p', 'Real-time system API request metrics, token telemetry, environment readiness checks, co-admin permissions, and security audit logs.'));
    const sysHeadActs = el('div', '', 'actions');
    sysHeadActs.append(
      btn(`Events & Errors (${d.unresolvedErrorCount || 0})`, () => { location.hash = '#events'; }, (d.unresolvedErrorCount || 0) > 0 ? 'btn-danger' : 'btn-soft', 'alertTriangle'),
      btn('Export Audit CSV', () => exportAuditCsv(d.auditLog || []), 'btn-secondary', 'fileText')
    );
    head.append(hLeft, sysHeadActs);

    const kpis = el('div', '', 'kpi-grid-4');
    kpis.append(
      makeKpiCard('Total API Requests', apiU.totalCalls || 0, `${apiU.errorRatePct || 0}% error rate`, 'zap'),
      makeKpiCard('Gemini AI Tokens', `${apiU.totalTokens || 0} tokens`, `${apiU.geminiCalls || 0} AI inference calls`, 'sparkles', 'purple'),
      makeKpiCard('Avg API Latency', `${apiU.avgLatencyMs || 0}ms`, `Search: ${apiU.searchCalls || 0} · Paystack: ${apiU.paystackCalls || 0}`, 'activity', 'blue'),
      makeKpiCard('Supabase Postgres', h.supabaseConfigured ? (h.supabaseConnected ? `${h.supabaseLatencyMs}ms` : 'Offline') : 'Local JSON', `${h.dbCounts?.users || 0} users · ${h.dbCounts?.leads || 0} leads`, 'database'),
      makeKpiCard('Google Gmail OAuth', h.gmailOAuthConfigured ? 'Configured' : 'Not Set', `${k.gmailConnectedUsers || 0} linked mailboxes`, 'mail', 'blue'),
      makeKpiCard('Gemini 2.5 Flash AI', h.geminiConfigured ? 'Active' : 'Smart Fallback', h.serperConfigured || h.tavilyConfigured ? 'Serper/Tavily Active' : 'Built-in Multi-Engine', 'sparkles', 'purple'),
      makeKpiCard('Agent Studio Worker', h.agentWorker?.status || 'No tick yet', h.agentWorker?.lastCompletedAt ? `Last tick ${new Date(h.agentWorker.lastCompletedAt).toLocaleString()} · ${h.agentWorker.queueDepth || 0} queued` : 'Apply the worker migration and configure a scheduler', 'refresh', 'blue'),
      makeKpiCard('Node Server Runtime', `${h.memoryRssMb || 0} MB RSS`, `Uptime: ${Math.floor((h.uptimeSeconds || 0) / 60)}m · Heap ${h.heapUsedMb || 0} MB`, 'zap', 'amber')
    );

    const envCard = el('section', '', 'card stack');
    envCard.style.marginBottom = '18px';
    envCard.append(el('h2', 'Environment & Integration Readiness Checklist'));
    const envGrid = el('div', '', 'readiness-grid');
    for (const [label, ok, keyHint] of [
      ['PAYSTACK_SECRET_KEY', h.paystackConfigured, 'Checkout init & verify'],
      ['BILLING_WEBHOOK_SECRET', h.webhookSecretConfigured, 'Signed Paystack/billing webhooks'],
      ['SUPABASE_URL / KEY', h.supabaseConfigured && h.supabaseConnected, 'Postgres persistence'],
      ['GOOGLE_CLIENT_ID', h.gmailOAuthConfigured, 'Customer & Admin Gmail OAuth'],
      ['RESEND_API_KEY', h.resendConfigured, h.broadcastFromEmail ? `Broadcast Mail (${h.broadcastFromEmail})` : 'Transactional Broadcast Mail to inboxes'],
      ['GEMINI_API_KEY', h.geminiConfigured, 'AI outreach personalization'],
      ['SERPER_API_KEY', h.serperConfigured, 'Google Maps & SERP discovery'],
      ['TAVILY_API_KEY', h.tavilyConfigured, 'Deep web enrichment'],
      ['TELEGRAM_BOT_TOKEN / CHAT_ID', Boolean(d.opsConfig?.telegram?.ready), 'Real-time phone alerts & webhook bot'],
      ['GOOGLE_MAPS / TWILIO', h.googleMapsConfigured || h.twilioConfigured, 'Places / SMS outreach optional']
    ]) {
      const box = el('div', '', 'readiness-item');
      const txt = el('div');
      txt.append(el('strong', label), el('small', keyHint));
      box.append(txt, el('span', ok ? 'Ready' : 'Not Set', ok ? 'pill paid' : 'pill neutral'));
      envGrid.append(box);
    }
    envCard.append(envGrid);

    const quotaCard = el('section', '', 'card stack');
    quotaCard.append(el('h2', 'Real-Time API Quota & Rate-Limit Monitoring'), el('p', 'Daily consumption quotas and rate-limit ceilings for Tavily, Serper, and Gemini AI APIs.', 'card-sub'));
    const quotaGrid = el('div', '', 'grid-3');

    const geminiTokens = apiU.totalTokens || 0;
    const geminiLimit = 1000000;
    const geminiPct = Math.min(100, Math.round((geminiTokens / geminiLimit) * 100));

    const tavilyCalls = apiU.tavilyCallsToday || 0;
    const tavilyLimit = 1000;
    const tavilyPct = Math.min(100, Math.round((tavilyCalls / tavilyLimit) * 100));

    const serperCalls = apiU.serperCallsToday || 0;
    const serperLimit = 2500;
    const serperPct = Math.min(100, Math.round((serperCalls / serperLimit) * 100));

    for (const [name, current, limit, pct, defaultStatus, unit] of [
      ['Gemini AI API', geminiTokens, geminiLimit, geminiPct, 'Healthy', 'tokens'],
      ['Tavily Web Search', tavilyCalls, tavilyLimit, tavilyPct, 'Optimal', 'queries'],
      ['Serper Google Search', serperCalls, serperLimit, serperPct, 'Active', 'queries']
    ]) {
      const box = el('div', '', 'card stack');
      box.style.padding = '16px';
      box.style.background = 'var(--surface-alt)';
      box.style.transition = 'transform 200ms ease, box-shadow 200ms ease';
      box.onmouseenter = () => { box.style.transform = 'translateY(-2px)'; box.style.boxShadow = '0 8px 24px rgba(15, 23, 42, 0.08)'; };
      box.onmouseleave = () => { box.style.transform = 'none'; box.style.boxShadow = 'none'; };

      const status = pct >= 85 ? 'Critical (>85%)' : pct >= 70 ? 'Warning (70%)' : defaultStatus;
      const statusClass = pct >= 85 ? 'pill danger' : pct >= 70 ? 'pill amber' : 'pill paid';

      const hRow = el('div', '', 'card-head');
      hRow.append(el('strong', name), el('span', status, statusClass));
      const barWrap = el('div', '', 'progress-wrap');
      barWrap.style.height = '8px';
      barWrap.style.background = 'rgba(15, 23, 42, 0.08)';
      barWrap.style.borderRadius = '4px';
      barWrap.style.overflow = 'hidden';
      const barFill = el('div');
      barFill.style.height = '100%';
      barFill.style.width = `${Math.max(3, pct)}%`;
      barFill.style.background = pct >= 85 ? '#ef4444' : pct >= 70 ? '#f59e0b' : 'var(--accent)';
      barFill.style.transition = 'width 600ms cubic-bezier(0.34, 1.56, 0.64, 1), background-color 350ms ease';
      barWrap.append(barFill);
      const meta = el('small', `${current.toLocaleString()} / ${limit.toLocaleString()} ${unit} (${pct}%)`);
      box.append(hRow, barWrap, meta);
      quotaGrid.append(box);
    }
    quotaCard.append(quotaGrid);

    const g = el('div', '', 'grid-2');

    const broadcastJumpCard = el('section', '', 'card stack');
    const bJumpHead = el('div', '', 'card-head');
    const activeBellCount = (d.announcements || []).filter(a => a.active !== false).length;
    const sentMailCount = (d.broadcastEmails || []).filter(c => !c.testOnly).length;
    bJumpHead.append(
      el('h2', 'Customer Broadcasts & Broadcast Mail'),
      el('span', `${activeBellCount} live · ${sentMailCount} mailed`, 'status-label ok tabular-num')
    );
    broadcastJumpCard.append(
      bJumpHead,
      el('p', 'Global Customer Notification Broadcasts and direct user inbox Broadcast Mail live in the dedicated Broadcast Center.', 'card-sub'),
      el('div', `Resend Relay: ${h.resendConfigured ? 'Configured' : 'Not Set'} · Gmail Sender: ${(getGmailConnectedEmail() || d.adminGmailMailbox) ? 'Connected' : 'Optional'}`, 'sub-meta-line')
    );
    const bJumpActs = el('div', '', 'actions');
    bJumpActs.append(btn('Open Broadcast Center →', () => { location.hash = '#broadcast'; }, 'btn-primary', 'megaphone'));
    broadcastJumpCard.append(bJumpActs);

    const coCard = el('section', '', 'card stack');
    coCard.append(el('h2', 'Super Admin & Co-Admin Access'), el('p', 'Primary Root Admin: admin@jobhunta.com. Add or revoke additional administrator emails below.', 'card-sub'));
    const coF = field('Co-Admin Emails (comma-separated)', 'coAdmins', (d.coAdmins || []).join(', '), { placeholder: 'ops@jobhunta.com, support@jobhunta.com' });
    const coBtn = btn('Save Co-Admin List', async () => {
      const list = coF.lastChild.value.split(',').map(s => s.trim()).filter(Boolean);
      try {
        await api('/api/admin/broadcast', { coAdmins: list });
        toast('Updated Co-Admin permissions.');
        loadOverview(false);
      } catch (err) { toast(err.message, true); }
    }, 'btn-soft', 'shieldCheck');
    const coActs = el('div', '', 'actions'); coActs.append(coBtn);
    coCard.append(coF, coActs);
    g.append(coCard, broadcastJumpCard);

    const logCard = el('section', '', 'card stack');
    const logHead = el('div', '', 'card-head');
    logHead.append(el('h2', 'Immutable Admin Security Audit Log'), el('span', `${(d.auditLog || []).length} events`, 'pill neutral'));
    const logTools = el('div', '', 'feed-toolbar');
    const logSearchIn = el('input');
    logSearchIn.placeholder = 'Search audit logs by actor, target, or details…';
    logSearchIn.value = auditQuery;
    logSearchIn.oninput = e => { auditQuery = e.target.value; renderCurrentPage(); };
    const uniqueActions = [...new Set((d.auditLog || []).map(l => l.action).filter(Boolean))];
    const logActSel = el('select');
    logActSel.append(new Option('All Actions', ''));
    for (const act of uniqueActions) logActSel.append(new Option(act, act));
    logActSel.value = auditActionFilter;
    logActSel.onchange = e => { auditActionFilter = e.target.value; renderCurrentPage(); };
    logTools.append(logSearchIn, logActSel);

    const logFeed = el('div', '', 'feed-list');
    const aq = auditQuery.trim().toLowerCase();
    const filteredLogs = (d.auditLog || []).filter(entry => {
      if (auditActionFilter && entry.action !== auditActionFilter) return false;
      if (aq && !`${entry.action} ${entry.actorEmail} ${entry.targetEmail || ''} ${entry.details || ''}`.toLowerCase().includes(aq)) return false;
      return true;
    });
    if (filteredLogs.length) {
      for (const entry of filteredLogs) {
        const r = el('div', '', 'feed-row');
        r.append(
          el('span', `[${entry.action}] ${entry.actorEmail}${entry.targetEmail ? ' → ' + entry.targetEmail : ''}: ${entry.details}`),
          el('small', new Date(entry.time).toLocaleString())
        );
        logFeed.append(r);
      }
    } else {
      logFeed.append(el('p', 'No security audit events match your filter.', 'card-sub'));
    }
    logCard.append(logHead, logTools, logFeed);

    const apiLogsCard = el('section', '', 'card stack');
    const apiHead = el('div', '', 'card-head');
    apiHead.append(el('h2', 'System API Usage & Performance Telemetry'), btn('Export API Logs CSV', () => exportApiLogsCsv(d.apiUsageLogs || []), 'btn-secondary', 'fileText'));
    const apiFeed = el('div', '', 'feed-list');
    const apiLogs = d.apiUsageLogs || [];
    if (apiLogs.length) {
      for (const l of apiLogs.slice(0, 30)) {
        const r = el('div', '', 'feed-row');
        r.append(
          el('span', `[${l.service.toUpperCase()}] ${l.method} ${l.endpoint} — Status ${l.status} (${l.latencyMs}ms, ${l.tokens} tokens)`),
          el('small', new Date(l.time).toLocaleTimeString())
        );
        apiFeed.append(r);
      }
    } else {
      apiFeed.append(el('p', 'No system API calls logged yet. Execute searches, audits, or webhooks to populate telemetry.', 'card-sub'));
    }
    apiLogsCard.append(apiHead, apiFeed);

    const notificationJump = btn('Open notification settings', () => { location.hash = '#notifications'; }, 'btn-secondary');

    const quotaBanner = buildQuotaAlertBanner(apiU);
    const sysNodes = [head];
    if (quotaBanner) sysNodes.push(quotaBanner);
    sysNodes.push(kpis, notificationJump, envCard, quotaCard, apiLogsCard, g, logCard);
    main.replaceChildren(...sysNodes);
    return;
  }

  if (activePage === 'status') {
    const head = el('div', '', 'page-head');
    const hLeft = el('div');
    hLeft.append(
      el('h1', 'System Status & Ops Guardrails'),
      el('p', 'Python research worker diagnostics, Gemini API health, live logs, AI spending caps, auto-healing, and Telegram / Slack alerting.')
    );
    const hActs = el('div', '', 'actions');
    const loadStatus = async (runProbes = false) => {
      if (statusLoading) return;
      statusLoading = true;
      statusError = '';
      try {
        if (runProbes) toast('Running live health probes across Python worker, Gemini & database…');
        const st = await api(`/api/admin/status?window=${encodeURIComponent(statusWindow)}&probes=${runProbes}`);
        liveStatusData = st;
        if (st?.overallStatus) {
          const badge = $('#nav-status-badge');
          if (badge) {
            badge.textContent = st.overallStatus === 'disruption' ? 'Down' : st.overallStatus === 'degraded' ? 'Warn' : 'Live';
            badge.classList.remove('ok', 'warn', 'danger');
            badge.classList.add(st.overallStatus === 'disruption' ? 'danger' : st.overallStatus === 'degraded' ? 'warn' : 'ok');
          }
        }
        if (runProbes) toast('Health probes completed.');
      } catch (err) {
        statusError = err.message || 'Unable to load live system status.';
        toast(statusError, true);
      } finally {
        statusLoading = false;
        renderCurrentPage();
      }
    };
    if (!liveStatusData && !statusLoading && !statusError) {
      loadStatus(false);
    }
    hActs.append(
      btn(statusLoading ? 'Probing…' : 'Run Health Probes', () => loadStatus(true), 'btn-primary', 'zap'),
      btn('Refresh Status', () => loadStatus(false), 'btn-secondary', 'refresh')
    );
    head.append(hLeft, hActs);

    const st = liveStatusData || {
      overallStatus: overviewData?.pythonWorkerHealth?.status === 'outage' ? 'disruption' : 'operational',
      components: [],
      pythonWorker: {
        configured: Boolean(overviewData?.pythonWorkerHealth?.configured),
        tokenConfigured: false,
        urlOrigin: overviewData?.pythonWorkerHealth?.urlOrigin || '',
        httpsOk: Boolean(overviewData?.pythonWorkerHealth?.httpsOk),
        status: overviewData?.pythonWorkerHealth?.status || 'offline',
        latencyMs: overviewData?.pythonWorkerHealth?.latencyMs ?? null,
        detail: overviewData?.pythonWorkerHealth?.detail || 'Loading Python worker telemetry…',
        checkedAt: overviewData?.pythonWorkerHealth?.checkedAt || null,
        stats: { totalCalls: 0, researchCalls: 0, okCalls: 0, failedCalls: 0, calls24h: 0, avgLatencyMs: null, errorRatePct: 0 },
        recentLogs: [],
        recentErrors: []
      },
      geminiApiHealth: overviewData?.geminiApiHealth || {},
      aiSpending: overviewData?.aiSpending || { state: 'healthy', maxPct: 0, daily: {}, weekly: {}, monthly: {} },
      workers: { workerStatus: {}, activeRuns: [], stuckTasksCount: 0 },
      rateLimits: { config: {}, blockedTotal: 0, blockedByBucket: {}, activeThrottlesCount: 0 },
      autoRestart: { config: {}, meta: {}, memoryRssMb: 0, heapUsedMb: 0, uptimeSeconds: 0 },
      telegram: overviewData?.opsConfig?.telegram || { enabled: false, ready: false },
      timeframe: { series: [], totals: {}, apiLogs: [], errorLogs: [] },
      incidents: []
    };

    const overallPill = el('div', '', `status-banner-card ${st.overallStatus === 'disruption' ? 'danger' : st.overallStatus === 'degraded' ? 'warn' : 'ok'}`);
    const ovLeft = el('div');
    ovLeft.append(
      el('strong', st.overallStatus === 'disruption' ? '⚠️ System Disruption Detected' : st.overallStatus === 'degraded' ? '⚡ System Performance Degraded' : '🟢 All Systems Operational'),
      el('small', `${statusLoading ? 'Refreshing live telemetry… · ' : ''}Last checked at ${new Date(st.checkedAt || Date.now()).toLocaleTimeString()} · Uptime ${Math.floor((st.autoRestart?.uptimeSeconds || 0) / 60)}m · RSS ${st.autoRestart?.memoryRssMb || 0} MB`)
    );
    const selfHealBtn = btn('Run Self-Healing Probe', async () => {
      try {
        const res = await api('/api/admin/self-heal', { reason: 'manual_status_probe', forceResetCircuit: true, window: statusWindow });
        liveStatusData = res.status;
        statusError = '';
        renderCurrentPage();
        toast(`Self-healing probe complete. Recovered ${res.heal?.recoveredTasks || 0} stuck task(s).`);
      } catch (err) { toast(err.message, true); }
    }, 'btn-soft btn-sm', 'refresh');
    overallPill.append(ovLeft, selfHealBtn);

    const statusNodes = [head, overallPill];
    if (statusError) {
      const errBanner = el('div', '', 'status-banner-card danger');
      const errCopy = el('div');
      errCopy.append(el('strong', 'Status endpoint error'), el('small', statusError));
      errBanner.append(errCopy, btn('Retry', () => loadStatus(false), 'btn-secondary btn-sm', 'refresh'));
      statusNodes.push(errBanner);
    }

    // Dedicated Python Research Service & Diagnostics Card (moved from sidebar footer)
    const py = st.pythonWorker || {};
    const pyStats = py.stats || {};
    const gm = st.geminiApiHealth || overviewData?.geminiApiHealth || {};
    const pyCard = el('section', '', 'card stack python-service-card');
    const pyHead = el('div', '', 'card-head');
    const pyTitleWrap = el('div');
    pyTitleWrap.append(
      el('h2', 'Python Research Service & Gemini Engine'),
      el('p', 'Live status, latency, request totals, error rates, and configuration checks for the Python research worker (/healthz & /v1/research) and Gemini AI.', 'card-sub')
    );
    const runPyPing = async (silent = false) => {
      if (pyAutoPingInFlight) return;
      pyAutoPingInFlight = true;
      probePyBtn.disabled = true;
      try {
        const res = await api('/api/admin/self-heal', { action: 'probe_python', window: statusWindow });
        liveStatusData = res.status;
        statusError = '';
        recordPyPingSample(res.probe || res.status?.pythonWorker);
        if (!silent) toast(`Python probe: ${res.probe?.detail || res.probe?.status || 'done'}`);
      } catch (err) {
        recordPyPingSample({ status: 'outage', latencyMs: null, detail: err.message });
        if (!silent) toast(err.message, true);
      } finally {
        pyAutoPingInFlight = false;
        probePyBtn.disabled = false;
        if (activePage === 'status') renderCurrentPage();
      }
    };
    const pyActs = el('div', '', 'actions');
    const probePyBtn = btn('Probe Python Worker', () => runPyPing(false), 'btn-primary btn-sm', 'zap');
    const viewPyLogsBtn = btn('Filter Python Logs', () => {
      statusLogFilter = 'python_worker';
      renderCurrentPage();
      document.getElementById('status-live-logs-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 'btn-secondary btn-sm', 'fileText');
    pyActs.append(probePyBtn, viewPyLogsBtn);
    pyHead.append(pyTitleWrap, pyActs);

    const pyKpis = el('div', '', 'kpi-grid-4');
    const pyStatusCls = py.status === 'operational' ? '' : (py.status === 'outage' ? 'red' : 'amber');
    pyKpis.append(
      makeKpiCard('Python Worker', String(py.status || 'offline').toUpperCase(), py.latencyMs !== null && py.latencyMs !== undefined ? `${py.latencyMs}ms probe` : (py.configured ? 'No latency sample' : 'Not configured'), 'zap', pyStatusCls),
      makeKpiCard('Research Calls', String(pyStats.totalCalls || 0), `${pyStats.calls24h || 0} in last 24h · ${pyStats.researchCalls || 0} /v1/research`, 'search', 'blue'),
      makeKpiCard('Worker Error Rate', `${pyStats.errorRatePct || 0}%`, `${pyStats.failedCalls || 0} failed · ${pyStats.avgLatencyMs !== null && pyStats.avgLatencyMs !== undefined ? `${pyStats.avgLatencyMs}ms avg` : 'no avg'}`, 'alertTriangle', (pyStats.errorRatePct || 0) > 10 ? 'amber' : ''),
      makeKpiCard('Gemini API', String(gm.status || (st.aiSpending?.paused ? 'paused' : 'ready')).toUpperCase(), gm.latencyMs !== null && gm.latencyMs !== undefined ? `${gm.latencyMs}ms · ${gm.detail || ''}` : (gm.detail || 'Ready'), 'sparkles', 'purple')
    );

    const pyMeta = el('div', '', 'python-meta-strip');
    const addMeta = (label, val) => {
      const sp = el('span');
      sp.append(document.createTextNode(`${label}: `), el('strong', val));
      pyMeta.append(sp);
    };
    addMeta('Service Origin', py.urlOrigin || 'Not set (PYTHON_WORKER_URL)');
    addMeta('Auth Token', py.tokenConfigured ? 'Configured' : 'Missing (PYTHON_WORKER_TOKEN)');
    addMeta('Transport', py.configured ? (py.httpsOk ? 'HTTPS / Local Verified' : 'HTTPS Required') : 'N/A');
    addMeta('Health Detail', py.detail || '—');
    addMeta('Last Checked', py.checkedAt ? new Date(py.checkedAt).toLocaleTimeString() : 'Never');

    // Automatic Ping Health Monitoring Widget
    const pyMonitor = el('div', '', 'py-monitor-bar');
    const monLeft = el('div', '', 'actions');
    monLeft.append(el('strong', 'Auto-Ping Monitor:'));
    const pingSel = el('select');
    pingSel.setAttribute('aria-label', 'Python worker auto-ping interval');
    for (const [secVal, secLbl] of [[0, 'Off'], [15, 'Every 15s'], [30, 'Every 30s'], [60, 'Every 60s']]) {
      const opt = el('option', secLbl);
      opt.value = String(secVal);
      if (Number(pyAutoPingSec) === secVal) opt.selected = true;
      pingSel.append(opt);
    }
    pingSel.onchange = () => {
      const nextSec = Number(pingSel.value) || 0;
      configurePyAutoPing(nextSec, runPyPing);
      toast(nextSec > 0 ? `Python worker auto-ping enabled (every ${nextSec}s).` : 'Python worker auto-ping paused.');
      if (nextSec > 0) runPyPing(true);
      else renderCurrentPage();
    };
    monLeft.append(pingSel);

    const pingOkCount = pyPingHistory.filter(p => p.status === 'operational').length;
    const pingUptime = pyPingHistory.length ? `${Math.round((pingOkCount / pyPingHistory.length) * 100)}%` : '—';
    const monRight = el('div', '', 'actions');
    monRight.append(el('small', `Session Pings: ${pyPingHistory.length} · Uptime: ${pingUptime}`));
    const dotsWrap = el('div', '', 'py-ping-dots');
    const padded = [...Array(Math.max(0, 12 - pyPingHistory.length)).fill(null), ...pyPingHistory];
    for (const sample of padded) {
      const dot = el('span', '', `py-ping-dot${sample ? (sample.status === 'operational' ? ' is-ok' : (sample.status === 'outage' ? ' is-err' : ' is-warn')) : ''}`);
      dot.title = sample
        ? `${new Date(sample.at).toLocaleTimeString()} · ${sample.status.toUpperCase()}${sample.latencyMs !== null ? ` · ${sample.latencyMs}ms` : ''} · ${sample.detail}`
        : 'No ping recorded yet';
      dotsWrap.append(dot);
    }
    monRight.append(dotsWrap);
    pyMonitor.append(monLeft, monRight);

    // Guided Setup & Troubleshooting Instructions (auto-expanded on 404/degraded/outage)
    const pyNeedsAttention = py.status !== 'operational';
    const pyGuide = el('details', '', 'py-guide-details');
    if (pyNeedsAttention) pyGuide.open = true;
    pyGuide.append(el('summary', 'Guided Setup & Troubleshooting Instructions (FastAPI / Render)'));
    const pyGuideBody = el('div', '', 'py-guide-body');
    if (py.diagnostics && py.diagnostics.healthzStatus === 404) {
      const d = py.diagnostics;
      const pRow = el('div', '', 'py-diag-probes');
      const pTag = (lbl, code) => el('span', `${lbl}: ${code === 0 ? 'UNREACHABLE' : `HTTP ${code}`}`, code === 200 ? 'status-label ok' : (code === 404 || code === 0 ? 'status-label err' : 'status-label warn'));
      pRow.append(pTag('GET /healthz', d.healthzStatus), pTag('GET /', d.rootStatus), pTag('GET /docs', d.docsStatus));
      pyGuideBody.append(pRow, el('strong', d.likelyCause || ''));
      if (d.rootPreview) pyGuideBody.append(el('small', `GET / preview: ${d.rootPreview}`));
    } else if (!py.configured) {
      pyGuideBody.append(el('div', 'PYTHON_WORKER_URL is not set. Deploy the python-worker/ folder as a separate FastAPI service on Render, Railway, or Fly.io to enable deep crawling & email enrichment.'));
    }
    const pyChecklistLines = (py.diagnostics?.checklist && py.diagnostics.checklist.length)
      ? py.diagnostics.checklist
      : [
          'Render Root Directory: python-worker',
          'Start Command: uvicorn main:app --host 0.0.0.0 --port $PORT',
          'Health Check Path: /healthz',
          'Env var match: PYTHON_WORKER_TOKEN (Node) === WORKER_TOKEN (Python)',
          'PYTHON_WORKER_URL: base HTTPS origin only (no /v1/research suffix)'
        ];
    const pyChecklistText = pyChecklistLines.join('\n');
    const pyEnvSnippet = 'PYTHON_WORKER_URL=https://your-python-worker.onrender.com\nPYTHON_WORKER_TOKEN=<matching_WORKER_TOKEN>';
    const guideActs = el('div', '', 'actions');
    guideActs.append(
      btn('Copy Render Checklist', async () => {
        try { await navigator.clipboard.writeText(pyChecklistText); toast('Copied Render / FastAPI checklist.'); }
        catch { toast('Copy failed — select text manually.', true); }
      }, 'btn-soft btn-sm', 'copy'),
      btn('Copy Env Template', async () => {
        try { await navigator.clipboard.writeText(pyEnvSnippet); toast('Copied Python worker env template.'); }
        catch { toast('Copy failed — select text manually.', true); }
      }, 'btn-secondary btn-sm', 'copy')
    );
    pyGuideBody.append(el('pre', pyChecklistText, 'py-diag-checklist'), guideActs);
    pyGuide.append(pyGuideBody);

    pyCard.append(pyHead, pyKpis, pyMeta, pyMonitor, pyGuide);
    if (Array.isArray(py.recentErrors) && py.recentErrors.length) {
      const pyErrBox = el('div', '', 'python-errors-box');
      pyErrBox.append(el('h3', `Recent Python Worker Errors (${py.recentErrors.length})`));
      for (const ev of py.recentErrors.slice(0, 5)) {
        const er = el('div', '', 'feed-row is-error');
        const mainCol = el('div', '', 'log-line-main');
        const titleLine = el('span', '', 'log-line-title');
        titleLine.append(el('span', String(ev.severity || 'error'), 'status-log-tag error'), document.createTextNode(ev.message || 'Worker error'));
        mainCol.append(titleLine, el('span', `${ev.route || '/v1/research'}${ev.status ? ` · HTTP ${ev.status}` : ''} · ×${ev.count || 1}`, 'log-line-meta'));
        er.append(mainCol, el('small', new Date(ev.lastSeenAt || ev.time || Date.now()).toLocaleTimeString()));
        pyErrBox.append(er);
      }
      pyCard.append(pyErrBox);
    }

    // Dedicated Hugging Face AI (Embeddings & Multi-Model Router) Service & Usage Card
    const hf = st.huggingface || {
      configured: Boolean(overviewData?.huggingfaceHealth?.configured),
      tokenConfigured: Boolean(overviewData?.huggingfaceHealth?.tokenConfigured),
      model: overviewData?.huggingfaceHealth?.model || '',
      embeddingModel: overviewData?.huggingfaceHealth?.embeddingModel || '',
      chatModel: overviewData?.huggingfaceHealth?.chatModel || '',
      fastModel: overviewData?.huggingfaceHealth?.fastModel || '',
      fallbackToGemini: overviewData?.huggingfaceHealth?.fallbackToGemini !== false,
      models: Array.isArray(overviewData?.huggingfaceHealth?.models) ? overviewData.huggingfaceHealth.models : [],
      status: overviewData?.huggingfaceHealth?.status || 'offline',
      latencyMs: overviewData?.huggingfaceHealth?.latencyMs ?? null,
      detail: overviewData?.huggingfaceHealth?.detail || 'Loading Hugging Face telemetry…',
      checkedAt: overviewData?.huggingfaceHealth?.checkedAt || null,
      stats: { totalCalls: 0, embeddingCalls: 0, chatCalls: 0, okCalls: 0, failedCalls: 0, calls24h: 0, totalTokens: 0, avgLatencyMs: null, errorRatePct: 0 },
      recentLogs: [],
      recentErrors: []
    };
    const hfStats = hf.stats || {};
    const hfCard = el('section', '', 'card stack hf-service-card');
    const hfHead = el('div', '', 'card-head');
    const hfTitleWrap = el('div');
    hfTitleWrap.append(
      el('h2', 'Hugging Face AI (Semantic Embeddings) & Multi-Model Router'),
      el('p', 'Live usage, token totals, latency, error rate, and probe diagnostics across /v1/embeddings and /v1/chat/completions with automatic Gemini fallback.', 'card-sub')
    );
    const hfActs = el('div', '', 'actions');
    const probeHfBtn = btn('Probe Hugging Face', async () => {
      probeHfBtn.disabled = true;
      try {
        const res = await api('/api/admin/self-heal', { action: 'probe_huggingface', window: statusWindow });
        liveStatusData = res.status;
        statusError = '';
        toast(`Hugging Face probe: ${res.probe?.detail || res.probe?.status || 'done'}`);
      } catch (err) {
        toast(err.message, true);
      } finally {
        probeHfBtn.disabled = false;
        renderCurrentPage();
      }
    }, 'btn-primary btn-sm', 'zap');
    const viewHfLogsBtn = btn('Filter HF Logs', () => {
      statusLogFilter = 'huggingface';
      renderCurrentPage();
      document.getElementById('status-live-logs-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 'btn-secondary btn-sm', 'fileText');
    hfActs.append(probeHfBtn, viewHfLogsBtn);
    hfHead.append(hfTitleWrap, hfActs);

    const hfKpis = el('div', '', 'kpi-grid-4');
    const hfStatusCls = hf.status === 'operational' ? '' : (hf.status === 'outage' ? 'red' : 'amber');
    hfKpis.append(
      makeKpiCard('Hugging Face', String(hf.status || 'offline').toUpperCase(), hf.latencyMs !== null && hf.latencyMs !== undefined ? `${hf.latencyMs}ms avg probe` : (hf.configured ? 'Configured' : 'Not configured'), 'sparkles', hfStatusCls),
      makeKpiCard('Total HF Calls', String(hfStats.totalCalls || 0), `${hfStats.embeddingCalls || 0} embed · ${hfStats.chatCalls || 0} chat · ${hfStats.calls24h || 0} (24h)`, 'search', 'blue'),
      makeKpiCard('HF Tokens Used', (hfStats.totalTokens || 0).toLocaleString(), hfStats.avgLatencyMs !== null && hfStats.avgLatencyMs !== undefined ? `${hfStats.avgLatencyMs}ms avg latency` : 'No latency sample yet', 'database', 'purple'),
      makeKpiCard('HF Error Rate', `${hfStats.errorRatePct || 0}%`, `${hfStats.failedCalls || 0} failed request(s)`, 'alertTriangle', (hfStats.errorRatePct || 0) > 10 ? 'amber' : '')
    );

    const hfMeta = el('div', '', 'python-meta-strip');
    const addHfMeta = (label, val) => {
      const sp = el('span');
      sp.append(document.createTextNode(`${label}: `), el('strong', val));
      hfMeta.append(sp);
    };
    addHfMeta('Token', hf.tokenConfigured ? 'Configured' : 'Missing (HF_TOKEN)');
    addHfMeta('Fallback to Gemini', hf.fallbackToGemini === false ? 'Off' : 'On');
    addHfMeta('Router Base', 'https://router.huggingface.co/v1');
    addHfMeta('Health Detail', hf.detail || '—');
    addHfMeta('Last Checked', hf.checkedAt ? new Date(hf.checkedAt).toLocaleTimeString() : 'Never');

    const hfModelsWrap = el('div', '', 'hf-models-grid');
    const hfModelsList = Array.isArray(hf.models) && hf.models.length
      ? hf.models
      : [
          { role: 'embeddings', label: 'Smart Match Embeddings', envVar: 'HF_EMBEDDING_MODEL', endpoint: '/v1/embeddings', model: hf.embeddingModel || hf.model || '', status: (hf.tokenConfigured && (hf.embeddingModel || hf.model)) ? 'configured' : 'fallback' },
          { role: 'chat', label: 'Agent Studio & Research Drafting', envVar: 'HF_CHAT_MODEL', endpoint: '/v1/chat/completions', model: hf.chatModel || '', status: (hf.tokenConfigured && hf.chatModel) ? 'configured' : 'fallback' },
          { role: 'fast', label: 'Inbox Copilot & Intent Triage', envVar: 'HF_FAST_MODEL', endpoint: '/v1/chat/completions', model: hf.fastModel || '', status: (hf.tokenConfigured && hf.fastModel) ? 'configured' : 'fallback' }
        ];
    for (const m of hfModelsList) {
      const item = el('div', '', 'readiness-item hf-model-item');
      const info = el('div', '', 'hf-model-info');
      info.append(
        el('strong', m.label || m.role),
        el('div', `${m.model || 'Fallback to Gemini'} · ${m.envVar || ''}`, 'sub-meta-line'),
        el('div', m.detail || m.endpoint || '', 'sub-meta-line')
      );
      const right = el('div', '', 'actions');
      if (m.latencyMs !== null && m.latencyMs !== undefined) {
        right.append(el('small', `${m.latencyMs}ms`, 'tabular-num'));
      }
      const mStatus = String(m.status || (m.configured ? 'configured' : 'fallback')).toLowerCase();
      const mCls = mStatus === 'operational'
        ? 'status-label ok'
        : (mStatus === 'outage' ? 'status-label err' : (mStatus === 'degraded' ? 'status-label warn' : 'status-label muted'));
      right.append(el('span', mStatus.toUpperCase(), mCls));
      item.append(info, right);
      hfModelsWrap.append(item);
    }

    hfCard.append(hfHead, hfKpis, hfMeta, hfModelsWrap);
    if (Array.isArray(hf.recentErrors) && hf.recentErrors.length) {
      const hfErrBox = el('div', '', 'python-errors-box');
      hfErrBox.append(el('h3', `Recent Hugging Face Errors (${hf.recentErrors.length})`));
      for (const ev of hf.recentErrors.slice(0, 5)) {
        const er = el('div', '', 'feed-row is-error');
        const mainCol = el('div', '', 'log-line-main');
        const titleLine = el('span', '', 'log-line-title');
        const evSevNorm = ev.severity === 'warn' ? 'warning' : (ev.severity || 'error');
        titleLine.append(el('span', evSevNorm, `status-log-tag ${evSevNorm}`), document.createTextNode(ev.message || 'Hugging Face error'));
        mainCol.append(titleLine, el('span', `${ev.route || '/v1/embeddings'}${ev.status ? ` · HTTP ${ev.status}` : ''} · ×${ev.count || 1}`, 'log-line-meta'));
        er.append(mainCol, el('small', new Date(ev.lastSeenAt || ev.time || Date.now()).toLocaleTimeString()));
        hfErrBox.append(er);
      }
      hfCard.append(hfErrBox);
    }

    const compCard = el('section', '', 'card stack');
    compCard.append(el('h2', 'Subsystem Health & Latency Probes'), el('p', 'Real-time monitoring across core APIs, database, Python worker, AI tokens, worker leases, and Telegram relay.', 'card-sub'));
    const compGrid = el('div', '', 'readiness-grid');
    for (const c of (st.components || [])) {
      const item = el('div', '', 'readiness-item');
      const info = el('div');
      info.append(
        el('strong', c.name),
        el('div', c.detail || '', 'sub-meta-line')
      );
      const right = el('div', '', 'actions');
      if (c.latencyMs !== null && c.latencyMs !== undefined) {
        right.append(el('small', `${c.latencyMs}ms`, 'tabular-num'));
      }
      const stCls = c.status === 'operational' ? 'status-label ok' : c.status === 'paused' ? 'status-label warn' : c.status === 'degraded' ? 'status-label warn' : 'status-label err';
      right.append(el('span', c.status.toUpperCase(), stCls));
      item.append(info, right);
      compGrid.append(item);
    }
    compCard.append(compGrid);

    const tfCard = el('section', '', 'card stack');
    const tfHead = el('div', '', 'card-head');
    const tfTitle = el('div');
    tfTitle.append(el('h2', 'Multi-Window Log Rollups & Performance Analytics'), el('p', 'Historical aggregation across 7 days, weekly, monthly, and yearly windows.', 'card-sub'));
    const tfPills = el('div', '', 'actions');
    for (const [wKey, wLbl] of [['7d', '7 Days'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['yearly', 'Yearly']]) {
      const b = btn(wLbl, () => {
        statusWindow = wKey;
        loadStatus(false);
      }, statusWindow === wKey ? 'btn-primary btn-sm' : 'btn-secondary btn-sm');
      tfPills.append(b);
    }
    tfHead.append(tfTitle, tfPills);

    const tf = st.timeframe || {};
    const tTot = tf.totals || {};
    const tfKpis = el('div', '', 'kpi-grid-4');
    tfKpis.append(
      makeKpiCard('Searches', (tTot.searches || 0).toLocaleString(), `${tf.label || '7d'} total`, 'search'),
      makeKpiCard('Leads Scraped', (tTot.results || 0).toLocaleString(), `${tTot.emails || 0} verified emails`, 'database', 'blue'),
      makeKpiCard('AI Est. Spend', `$${(tTot.aiSpendUsd || 0).toFixed(4)}`, `${(tTot.aiTokens || 0).toLocaleString()} tokens`, 'sparkles', 'purple'),
      makeKpiCard('API Error Rate', `${tTot.errorRatePct || 0}%`, `${tTot.apiErrors || 0} errors / ${tTot.apiCalls || 0} calls`, 'alertTriangle', tTot.errorRatePct > 5 ? 'amber' : '')
    );
    const trendSvg = buildTrendSvg(tf.series || [], 'searches');
    tfCard.append(tfHead, tfKpis, trendSvg);

    const formsGrid = el('div', '', 'grid-2');

    const aiCapCard = el('section', '', 'card stack');
    aiCapCard.append(el('h2', 'AI API Spending Caps & Rate Limiting'), el('p', 'Configure strict USD & token thresholds to auto-pause Gemini AI and protect your API budget.', 'card-sub'));
    const aiForm = el('form', '', 'stack');
    const capCfg = overviewData?.opsConfig?.aiSpendingCap || {};
    const rLimits = overviewData?.opsConfig?.rateLimits || {};

    const aiEnabledRow = el('label', '', 'broadcast-check-row');
    const aiEnCheck = document.createElement('input'); aiEnCheck.type = 'checkbox'; aiEnCheck.checked = capCfg.enabled !== false;
    aiEnabledRow.append(aiEnCheck, document.createTextNode('Enable AI Spending Cap & Budget Protection'));

    const aiCapsGrid = el('div', '', 'grid-3');
    const dailyCapF = field('Daily USD Cap ($)', 'dailyUsdCap', capCfg.dailyUsdCap || 10, { type: 'number', step: '0.1' });
    const weeklyCapF = field('Weekly USD Cap ($)', 'weeklyUsdCap', capCfg.weeklyUsdCap || 50, { type: 'number', step: '1' });
    const monthlyCapF = field('Monthly USD Cap ($)', 'monthlyUsdCap', capCfg.monthlyUsdCap || 150, { type: 'number', step: '1' });
    aiCapsGrid.append(dailyCapF, weeklyCapF, monthlyCapF);

    const tokenCapsGrid = el('div', '', 'grid-2');
    const dailyTokF = field('Daily Token Cap', 'dailyTokenCap', capCfg.dailyTokenCap || 1000000, { type: 'number', step: '10000' });
    const monthlyTokF = field('Monthly Token Cap', 'monthlyTokenCap', capCfg.monthlyTokenCap || 20000000, { type: 'number', step: '100000' });
    tokenCapsGrid.append(dailyTokF, monthlyTokF);

    const warnGrid = el('div', '', 'grid-2');
    const warnPctF = field('Warning Threshold (%)', 'warnThresholdPct', capCfg.warnThresholdPct || 80, { type: 'number', min: 10, max: 99 });
    const pauseOvRow = el('label', '', 'broadcast-check-row');
    const pauseOvCheck = document.createElement('input'); pauseOvCheck.type = 'checkbox'; pauseOvCheck.checked = Boolean(capCfg.pausedOverride);
    pauseOvRow.append(pauseOvCheck, document.createTextNode('Manual Emergency Pause AI'));
    warnGrid.append(warnPctF, pauseOvRow);

    const rlGrid = el('div', '', 'grid-3');
    const authRlF = field('Auth /min', 'authPerMin', rLimits.authPerMin || 20, { type: 'number', min: 3 });
    const searchRlF = field('Search /min', 'searchPerMin', rLimits.searchPerMin || 25, { type: 'number', min: 3 });
    const aiRlF = field('AI /min', 'aiPerMin', rLimits.aiPerMin || 20, { type: 'number', min: 2 });
    rlGrid.append(authRlF, searchRlF, aiRlF);

    const saveAiBtn = btn('Save Spending Caps & Rate Limits', async () => {
      saveAiBtn.disabled = true;
      try {
        await api('/api/admin/ops-config', {
          aiSpendingCap: {
            enabled: aiEnCheck.checked,
            dailyUsdCap: Number(dailyCapF.lastChild.value) || 10,
            weeklyUsdCap: Number(weeklyCapF.lastChild.value) || 50,
            monthlyUsdCap: Number(monthlyCapF.lastChild.value) || 150,
            dailyTokenCap: Number(dailyTokF.lastChild.value) || 1000000,
            monthlyTokenCap: Number(monthlyTokF.lastChild.value) || 20000000,
            warnThresholdPct: Number(warnPctF.lastChild.value) || 80,
            pausedOverride: pauseOvCheck.checked
          },
          rateLimits: {
            enabled: true,
            authPerMin: Number(authRlF.lastChild.value) || 20,
            searchPerMin: Number(searchRlF.lastChild.value) || 25,
            aiPerMin: Number(aiRlF.lastChild.value) || 20
          }
        });
        toast('Saved AI spending caps and rate limits.');
        loadStatus(false);
      } catch (err) { toast(err.message, true); }
      finally { saveAiBtn.disabled = false; }
    }, 'btn-primary', 'check');

    aiForm.append(aiEnabledRow, aiCapsGrid, tokenCapsGrid, warnGrid, el('h3', 'Sliding Window Rate Limits (/min)'), rlGrid, saveAiBtn);
    aiCapCard.append(aiForm);

    const opsCard = el('section', '', 'card stack');
    opsCard.append(el('h2', 'Unusual Usage Detection & Auto-Restart'), el('p', 'Auto-throttle traffic spikes, brute-force attempts, and self-heal stuck background processes.', 'card-sub'));
    const opsForm = el('form', '', 'stack');
    const uuCfg = overviewData?.opsConfig?.unusualUsage || {};
    const arCfg = overviewData?.opsConfig?.autoRestart || {};

    const uuGrid = el('div', '', 'grid-2');
    const spikeMulF = field('Spike Multiplier', 'spikeMultiplier', uuCfg.spikeMultiplier || 3, { type: 'number', step: '0.5' });
    const maxReqF = field('Max Requests / 5min', 'maxRequestsPer5Min', uuCfg.maxRequestsPer5Min || 150, { type: 'number', min: 20 });
    uuGrid.append(spikeMulF, maxReqF);

    const arGrid = el('div', '', 'grid-3');
    const maxRssF = field('Max RSS Memory (MB)', 'maxMemoryRssMb', arCfg.maxMemoryRssMb || 1024, { type: 'number', min: 256 });
    const stuckLeaseF = field('Stuck Lease (Min)', 'stuckLeaseMinutes', arCfg.stuckLeaseMinutes || 10, { type: 'number', min: 2 });
    const maxErrF = field('Max 5xx Streak', 'maxConsecutiveServerErrors', arCfg.maxConsecutiveServerErrors || 15, { type: 'number', min: 3 });
    arGrid.append(maxRssF, stuckLeaseF, maxErrF);

    const allowlistF = field('Allowlisted IPs / Emails (comma-separated)', 'allowlist', (uuCfg.allowlist || []).join(', '), { placeholder: 'admin@jobhunta.com, 192.168.1.1' });

    const opsActs = el('div', '', 'actions');
    const saveOpsBtn = btn('Save Guardrails Config', async () => {
      saveOpsBtn.disabled = true;
      try {
        await api('/api/admin/ops-config', {
          unusualUsage: {
            enabled: true,
            spikeMultiplier: Number(spikeMulF.lastChild.value) || 3,
            maxRequestsPer5Min: Number(maxReqF.lastChild.value) || 150,
            allowlist: allowlistF.lastChild.value.split(',').map(s => s.trim()).filter(Boolean)
          },
          autoRestart: {
            enabled: true,
            maxMemoryRssMb: Number(maxRssF.lastChild.value) || 1024,
            stuckLeaseMinutes: Number(stuckLeaseF.lastChild.value) || 10,
            maxConsecutiveServerErrors: Number(maxErrF.lastChild.value) || 15
          }
        });
        toast('Saved unusual usage and auto-restart guardrails.');
        loadStatus(false);
      } catch (err) { toast(err.message, true); }
      finally { saveOpsBtn.disabled = false; }
    }, 'btn-primary', 'check');

    const restartBtn = btn('Trigger Graceful Server Restart', () => {
      openConfirmDialog({
        title: 'Graceful Server Restart',
        message: 'Restart the backend worker and server gracefully now? Active requests complete first.',
        confirmLabel: 'Restart Server',
        danger: true,
        onConfirm: async () => {
          await api('/api/admin/self-heal', { action: 'restart', reason: 'manual_admin_console' });
          toast('Triggered graceful server restart.');
          setTimeout(() => location.reload(), 2500);
        }
      });
    }, 'btn-danger', 'refresh');

    opsActs.append(saveOpsBtn, restartBtn);
    opsForm.append(uuGrid, arGrid, allowlistF, opsActs);
    opsCard.append(opsForm);

    formsGrid.append(aiCapCard, opsCard);

    const notificationJump = btn('Open notification settings', () => { location.hash = '#notifications'; }, 'btn-secondary');

    const statusLogsCard = el('section', '', 'card stack');
    statusLogsCard.id = 'status-live-logs-card';
    const pyLogsSource = Array.isArray(py.recentLogs) ? py.recentLogs : [];
    const hfLogsSource = Array.isArray(hf.recentLogs) ? hf.recentLogs : [];
    const apiLogsAll = Array.isArray(tf.apiLogs) && tf.apiLogs.length ? tf.apiLogs : [];
    const mergedApiMap = new Map();
    for (const l of [...pyLogsSource, ...hfLogsSource, ...apiLogsAll]) {
      if (l?.id && !mergedApiMap.has(l.id)) mergedApiMap.set(l.id, l);
      else if (!l?.id) mergedApiMap.set(`${l.service}:${l.time}:${l.endpoint}`, l);
    }
    const mergedApiLogs = [...mergedApiMap.values()];
    const errorLogsAll = Array.isArray(tf.errorLogs) ? tf.errorLogs : [];

    const resolveApiSeverity = l => {
      const explicit = String(l?.severity || '').toLowerCase();
      if (explicit === 'warn') return 'warning';
      if (['info', 'warning', 'error', 'critical'].includes(explicit)) return explicit;
      const stCode = Number(l?.status);
      if (stCode === 0 || stCode >= 500) return 'critical';
      if (stCode === 429 || (stCode < 400 && Number(l?.latencyMs) >= 5000)) return 'warning';
      if (stCode >= 400) return 'error';
      return 'info';
    };

    const resolveErrSeverity = e => {
      const raw = String(e?.severity || 'error').toLowerCase();
      if (raw === 'warn') return 'warning';
      if (['info', 'warning', 'error', 'critical'].includes(raw)) return raw;
      return 'error';
    };

    const matchesServiceFilter = item => {
      if (statusLogFilter === 'all') return true;
      if (statusLogFilter === 'python_worker') return item.isError ? (item.source === 'worker' || /python/i.test(`${item.title} ${item.meta}`)) : item.service === 'python_worker';
      if (statusLogFilter === 'huggingface') return item.isError ? (item.source === 'huggingface' || /hugging\s*face|\bhf:/i.test(`${item.title} ${item.meta}`)) : item.service === 'huggingface';
      if (statusLogFilter === 'gemini') return item.isError ? false : (item.service === 'gemini' || item.service === 'ai');
      if (statusLogFilter === 'errors') return item.isError || Number(item.httpStatus) >= 400 || Number(item.httpStatus) === 0;
      return true;
    };

    const allNormalizedApiEntries = mergedApiLogs.map(l => {
      const sev = resolveApiSeverity(l);
      const stCode = Number(l.status);
      const isErr = stCode >= 400 || stCode === 0;
      const isPy = l.service === 'python_worker';
      const isHf = l.service === 'huggingface';
      const isGm = l.service === 'gemini' || l.service === 'ai';
      return {
        rawApi: l,
        isError: false,
        service: String(l.service || 'system').toLowerCase(),
        source: String(l.source || 'internal'),
        httpStatus: stCode,
        severity: sev,
        time: l.time,
        rowClass: sev === 'critical' ? 'is-critical' : isErr ? 'is-error' : sev === 'warning' ? 'is-warning' : isPy ? 'is-python' : isHf ? 'is-huggingface' : isGm ? 'is-gemini' : '',
        tagClass: isErr ? (sev === 'critical' ? 'critical' : 'error') : isPy ? 'python' : isHf ? 'huggingface' : isGm ? 'gemini' : 'ok',
        tag: String(l.service || 'api').replace(/_/g, ' '),
        title: `${l.method || 'GET'} ${l.endpoint || '/'} — ${stCode === 0 ? 'Unreachable/Timeout' : `HTTP ${stCode}`}`,
        meta: `${l.latencyMs || 0}ms${l.tokens ? ` · ${l.tokens} tokens` : ''}${l.source ? ` · ${l.source}` : ''}${l.message ? ` · ${l.message}` : ''}`
      };
    });

    const allNormalizedErrEntries = errorLogsAll.map(e => {
      const sev = resolveErrSeverity(e);
      return {
        rawApi: null,
        isError: true,
        service: String(e.source || 'error').toLowerCase(),
        source: String(e.source || 'error').toLowerCase(),
        httpStatus: Number(e.status) || 0,
        severity: sev,
        time: e.lastSeenAt || e.time,
        rowClass: sev === 'critical' ? 'is-critical' : sev === 'warning' ? 'is-warning' : 'is-error',
        tagClass: e.source === 'huggingface' ? 'huggingface' : e.source === 'worker' ? 'python' : 'error',
        tag: String(e.source || 'error').replace(/_/g, ' '),
        title: e.message || 'Application error',
        meta: `${e.method ? `${e.method} ` : ''}${e.route || 'n/a'}${e.status ? ` · HTTP ${e.status}` : ''} · ×${e.count || 1}`
      };
    });

    const serviceFilteredEntries = [...allNormalizedApiEntries, ...allNormalizedErrEntries]
      .filter(matchesServiceFilter);

    const sevCounts = { info: 0, warning: 0, error: 0, critical: 0 };
    for (const item of serviceFilteredEntries) {
      if (sevCounts[item.severity] !== undefined) sevCounts[item.severity] += 1;
    }

    const filteredEntries = serviceFilteredEntries
      .filter(item => Boolean(statusSeverityFilters[item.severity]))
      .sort((a, b) => Date.parse(b.time || 0) - Date.parse(a.time || 0));

    const filteredApiForExport = filteredEntries
      .filter(item => Boolean(item.rawApi))
      .map(item => ({ ...item.rawApi, severity: item.severity }));

    const slHead = el('div', '', 'card-head');
    slHead.append(
      el('h2', 'Live System Logs & Telemetry Feed'),
      btn('Slack telemetry routing', () => { location.hash = '#notifications'; }, 'btn-secondary'),
      btn('Export Filtered Logs CSV', () => exportApiLogsCsv(filteredApiForExport), 'btn-secondary', 'fileText')
    );

    const filterBar = el('div', '', 'log-filter-bar');
    const filterPills = el('div', '', 'actions');
    const pyLogCount = allNormalizedApiEntries.filter(l => l.service === 'python_worker').length;
    const hfLogCount = allNormalizedApiEntries.filter(l => l.service === 'huggingface').length;
    const gmLogCount = allNormalizedApiEntries.filter(l => l.service === 'gemini' || l.service === 'ai').length;
    const errLogCount = allNormalizedErrEntries.length + allNormalizedApiEntries.filter(l => Number(l.httpStatus) >= 400 || Number(l.httpStatus) === 0).length;
    for (const [fKey, fLabel] of [
      ['all', `All Logs (${allNormalizedApiEntries.length + allNormalizedErrEntries.length})`],
      ['python_worker', `Python Worker (${pyLogCount})`],
      ['huggingface', `Hugging Face AI (${hfLogCount})`],
      ['gemini', `Gemini AI (${gmLogCount})`],
      ['errors', `Errors (${errLogCount})`]
    ]) {
      filterPills.append(btn(fLabel, () => {
        statusLogFilter = fKey;
        renderCurrentPage();
      }, statusLogFilter === fKey ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'));
    }
    filterBar.append(filterPills);

    const sevRow = el('div', '', 'severity-filter-row');
    sevRow.append(el('span', 'Severity:', 'severity-filter-label'));
    for (const [sKey, sLabel] of [
      ['info', 'INFO'],
      ['warning', 'WARNING'],
      ['error', 'ERROR'],
      ['critical', 'CRITICAL']
    ]) {
      const active = Boolean(statusSeverityFilters[sKey]);
      const tBtn = el('button', `${sLabel} (${sevCounts[sKey]})`, `sev-toggle sev-${sKey}${active ? ' active' : ''}`);
      tBtn.type = 'button';
      tBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
      tBtn.dataset.severity = sKey;
      tBtn.onclick = () => {
        statusSeverityFilters = { ...statusSeverityFilters, [sKey]: !statusSeverityFilters[sKey] };
        renderCurrentPage();
      };
      sevRow.append(tBtn);
    }
    const anySevOff = Object.values(statusSeverityFilters).some(v => !v);
    if (anySevOff) {
      sevRow.append(btn('Reset Severity', () => {
        statusSeverityFilters = { info: true, warning: true, error: true, critical: true };
        renderCurrentPage();
      }, 'btn-secondary btn-sm'));
    }

    statusLogsCard.append(
      slHead,
      el('p', 'Filter real-time Python worker calls, Hugging Face AI embeddings, Gemini AI requests, API telemetry, and errors by service and severity level.', 'card-sub'),
      filterBar,
      sevRow
    );

    const slFeed = el('div', '', 'feed-list');
    const combinedLogs = filteredEntries.slice(0, 60);

    if (combinedLogs.length) {
      for (const logItem of combinedLogs) {
        const r = el('div', '', `feed-row ${logItem.rowClass}`.trim());
        const mainCol = el('div', '', 'log-line-main');
        const titleLine = el('span', '', 'log-line-title tabular-num');
        titleLine.append(
          el('span', logItem.severity.toUpperCase(), `status-log-tag ${logItem.severity}`),
          el('span', logItem.tag, `status-log-tag ${logItem.tagClass}`),
          document.createTextNode(logItem.title)
        );
        mainCol.append(titleLine, el('span', logItem.meta, 'log-line-meta'));
        r.append(mainCol, el('small', new Date(logItem.time || Date.now()).toLocaleString()));
        slFeed.append(r);
      }
    } else {
      const allSevOff = Object.values(statusSeverityFilters).every(v => !v);
      const emptyMsg = allSevOff
        ? 'All severity filters are turned off. Toggle INFO, WARNING, ERROR, or CRITICAL above to show logs.'
        : statusLogFilter === 'python_worker'
          ? 'No Python worker logs match the active severity toggles yet. Click "Probe Python Worker" above or run a research task.'
          : statusLogFilter === 'huggingface'
            ? 'No Hugging Face AI logs match the active severity toggles yet. Click "Probe Hugging Face" above or run Smart Search & Match.'
            : 'No matching system or API logs for the active service and severity filters.';
      slFeed.append(el('p', emptyMsg, 'card-sub'));
    }
    statusLogsCard.append(slFeed);

    statusNodes.push(pyCard, hfCard, statusLogsCard, compCard, tfCard, formsGrid, notificationJump);
    main.replaceChildren(...statusNodes);
    return;
  }

  if (activePage === 'ai-models') {
    const head = el('div', '', 'page-head');
    const hLeft = el('div');
    hLeft.append(
      el('h1', 'AI Worker Model Service'),
      el('p', 'Connected Hugging Face models (embedding, chat, fast), live health check latency, fallback routing status, and Python research worker checks.')
    );

    const loadAiModelsStatus = async (runProbes = false) => {
      if (statusLoading) return;
      statusLoading = true;
      statusError = '';
      renderCurrentPage();
      try {
        if (runProbes) toast('Probing Hugging Face models, Python worker & Gemini engine…');
        const st = await api(`/api/admin/status?window=${encodeURIComponent(statusWindow)}&probes=${runProbes}`);
        liveStatusData = st;
        const navAiBadge = $('#nav-ai-models-badge');
        if (navAiBadge) {
          const hfH = st?.huggingface || {};
          const pyH = st?.pythonWorker || {};
          const hfBad = hfH.configured && hfH.status === 'outage';
          const hfWarn = hfH.configured && hfH.status === 'degraded';
          const pyBad = pyH.configured && (pyH.status === 'outage' || pyH.status === 'degraded');
          const activeHfCount = Array.isArray(hfH.models) ? hfH.models.filter(m => m.configured).length : 0;
          navAiBadge.textContent = hfBad ? 'Issue' : (hfWarn || pyBad ? 'Warn' : (activeHfCount > 0 ? `${activeHfCount} HF` : 'Gemini'));
          navAiBadge.classList.remove('ok', 'warn', 'danger');
          navAiBadge.classList.add(hfBad ? 'danger' : (hfWarn || pyBad ? 'warn' : 'ok'));
        }
        if (runProbes) toast('Model & worker health checks completed.');
      } catch (err) {
        statusError = err.message || 'Unable to load AI Worker Model Service status.';
        toast(statusError, true);
      } finally {
        statusLoading = false;
        renderCurrentPage();
      }
    };

    if (!liveStatusData && !statusLoading && !statusError) {
      loadAiModelsStatus(false);
    }

    const hActs = el('div', '', 'actions');
    const resolveWarnBtn = btn('Resolve Warning Noise', async () => {
      resolveWarnBtn.disabled = true;
      try {
        await api('/api/admin/events', { action: 'resolve_warnings' });
        toast('Marked open warning events as resolved.');
        await loadAiModelsStatus(false);
      } catch (err) {
        toast(err.message || 'Could not resolve warning events.', true);
      } finally {
        resolveWarnBtn.disabled = false;
      }
    }, 'btn-soft btn-sm', 'check');
    hActs.append(
      btn(statusLoading ? 'Probing…' : 'Probe All Models', () => loadAiModelsStatus(true), 'btn-primary', 'zap'),
      btn('Refresh', () => loadAiModelsStatus(false), 'btn-secondary', 'refresh'),
      resolveWarnBtn,
      btn('Open Notifications', () => { location.hash = '#notifications'; }, 'btn-soft', 'bell'),
      btn('Open Status & Logs', () => {
        statusLogFilter = 'huggingface';
        location.hash = '#status';
      }, 'btn-soft', 'fileText')
    );
    head.append(hLeft, hActs);

    const st = liveStatusData || {};
    const hf = st.huggingface || {
      configured: Boolean(overviewData?.huggingfaceHealth?.configured),
      tokenConfigured: Boolean(overviewData?.huggingfaceHealth?.tokenConfigured),
      fallbackToGemini: overviewData?.huggingfaceHealth?.fallbackToGemini !== false,
      status: overviewData?.huggingfaceHealth?.status || 'offline',
      latencyMs: overviewData?.huggingfaceHealth?.latencyMs ?? null,
      detail: overviewData?.huggingfaceHealth?.detail || 'Click Probe All Models for live latency checks.',
      checkedAt: overviewData?.huggingfaceHealth?.checkedAt || null,
      models: Array.isArray(overviewData?.huggingfaceHealth?.models) ? overviewData.huggingfaceHealth.models : [],
      stats: { totalCalls: 0, embeddingCalls: 0, chatCalls: 0, failedCalls: 0, totalTokens: 0, avgLatencyMs: null, errorRatePct: 0 },
      recentLogs: [],
      recentErrors: []
    };
    const py = st.pythonWorker || {
      configured: Boolean(overviewData?.pythonWorkerHealth?.configured),
      tokenConfigured: false,
      urlOrigin: overviewData?.pythonWorkerHealth?.urlOrigin || '',
      httpsOk: Boolean(overviewData?.pythonWorkerHealth?.httpsOk),
      status: overviewData?.pythonWorkerHealth?.status || 'offline',
      latencyMs: overviewData?.pythonWorkerHealth?.latencyMs ?? null,
      detail: overviewData?.pythonWorkerHealth?.detail || 'Not probed yet.',
      checkedAt: overviewData?.pythonWorkerHealth?.checkedAt || null,
      stats: { totalCalls: 0, failedCalls: 0, errorRatePct: 0, avgLatencyMs: null },
      recentLogs: [],
      recentErrors: []
    };
    const gm = st.geminiApiHealth || overviewData?.geminiApiHealth || {};
    const fallbackEnabled = hf.fallbackToGemini !== false;
    const hfStats = hf.stats || {};

    const defaultModels = [
      { role: 'embeddings', label: 'Smart Match Embeddings', envVar: 'HF_EMBEDDING_MODEL', endpoint: '/v1/embeddings', model: hf.embeddingModel || hf.model || '', configured: Boolean(hf.tokenConfigured && (hf.embeddingModel || hf.model)) },
      { role: 'chat', label: 'Agent Studio & Research Drafting', envVar: 'HF_CHAT_MODEL', endpoint: '/v1/chat/completions', model: hf.chatModel || '', configured: Boolean(hf.tokenConfigured && hf.chatModel) },
      { role: 'fast', label: 'Inbox Copilot & Intent Triage', envVar: 'HF_FAST_MODEL', endpoint: '/v1/chat/completions', model: hf.fastModel || '', configured: Boolean(hf.tokenConfigured && hf.fastModel) }
    ];
    const hfModels = Array.isArray(hf.models) && hf.models.length ? hf.models : defaultModels;
    const opCount = hfModels.filter(m => m.status === 'operational').length;
    const cfgCount = hfModels.filter(m => m.configured).length;
    const outageCount = hfModels.filter(m => m.status === 'outage').length;
    const geminiReady = gm.status === 'operational' || gm.status === 'ready' || Boolean(overviewData?.systemHealth?.geminiConfigured);

    const kpis = el('div', '', 'kpi-grid-4');
    kpis.append(
      makeKpiCard('Connected HF Models', `${opCount} / ${cfgCount || 3} live`, outageCount > 0 ? `${outageCount} role(s) failing probe` : `${cfgCount} role(s) configured`, 'sparkles', outageCount > 0 ? 'red' : (opCount > 0 ? '' : 'amber')),
      makeKpiCard('HF Avg Probe Latency', hf.latencyMs !== null && hf.latencyMs !== undefined ? `${hf.latencyMs}ms` : '—', `${hfStats.totalCalls || 0} logged call(s) · ${hfStats.errorRatePct || 0}% error rate`, 'activity', 'blue'),
      makeKpiCard('Gemini Fallback', fallbackEnabled ? (geminiReady ? 'ACTIVE' : 'NO KEY') : 'DISABLED', fallbackEnabled ? 'Handles HF failures & Search grounding' : 'HF_FALLBACK_TO_GEMINI=false', 'shieldCheck', fallbackEnabled && geminiReady ? 'purple' : 'amber'),
      makeKpiCard('Python Worker', String(py.status || 'offline').toUpperCase(), py.latencyMs !== null && py.latencyMs !== undefined ? `${py.latencyMs}ms /healthz` : (py.configured ? 'No latency sample' : 'Not configured'), 'zap', py.status === 'operational' ? '' : (py.status === 'outage' ? 'red' : 'amber'))
    );

    const pageNodes = [head, kpis];
    if (statusError) {
      const errBanner = el('div', '', 'status-banner-card danger');
      const errCopy = el('div');
      errCopy.append(el('strong', 'Status endpoint error'), el('small', statusError));
      errBanner.append(errCopy, btn('Retry', () => loadAiModelsStatus(false), 'btn-secondary btn-sm', 'refresh'));
      pageNodes.push(errBanner);
    }

    // Local Transformers.js Zero-Credit Embeddings Card
    const loc = st.localEmbeddings || overviewData?.localEmbeddingsHealth || {
      configured: true,
      enabled: true,
      status: 'configured',
      model: 'Xenova/all-MiniLM-L6-v2',
      runtime: '@huggingface/transformers (ONNX q8 CPU)',
      costLabel: '$0.00 / 0 credits',
      latencyMs: null,
      detail: 'Lazy-loads on first Smart Match text search (0 API credits).',
      stats: { totalCalls: 0, failedCalls: 0 }
    };
    const locCard = el('section', '', 'card stack');
    locCard.style.borderTop = '3px solid #059669';
    const locHead = el('div', '', 'card-head');
    const locTitle = el('div');
    locTitle.append(
      el('h2', 'Local Transformers Embeddings (Zero Credits)'),
      el('p', 'Primary text-only Smart Search & Match engine running locally on CPU via @huggingface/transformers — no API key or HF billing credits needed.', 'card-sub')
    );
    const probeLocalBtn = btn('Probe Local Model', async () => {
      probeLocalBtn.disabled = true;
      try {
        toast('Loading / probing local Transformers embedding model…');
        const res = await api('/api/admin/self-heal', { action: 'probe_local_embeddings', window: statusWindow });
        liveStatusData = res.status;
        statusError = '';
        toast(`Local model probe: ${res.probe?.detail || res.probe?.status || 'done'}`);
      } catch (err) {
        toast(err.message, true);
      } finally {
        probeLocalBtn.disabled = false;
        renderCurrentPage();
      }
    }, 'btn-primary btn-sm', 'zap');
    locHead.append(locTitle, probeLocalBtn);

    const locKv = el('div', '', 'ai-model-kv');
    const addLocKv = (l, v) => { const d = el('div'); d.append(el('small', l), el('strong', v)); locKv.append(d); };
    addLocKv('Model', loc.model || 'Xenova/all-MiniLM-L6-v2');
    addLocKv('Status / Latency', `${String(loc.status || 'configured').toUpperCase()}${loc.latencyMs !== null && loc.latencyMs !== undefined ? ` · ${loc.latencyMs}ms` : ''}`);
    addLocKv('Runtime', loc.runtime || '@huggingface/transformers (ONNX q8 CPU)');
    addLocKv('Cost & Fallback', `${loc.costLabel || '$0.00 / 0 credits'} · Gemini fallback on error`);
    locCard.append(locHead, locKv, el('div', loc.detail || 'Ready to embed locally on first search (0 API credits).', `ai-remediation-note${loc.status === 'operational' ? ' is-ok' : ''}`));

    // Local Embeddings Diagnostics Test Runner (Xenova/all-MiniLM-L6-v2)
    const diagBox = el('div', '', 'diag-runner-box');
    const diagHead = el('div', '', 'card-head');
    const diagTitle = el('div');
    diagTitle.append(
      el('strong', 'Diagnostics Test Runner (Xenova/all-MiniLM-L6-v2)'),
      el('p', 'Verify zero-credit local embeddings generation, L2 normalization, and cosine similarity ranking against custom test text snippets.', 'card-sub')
    );
    diagHead.append(diagTitle);

    const diagQLabel = el('label', '', 'ai-routing-field');
    diagQLabel.append(el('span', 'Test Query'));
    const diagQInp = el('input');
    diagQInp.type = 'text';
    diagQInp.value = localDiagQuery;
    diagQInp.oninput = () => { localDiagQuery = diagQInp.value; };
    diagQLabel.append(diagQInp);

    const diagSLabel = el('label', '', 'ai-routing-field');
    diagSLabel.append(el('span', 'Test Text Snippets (one per line, up to 8)'));
    const diagSTxt = el('textarea');
    diagSTxt.value = localDiagSnippets;
    diagSTxt.oninput = () => { localDiagSnippets = diagSTxt.value; };
    diagSLabel.append(diagSTxt);

    const diagActs = el('div', '', 'actions');
    const runDiagBtn = btn(localDiagRunning ? 'Running Diagnostics…' : 'Run Diagnostics Test', async () => {
      localDiagRunning = true;
      runDiagBtn.disabled = true;
      try {
        toast('Running local Transformers embeddings diagnostics test…');
        const snippets = diagSTxt.value.split('\n').map(s => s.trim()).filter(Boolean).slice(0, 8);
        const res = await api('/api/admin/self-heal', {
          action: 'test_local_embeddings',
          model: st.aiRouting?.localEmbeddingModel || loc.model || 'Xenova/all-MiniLM-L6-v2',
          query: diagQInp.value.trim(),
          snippets,
          window: statusWindow
        });
        localDiagResult = res.diagnostics || null;
        if (res.status) liveStatusData = res.status;
        toast(localDiagResult?.ok ? 'Diagnostics PASSED (0 API credits used).' : (localDiagResult?.summary || 'Diagnostics completed with warnings.'), !localDiagResult?.ok);
      } catch (err) {
        localDiagResult = { ok: false, status: 'fail', summary: err.message || 'Diagnostics request failed.' };
        toast(err.message || 'Diagnostics failed.', true);
      } finally {
        localDiagRunning = false;
        runDiagBtn.disabled = false;
        renderCurrentPage();
      }
    }, 'btn-primary btn-sm', 'zap');
    runDiagBtn.disabled = localDiagRunning;

    const resetDiagBtn = btn('Reset Sample Snippets', () => {
      localDiagQuery = '24/7 emergency plumber offering leak detection and burst pipe repair';
      localDiagSnippets = [
        'Apex Plumbing & Drain — 24 hour emergency pipe repair, leak detection, and water heater installation.',
        'Bright Smile Dental — cosmetic teeth whitening, Invisalign, and routine family dentistry.',
        'Rapid Rooters LLC — residential sewer line clearing, drain snaking, and urgent plumbing dispatch.',
        'Metro Bakery & Cafe — artisan sourdough bread, wedding cakes, and morning espresso bar.'
      ].join('\n');
      renderCurrentPage();
    }, 'btn-secondary btn-sm', 'refresh');
    diagActs.append(runDiagBtn, resetDiagBtn);

    diagBox.append(diagHead, diagQLabel, diagSLabel, diagActs);

    if (localDiagResult) {
      const dr = localDiagResult;
      const bannerCls = dr.ok ? 'ai-remediation-note is-ok' : (dr.status === 'fail' ? 'ai-remediation-note is-danger' : 'ai-remediation-note');
      diagBox.append(el('div', dr.summary || (dr.ok ? 'PASS' : 'FAIL'), bannerCls));

      const statsRow = el('div', '', 'diag-stats-row');
      const addSt = (k, v) => { const s = el('span'); s.append(document.createTextNode(`${k}: `), el('strong', v)); statsRow.append(s); };
      addSt('Model', dr.model || loc.model || 'Xenova/all-MiniLM-L6-v2');
      addSt('Dimensions', dr.dimensions ? `${dr.dimensions}d` : '0');
      addSt('Avg Norm', dr.avgVectorNorm !== undefined ? `${dr.avgVectorNorm} (${dr.normCheckOk ? 'OK' : 'Check'})` : '—');
      addSt('Latency', dr.latencyMs ? `${dr.latencyMs}ms (${dr.msPerText || 0}ms/text)` : '—');
      addSt('Cost', dr.costLabel || '$0.00 / 0 credits');
      diagBox.append(statsRow);

      if (Array.isArray(dr.results) && dr.results.length) {
        const wrap = el('div', '', 'usage-table-wrap');
        const tbl = el('table', '', 'usage-table');
        const th = el('thead');
        const hr = el('tr');
        for (const [l, n] of [['Rank', true], ['Test Snippet', false], ['Cosine', true], ['Score %', true], ['Grade', false]]) {
          hr.append(el('th', l, n ? 'num' : ''));
        }
        th.append(hr);
        const tb = el('tbody');
        dr.results.forEach((row, i) => {
          const tr = el('tr');
          const snippetCell = el('td', row.text);
          snippetCell.style.whiteSpace = 'normal';
          tr.append(
            el('td', `#${i + 1}`, 'num'),
            snippetCell,
            el('td', Number(row.similarity || 0).toFixed(4), 'num'),
            el('td', `${row.scorePct || 0}%`, 'num'),
            el('td', row.grade || '—')
          );
          tb.append(tr);
        });
        tbl.append(th, tb);
        wrap.append(tbl);
        diagBox.append(wrap);
      }
    }

    locCard.append(diagBox);
    pageNodes.push(locCard);

    // Live Provider Routing & Model Selector Card (non-secret policy saved to opsConfig.aiRouting)
    const routingCfg = st.aiRouting || overviewData?.aiRouting || {
      embeddingProvider: 'local',
      chatProvider: 'gemini',
      localEmbeddingModel: 'Xenova/all-MiniLM-L6-v2',
      hfChatModel: '',
      hfFastModel: '',
      fallbackToGemini: true
    };
    const routingCard = el('section', '', 'card stack');
    const rtHead = el('div', '', 'card-head');
    const rtTitle = el('div');
    rtTitle.append(
      el('h2', 'Live Provider Routing & Model Selector'),
      el('p', 'Switch active embedding and chat engines immediately without restarting the server. API keys remain strictly server-side.', 'card-sub')
    );
    const saveRoutingPolicy = async (payload, okMsg) => {
      try {
        const res = await api('/api/admin/ops-config', { aiRouting: payload });
        if (liveStatusData) liveStatusData.aiRouting = res.opsConfig?.aiRouting || payload;
        if (overviewData) overviewData.aiRouting = res.opsConfig?.aiRouting || payload;
        toast(okMsg || 'Saved AI routing policy.');
        await loadAiModelsStatus(false);
      } catch (err) {
        toast(err.message || 'Unable to save AI routing policy.', true);
      }
    };
    const presetZeroCreditBtn = btn('Switch to Zero-Credit Local + Gemini', async () => {
      presetZeroCreditBtn.disabled = true;
      await saveRoutingPolicy({
        embeddingProvider: 'local',
        chatProvider: 'gemini',
        localEmbeddingModel: 'Xenova/all-MiniLM-L6-v2',
        fallbackToGemini: true
      }, 'Switched to Zero-Credit Local Embeddings + Gemini Chat.');
      presetZeroCreditBtn.disabled = false;
    }, 'btn-primary btn-sm', 'sparkles');
    rtHead.append(rtTitle, presetZeroCreditBtn);

    const rtGrid = el('div', '', 'ai-routing-grid');
    const makeSelectField = (labelText, value, options) => {
      const wrap = el('label', '', 'ai-routing-field');
      wrap.append(el('span', labelText));
      const sel = el('select');
      for (const [optVal, optLabel] of options) {
        const o = el('option', optLabel);
        o.value = optVal;
        if (optVal === value) o.selected = true;
        sel.append(o);
      }
      wrap.append(sel);
      return { wrap, sel };
    };
    const makeTextField = (labelText, value, placeholder) => {
      const wrap = el('label', '', 'ai-routing-field');
      wrap.append(el('span', labelText));
      const inp = el('input');
      inp.type = 'text';
      inp.value = value || '';
      inp.placeholder = placeholder || '';
      wrap.append(inp);
      return { wrap, inp };
    };
    const embField = makeSelectField('Embedding Provider (Smart Match)', routingCfg.embeddingProvider || 'local', [
      ['local', 'Local Transformers (0 Credits)'],
      ['gemini', 'Gemini Multimodal (gemini-embedding-2)'],
      ['huggingface', 'Hugging Face Router (/v1/embeddings)'],
      ['auto', 'Auto (HF if configured, else Local)']
    ]);
    const chatField = makeSelectField('Chat & Copilot Provider', routingCfg.chatProvider || 'gemini', [
      ['gemini', 'Gemini (Recommended)'],
      ['huggingface', 'Hugging Face Router (/v1/chat/completions)'],
      ['auto', 'Auto (HF if configured, else Gemini)']
    ]);
    const localModelField = makeTextField('Local Embedding Model', routingCfg.localEmbeddingModel || 'Xenova/all-MiniLM-L6-v2', 'Xenova/all-MiniLM-L6-v2');
    const hfEmbeddingField = makeTextField('HF Embedding Model Override (optional)', routingCfg.hfEmbeddingModel || '', 'BAAI/bge-m3');
    const hfChatField = makeTextField('HF Chat Model Override (optional)', routingCfg.hfChatModel || '', 'Qwen/Qwen2.5-72B-Instruct');
    const hfFastField = makeTextField('HF Fast Model Override (optional)', routingCfg.hfFastModel || '', 'Qwen/Qwen2.5-7B-Instruct');
    rtGrid.append(embField.wrap, chatField.wrap, localModelField.wrap, hfEmbeddingField.wrap, hfChatField.wrap, hfFastField.wrap);

    const fbWrap = el('label', '', 'ai-routing-check');
    const fbCheck = el('input');
    fbCheck.type = 'checkbox';
    fbCheck.checked = routingCfg.fallbackToGemini !== false;
    fbWrap.append(fbCheck, el('span', 'Fall back to Gemini for hosted provider failures, including timeouts, rate limits, outages, and billing limits'));

    const rtFoot = el('div', '', 'actions');
    const saveRtBtn = btn('Save Routing Policy', async () => {
      saveRtBtn.disabled = true;
      await saveRoutingPolicy({
        embeddingProvider: embField.sel.value,
        chatProvider: chatField.sel.value,
        localEmbeddingModel: localModelField.inp.value.trim() || 'Xenova/all-MiniLM-L6-v2',
        hfEmbeddingModel: hfEmbeddingField.inp.value.trim(),
        hfChatModel: hfChatField.inp.value.trim(),
        hfFastModel: hfFastField.inp.value.trim(),
        fallbackToGemini: fbCheck.checked
      }, 'AI routing policy updated and active immediately.');
      saveRtBtn.disabled = false;
    }, 'btn-secondary btn-sm', 'check');
    rtFoot.append(saveRtBtn);
    routingCard.append(rtHead, rtGrid, fbWrap, rtFoot);
    pageNodes.push(routingCard);

    // Connected Hugging Face Models Section
    const modelsSection = el('section', '', 'card stack');
    const msHead = el('div', '', 'card-head');
    const msTitle = el('div');
    msTitle.append(
      el('h2', 'Connected Hugging Face Models (Embedding, Chat, Fast)'),
      el('p', `HF_TOKEN: ${hf.tokenConfigured ? 'Configured' : 'Missing'} · Router: https://router.huggingface.co/v1 · Fallback to Gemini: ${fallbackEnabled ? 'Enabled' : 'Disabled'}`, 'card-sub')
    );
    const probeHfOnlyBtn = btn('Probe Hugging Face', async () => {
      probeHfOnlyBtn.disabled = true;
      try {
        const res = await api('/api/admin/self-heal', { action: 'probe_huggingface', window: statusWindow });
        liveStatusData = res.status;
        statusError = '';
        toast(`Hugging Face probe: ${res.probe?.detail || res.probe?.status || 'done'}`);
      } catch (err) {
        toast(err.message, true);
      } finally {
        probeHfOnlyBtn.disabled = false;
        renderCurrentPage();
      }
    }, 'btn-primary btn-sm', 'zap');
    msHead.append(msTitle, probeHfOnlyBtn);

    const cardsGrid = el('div', '', 'ai-model-cards-grid');
    for (const m of hfModels) {
      const mStatus = String(m.status || (m.configured ? 'configured' : 'fallback')).toLowerCase();
      const card = el('article', '', `ai-model-card is-${mStatus}`);
      const cHead = el('div', '', 'ai-model-card-head');
      const cLeft = el('div');
      cLeft.append(
        el('strong', m.label || m.role),
        el('span', m.envVar || '', 'ai-model-env')
      );
      const badgeCls = mStatus === 'operational'
        ? 'status-label ok'
        : (mStatus === 'outage' ? 'status-label err' : (mStatus === 'degraded' ? 'status-label warn' : 'status-label muted'));
      cHead.append(cLeft, el('span', mStatus.toUpperCase(), badgeCls));

      const fallbackText = fallbackEnabled
        ? (geminiReady ? 'Gemini fallback available' : 'Gemini key missing')
        : 'Fallback disabled';

      const kv = el('div', '', 'ai-model-kv');
      const addKv = (label, value) => {
        const box = el('div');
        box.append(el('small', label), el('strong', value));
        kv.append(box);
      };
      addKv('Model ID', m.model || 'Model ID not set');
      addKv('Router Endpoint', m.endpoint || '/v1/chat/completions');
      addKv('Health Check Latency', m.latencyMs !== null && m.latencyMs !== undefined ? `${m.latencyMs}ms${m.httpStatus ? ` (HTTP ${m.httpStatus})` : ''}` : (m.httpStatus ? `HTTP ${m.httpStatus}` : 'Not probed'));
      addKv('Fallback Status', fallbackText);

      card.append(cHead, kv);

      // Remediation banner based on status / HTTP code / invalid model ID
      const detailStr = String(m.detail || '');
      const modelStr = String(m.model || '');
      const isNonHfModel = Boolean(modelStr && (/^gemini-/i.test(modelStr) || !modelStr.includes('/')));
      let noteText = '';
      let noteCls = 'ai-remediation-note';
      if (m.hint) {
        noteText = m.hint;
        noteCls += mStatus === 'outage' ? ' is-danger' : '';
      } else if (m.httpStatus === 402 || /HTTP 402|credits/i.test(detailStr)) {
        noteText = 'HTTP 402 — Add billing/credits on huggingface.co/settings/billing to unlock Inference Providers credits. Gemini fallback keeps this role running.';
        noteCls += ' is-danger';
      } else if (isNonHfModel) {
        const rec = m.role === 'embeddings' ? 'BAAI/bge-m3' : (m.role === 'fast' ? 'Qwen/Qwen2.5-7B-Instruct' : 'Qwen/Qwen2.5-72B-Instruct');
        noteText = `"${modelStr}" is not a Hugging Face router model ID. Replace with e.g. ${rec}.`;
        noteCls += ' is-danger';
      } else if (mStatus === 'operational') {
        noteText = detailStr || `Connected and responding (${m.latencyMs || 0}ms).`;
        noteCls += ' is-ok';
      } else if (detailStr) {
        noteText = detailStr;
        if (mStatus === 'outage') noteCls += ' is-danger';
      }
      if (noteText) card.append(el('div', noteText, noteCls));

      cardsGrid.append(card);
    }
    modelsSection.append(msHead, cardsGrid);
    pageNodes.push(modelsSection);

    // Worker & Fallback Engines Split
    const engGrid = el('div', '', 'grid-2');

    const pyCardModel = el('section', '', 'card stack python-service-card');
    const pyHeadM = el('div', '', 'card-head');
    const pyTitleM = el('div');
    pyTitleM.append(
      el('h2', 'Python Research Worker'),
      el('p', 'FastAPI site crawler & email enrichment service (/healthz & /v1/research).', 'card-sub')
    );
    const probePyOnlyBtn = btn('Probe Python Worker', async () => {
      probePyOnlyBtn.disabled = true;
      try {
        const res = await api('/api/admin/self-heal', { action: 'probe_python', window: statusWindow });
        liveStatusData = res.status;
        statusError = '';
        toast(`Python probe: ${res.probe?.detail || res.probe?.status || 'done'}`);
      } catch (err) {
        toast(err.message, true);
      } finally {
        probePyOnlyBtn.disabled = false;
        renderCurrentPage();
      }
    }, 'btn-secondary btn-sm', 'zap');
    pyHeadM.append(pyTitleM, probePyOnlyBtn);

    const pyKv = el('div', '', 'ai-model-kv');
    const addPyKv = (l, v) => { const d = el('div'); d.append(el('small', l), el('strong', v)); pyKv.append(d); };
    addPyKv('Status', String(py.status || 'offline').toUpperCase());
    addPyKv('/healthz Latency', py.latencyMs !== null && py.latencyMs !== undefined ? `${py.latencyMs}ms` : 'Not probed');
    addPyKv('Service Origin', py.urlOrigin || 'Not set (PYTHON_WORKER_URL)');
    addPyKv('Auth Token', py.tokenConfigured ? 'Configured' : 'Missing (PYTHON_WORKER_TOKEN)');
    pyCardModel.append(pyHeadM, pyKv);
    if (py.detail) {
      const isPy404 = /404/.test(py.detail);
      const isPyBad = py.status === 'outage' || isPy404;
      const pyHint = isPy404
        ? `${py.detail} — Verify PYTHON_WORKER_URL points directly to your FastAPI worker service root (which exposes GET /healthz).`
        : py.detail;
      pyCardModel.append(el('div', pyHint, `ai-remediation-note${py.status === 'operational' ? ' is-ok' : (isPyBad ? ' is-danger' : '')}`));
    }
    if (py.diagnostics && py.diagnostics.healthzStatus === 404) {
      const diag = py.diagnostics;
      const diagBox = el('div', '', 'py-diag-panel');
      diagBox.append(el('strong', 'HTTP 404 Guided Debugger'));
      const probesRow = el('div', '', 'py-diag-probes');
      const statusBadge = (label, code) => {
        const cls = code === 200 ? 'status-label ok' : (code === 404 || code === 0 ? 'status-label err' : 'status-label warn');
        return el('span', `${label}: ${code === 0 ? 'UNREACHABLE' : `HTTP ${code}`}`, cls);
      };
      probesRow.append(
        statusBadge('GET /healthz', diag.healthzStatus),
        statusBadge('GET /', diag.rootStatus),
        statusBadge('GET /docs', diag.docsStatus)
      );
      diagBox.append(probesRow);
      if (diag.likelyCause) {
        diagBox.append(el('div', diag.likelyCause));
      }
      if (diag.rootPreview) {
        diagBox.append(el('small', `GET / preview: ${diag.rootPreview}`));
      }
      const checklistLines = Array.isArray(diag.checklist) ? diag.checklist : [];
      if (checklistLines.length) {
        const checklistText = checklistLines.join('\n');
        const pre = el('pre', checklistText, 'py-diag-checklist');
        const copyBtn = btn('Copy Render Checklist', async () => {
          try {
            await navigator.clipboard.writeText(checklistText);
            toast('Copied Render / FastAPI checklist.');
          } catch {
            toast('Could not copy to clipboard — select the text above.', true);
          }
        }, 'btn-soft btn-sm', 'copy');
        diagBox.append(pre, copyBtn);
      }
      pyCardModel.append(diagBox);
    }

    const gmCard = el('section', '', 'card stack');
    gmCard.append(
      el('h2', 'Gemini Fallback Engine'),
      el('p', 'Primary fallback & Google Search grounding engine when Hugging Face roles fail or are unset.', 'card-sub')
    );
    const gmKv = el('div', '', 'ai-model-kv');
    const addGmKv = (l, v) => { const d = el('div'); d.append(el('small', l), el('strong', v)); gmKv.append(d); };
    addGmKv('Status', String(gm.status || (geminiReady ? 'ready' : 'offline')).toUpperCase());
    addGmKv('Probe Latency', gm.latencyMs !== null && gm.latencyMs !== undefined ? `${gm.latencyMs}ms` : 'Not probed');
    addGmKv('Fallback Switch', fallbackEnabled ? 'HF_FALLBACK_TO_GEMINI=true' : 'HF_FALLBACK_TO_GEMINI=false');
    addGmKv('AI Budget State', String(st.aiSpending?.state || overviewData?.aiSpending?.state || 'healthy').toUpperCase());
    gmCard.append(gmKv);
    if (gm.detail) {
      gmCard.append(el('div', gm.detail, `ai-remediation-note${gm.status === 'operational' || gm.status === 'ready' ? ' is-ok' : ''}`));
    }
    engGrid.append(pyCardModel, gmCard);
    pageNodes.push(engGrid);

    // Per-User AI Usage & Cost Tracking Table
    const usageRows = Array.isArray(st.perUserAiUsage)
      ? st.perUserAiUsage
      : (Array.isArray(overviewData?.perUserAiUsage) ? overviewData.perUserAiUsage : []);
    const usageCard = el('section', '', 'card stack');
    const uHead = el('div', '', 'card-head');
    const uTitle = el('div');
    uTitle.append(
      el('h2', 'Per-User AI Usage & Cost Tracking'),
      el('p', 'Recent AI calls grouped by user across zero-credit Local Transformers, Gemini, and Hugging Face.', 'card-sub')
    );
    uHead.append(uTitle);
    if (usageRows.length) {
      const wrap = el('div', '', 'usage-table-wrap');
      const table = el('table', '', 'usage-table');
      const thead = el('thead');
      const hRow = el('tr');
      for (const [label, isNum] of [
        ['User', false],
        ['Total Calls', true],
        ['Local (0 Credits)', true],
        ['Gemini', true],
        ['Hugging Face', true],
        ['Tokens', true],
        ['Est. USD', true]
      ]) {
        hRow.append(el('th', label, isNum ? 'num' : ''));
      }
      thead.append(hRow);
      const tbody = el('tbody');
      for (const row of usageRows) {
        const tr = el('tr');
        tr.append(
          el('td', row.userEmail || row.userKey || 'System / Probes'),
          el('td', String(row.totalCalls || 0), 'num'),
          el('td', String(row.localCalls || 0), 'num'),
          el('td', String(row.geminiCalls || 0), 'num'),
          el('td', String(row.hfCalls || 0), 'num'),
          el('td', Number(row.tokens || 0).toLocaleString(), 'num'),
          el('td', `$${Number(row.estUsd || 0).toFixed(4)}`, 'num')
        );
        tbody.append(tr);
      }
      table.append(thead, tbody);
      wrap.append(table);
      usageCard.append(uHead, wrap);
    } else {
      usageCard.append(uHead, el('p', 'No per-user AI requests logged yet. Usage appears automatically as users run Smart Match, Agent Studio, or Inbox Copilot.', 'card-sub'));
    }
    pageNodes.push(usageCard);

    // Recent Probe & Model Logs
    const logsCard = el('section', '', 'card stack');
    const lHead = el('div', '', 'card-head');
    lHead.append(
      el('h2', 'Recent AI Model & Worker Probe Events'),
      btn('Filter All Logs in Status →', () => { statusLogFilter = 'huggingface'; location.hash = '#status'; }, 'btn-soft btn-sm')
    );
    const combined = [...(Array.isArray(hf.recentLogs) ? hf.recentLogs : []), ...(Array.isArray(py.recentLogs) ? py.recentLogs : [])]
      .sort((a, b) => Date.parse(b.time || 0) - Date.parse(a.time || 0))
      .slice(0, 20);
    const lFeed = el('div', '', 'feed-list');
    if (combined.length) {
      for (const l of combined) {
        const stCode = Number(l.status);
        const sev = (stCode === 0 || stCode >= 500) ? 'critical' : (stCode === 429 ? 'warning' : (stCode >= 400 ? 'error' : 'info'));
        const isErr = stCode === 0 || stCode >= 400;
        const r = el('div', '', `feed-row ${sev === 'critical' ? 'is-critical' : isErr ? 'is-error' : l.service === 'huggingface' ? 'is-huggingface' : 'is-python'}`);
        const mainCol = el('div', '', 'log-line-main');
        const titleLine = el('span', '', 'log-line-title tabular-num');
        titleLine.append(
          el('span', sev.toUpperCase(), `status-log-tag ${sev}`),
          el('span', String(l.service || 'api').replace(/_/g, ' '), `status-log-tag ${l.service === 'huggingface' ? 'huggingface' : 'python'}`),
          document.createTextNode(`${l.method || 'POST'} ${l.endpoint || '/'} — ${stCode === 0 ? 'Unreachable' : `HTTP ${stCode}`}`)
        );
        mainCol.append(titleLine, el('span', `${l.latencyMs || 0}ms${l.tokens ? ` · ${l.tokens} tokens` : ''} · ${l.source || 'internal'}${l.message ? ` · ${l.message}` : ''}`, 'log-line-meta'));
        r.append(mainCol, el('small', new Date(l.time || Date.now()).toLocaleString()));
        lFeed.append(r);
      }
    } else {
      lFeed.append(el('p', 'No Hugging Face or Python worker probe events recorded yet. Click "Probe All Models" above.', 'card-sub'));
    }
    logsCard.append(lHead, lFeed);
    pageNodes.push(logsCard);

    main.replaceChildren(...pageNodes);
    return;
  }
}

/* ---------------- BOOTSTRAP ---------------- */
(async () => {
  try {
    const st = await api('/api/status');
    if (st.user?.isAdmin) {
      enterAdminShell(st.user);
    } else {
      showLogin(st.user ? 'Signed-in user is not an administrator. Sign in with your Admin credentials.' : '');
    }
  } catch {
    showLogin();
  }
})();
