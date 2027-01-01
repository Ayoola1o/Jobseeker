import { randomUUID, timingSafeEqual } from 'node:crypto';
import { DEFAULT_SLACK_CONFIG, normalizeSlackConfig } from './slack-alerts.mjs';

export const LOG_WINDOWS = Object.freeze(['7d', 'weekly', 'monthly', 'yearly']);

export const DEFAULT_RATE_LIMITS = Object.freeze({
  enabled: true,
  authPerMin: 20,
  searchPerMin: 25,
  aiPerMin: 20,
  emailPerMin: 30,
  apiPerMin: 120
});

export const DEFAULT_AI_SPENDING_CAP = Object.freeze({
  enabled: true,
  dailyUsdCap: 10,
  weeklyUsdCap: 50,
  monthlyUsdCap: 150,
  dailyTokenCap: 1_000_000,
  weeklyTokenCap: 5_000_000,
  monthlyTokenCap: 20_000_000,
  warnThresholdPct: 80,
  inputCostPerMillionUsd: 0.15,
  outputCostPerMillionUsd: 0.60,
  pausedOverride: false,
  overrideUntil: null
});

export const DEFAULT_UNUSUAL_USAGE = Object.freeze({
  enabled: true,
  spikeMultiplier: 3,
  maxRequestsPer5Min: 150,
  maxSearchesPerHour: 60,
  maxAiCallsPerHour: 45,
  maxFailedAuthPer15Min: 10,
  autoThrottleMinutes: 15,
  allowlist: []
});

export const DEFAULT_AUTO_RESTART = Object.freeze({
  enabled: true,
  stuckLeaseMinutes: 10,
  maxMemoryRssMb: 1024,
  maxConsecutiveServerErrors: 15,
  cooldownMinutes: 10,
  autoResetCircuitOnProbe: true
});

export const TELEGRAM_ERROR_DIGEST_INTERVALS = Object.freeze(['immediate', '5m', '15m', '30m', 'hourly', '6h', 'daily']);
export const TELEGRAM_SUMMARY_INTERVALS = Object.freeze(['hourly', '6h', 'daily', 'weekly']);

export const DEFAULT_TELEGRAM_CONFIG = Object.freeze({
  enabled: false,
  botToken: '',
  chatId: '',
  extraChatIds: [],
  webhookSecret: '',
  webhookUrlOverride: '',
  errorAlertsEnabled: true,
  apiAlertsEnabled: true,
  telemetryEnabled: true,
  telemetryIntervalSec: 300,
  immediateThreatsEnabled: true,
  threatCooldownSec: 60,
  errorDigestInterval: '30m',
  paymentAlertsEnabled: true,
  signupAlertsEnabled: true,
  outageAlertsEnabled: true,
  anomalyAlertsEnabled: true,
  minErrorSeverity: 'error',
  errorCooldownSec: 60,
  summaryAlertsEnabled: true,
  summaryInterval: 'daily',
  reportsEnabled: true,
  reportCadence: 'weekly',
  lastSummarySentAt: null,
  lastReportSentAt: null,
  lastErrorSentAt: null,
  lastErrorDigestSentAt: null,
  lastThreatSentAt: null,
  lastPaymentSentAt: null,
  lastSignupSentAt: null,
  lastOutageSentAt: null,
  lastAnomalySentAt: null,
  lastDeliveryOk: null,
  lastDeliveryAt: null,
  lastDeliveryError: ''
});

export const ALLOWED_EMBEDDING_PROVIDERS = Object.freeze(['local', 'gemini', 'huggingface', 'auto']);
export const ALLOWED_CHAT_PROVIDERS = Object.freeze(['gemini', 'huggingface', 'auto']);

export const DEFAULT_AI_ROUTING = Object.freeze({
  embeddingProvider: 'local',
  chatProvider: 'gemini',
  localEmbeddingModel: 'Xenova/all-MiniLM-L6-v2',
  hfEmbeddingModel: '',
  hfChatModel: '',
  hfFastModel: '',
  fallbackToGemini: true
});

export function createDefaultOpsState() {
  return {
    opsConfig: {
      rateLimits: { ...DEFAULT_RATE_LIMITS },
      aiSpendingCap: { ...DEFAULT_AI_SPENDING_CAP },
      unusualUsage: { ...DEFAULT_UNUSUAL_USAGE, allowlist: [] },
      autoRestart: { ...DEFAULT_AUTO_RESTART },
      aiRouting: { ...DEFAULT_AI_ROUTING },
      telegram: { ...DEFAULT_TELEGRAM_CONFIG, extraChatIds: [] },
      slack: { ...DEFAULT_SLACK_CONFIG }
    },
    weeklyRollups: {},
    monthlyRollups: {},
    yearlyRollups: {},
    unusualUsageEvents: [],
    activeThrottles: {},
    statusIncidents: [],
    opsMeta: {
      lastWatchdogAt: null,
      recoveredTasksTotal: 0,
      restartsTotal: 0,
      lastRestartAt: null,
      lastRestartReason: '',
      restartHistory: [],
      rateLimitBlockedTotal: 0,
      rateLimitBlockedByBucket: {},
      consecutiveServerErrors: 0,
      aiWarningSentWindow: {},
      aiCapAlertSentWindow: {}
    }
  };
}

function clampNum(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function normalizeOpsState(adminState) {
  if (!adminState || typeof adminState !== 'object') return createDefaultOpsState();
  const defaults = createDefaultOpsState();
  if (!adminState.opsConfig || typeof adminState.opsConfig !== 'object') adminState.opsConfig = defaults.opsConfig;
  const cfg = adminState.opsConfig;

  cfg.rateLimits = {
    enabled: cfg.rateLimits?.enabled !== false,
    authPerMin: clampNum(cfg.rateLimits?.authPerMin, DEFAULT_RATE_LIMITS.authPerMin, 3, 2000),
    searchPerMin: clampNum(cfg.rateLimits?.searchPerMin, DEFAULT_RATE_LIMITS.searchPerMin, 3, 2000),
    aiPerMin: clampNum(cfg.rateLimits?.aiPerMin, DEFAULT_RATE_LIMITS.aiPerMin, 2, 2000),
    emailPerMin: clampNum(cfg.rateLimits?.emailPerMin, DEFAULT_RATE_LIMITS.emailPerMin, 3, 2000),
    apiPerMin: clampNum(cfg.rateLimits?.apiPerMin, DEFAULT_RATE_LIMITS.apiPerMin, 10, 10000)
  };

  cfg.aiSpendingCap = {
    enabled: cfg.aiSpendingCap?.enabled !== false,
    dailyUsdCap: clampNum(cfg.aiSpendingCap?.dailyUsdCap, DEFAULT_AI_SPENDING_CAP.dailyUsdCap, 0.1, 100000),
    weeklyUsdCap: clampNum(cfg.aiSpendingCap?.weeklyUsdCap, DEFAULT_AI_SPENDING_CAP.weeklyUsdCap, 0.5, 500000),
    monthlyUsdCap: clampNum(cfg.aiSpendingCap?.monthlyUsdCap, DEFAULT_AI_SPENDING_CAP.monthlyUsdCap, 1, 1000000),
    dailyTokenCap: clampNum(cfg.aiSpendingCap?.dailyTokenCap, DEFAULT_AI_SPENDING_CAP.dailyTokenCap, 1000, 500_000_000),
    weeklyTokenCap: clampNum(cfg.aiSpendingCap?.weeklyTokenCap, DEFAULT_AI_SPENDING_CAP.weeklyTokenCap, 5000, 2_000_000_000),
    monthlyTokenCap: clampNum(cfg.aiSpendingCap?.monthlyTokenCap, DEFAULT_AI_SPENDING_CAP.monthlyTokenCap, 10000, 5_000_000_000),
    warnThresholdPct: clampNum(cfg.aiSpendingCap?.warnThresholdPct, DEFAULT_AI_SPENDING_CAP.warnThresholdPct, 10, 99),
    inputCostPerMillionUsd: clampNum(cfg.aiSpendingCap?.inputCostPerMillionUsd, DEFAULT_AI_SPENDING_CAP.inputCostPerMillionUsd, 0.01, 100),
    outputCostPerMillionUsd: clampNum(cfg.aiSpendingCap?.outputCostPerMillionUsd, DEFAULT_AI_SPENDING_CAP.outputCostPerMillionUsd, 0.01, 200),
    pausedOverride: Boolean(cfg.aiSpendingCap?.pausedOverride),
    overrideUntil: cfg.aiSpendingCap?.overrideUntil || null
  };

  cfg.unusualUsage = {
    enabled: cfg.unusualUsage?.enabled !== false,
    spikeMultiplier: clampNum(cfg.unusualUsage?.spikeMultiplier, DEFAULT_UNUSUAL_USAGE.spikeMultiplier, 1.5, 25),
    maxRequestsPer5Min: clampNum(cfg.unusualUsage?.maxRequestsPer5Min, DEFAULT_UNUSUAL_USAGE.maxRequestsPer5Min, 20, 5000),
    maxSearchesPerHour: clampNum(cfg.unusualUsage?.maxSearchesPerHour, DEFAULT_UNUSUAL_USAGE.maxSearchesPerHour, 5, 2000),
    maxAiCallsPerHour: clampNum(cfg.unusualUsage?.maxAiCallsPerHour, DEFAULT_UNUSUAL_USAGE.maxAiCallsPerHour, 5, 2000),
    maxFailedAuthPer15Min: clampNum(cfg.unusualUsage?.maxFailedAuthPer15Min, DEFAULT_UNUSUAL_USAGE.maxFailedAuthPer15Min, 3, 200),
    autoThrottleMinutes: clampNum(cfg.unusualUsage?.autoThrottleMinutes, DEFAULT_UNUSUAL_USAGE.autoThrottleMinutes, 1, 1440),
    allowlist: Array.isArray(cfg.unusualUsage?.allowlist)
      ? [...new Set(cfg.unusualUsage.allowlist.map(x => String(x || '').trim().toLowerCase()).filter(Boolean))].slice(0, 100)
      : []
  };

  cfg.autoRestart = {
    enabled: cfg.autoRestart?.enabled !== false,
    stuckLeaseMinutes: clampNum(cfg.autoRestart?.stuckLeaseMinutes, DEFAULT_AUTO_RESTART.stuckLeaseMinutes, 2, 180),
    maxMemoryRssMb: clampNum(cfg.autoRestart?.maxMemoryRssMb, DEFAULT_AUTO_RESTART.maxMemoryRssMb, 256, 16384),
    maxConsecutiveServerErrors: clampNum(cfg.autoRestart?.maxConsecutiveServerErrors, DEFAULT_AUTO_RESTART.maxConsecutiveServerErrors, 3, 500),
    cooldownMinutes: clampNum(cfg.autoRestart?.cooldownMinutes, DEFAULT_AUTO_RESTART.cooldownMinutes, 1, 240),
    autoResetCircuitOnProbe: cfg.autoRestart?.autoResetCircuitOnProbe !== false
  };

  const rt = cfg.aiRouting && typeof cfg.aiRouting === 'object' ? cfg.aiRouting : {};
  const embProv = String(rt.embeddingProvider || '').trim().toLowerCase();
  const chatProv = String(rt.chatProvider || '').trim().toLowerCase();
  const cleanModelId = (val, fallback = '') => {
    const raw = String(val ?? '').trim();
    if (!raw) return fallback;
    return raw.replace(/[\r\n\t<>`"]/g, '').slice(0, 120);
  };
  cfg.aiRouting = {
    embeddingProvider: ALLOWED_EMBEDDING_PROVIDERS.includes(embProv) ? embProv : DEFAULT_AI_ROUTING.embeddingProvider,
    chatProvider: ALLOWED_CHAT_PROVIDERS.includes(chatProv) ? chatProv : DEFAULT_AI_ROUTING.chatProvider,
    localEmbeddingModel: cleanModelId(rt.localEmbeddingModel, DEFAULT_AI_ROUTING.localEmbeddingModel),
    hfEmbeddingModel: cleanModelId(rt.hfEmbeddingModel),
    hfChatModel: cleanModelId(rt.hfChatModel, ''),
    hfFastModel: cleanModelId(rt.hfFastModel, ''),
    fallbackToGemini: rt.fallbackToGemini !== undefined ? Boolean(rt.fallbackToGemini) : DEFAULT_AI_ROUTING.fallbackToGemini
  };

  const tg = cfg.telegram && typeof cfg.telegram === 'object' ? cfg.telegram : {};
  cfg.telegram = {
    enabled: tg.enabled !== undefined ? Boolean(tg.enabled) : Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim() && process.env.TELEGRAM_CHAT_ID?.trim()),
    botToken: String(tg.botToken || '').trim().slice(0, 200),
    chatId: String(tg.chatId || '').trim().slice(0, 80),
    extraChatIds: Array.isArray(tg.extraChatIds)
      ? [...new Set(tg.extraChatIds.map(x => String(x || '').trim()).filter(Boolean))].slice(0, 10)
      : [],
    webhookSecret: String(tg.webhookSecret || '').trim().slice(0, 128),
    webhookUrlOverride: String(tg.webhookUrlOverride || '').trim().slice(0, 300),
    errorAlertsEnabled: tg.errorAlertsEnabled !== false,
    apiAlertsEnabled: tg.apiAlertsEnabled !== false,
    telemetryEnabled: tg.telemetryEnabled !== false,
    telemetryIntervalSec: [60,300,900,1800,3600].includes(Number(tg.telemetryIntervalSec)) ? Number(tg.telemetryIntervalSec) : 300,
    immediateThreatsEnabled: tg.immediateThreatsEnabled !== false,
    threatCooldownSec: clampNum(tg.threatCooldownSec, DEFAULT_TELEGRAM_CONFIG.threatCooldownSec, 15, 600),
    errorDigestInterval: TELEGRAM_ERROR_DIGEST_INTERVALS.includes(tg.errorDigestInterval)
      ? tg.errorDigestInterval
      : DEFAULT_TELEGRAM_CONFIG.errorDigestInterval,
    paymentAlertsEnabled: tg.paymentAlertsEnabled !== false,
    signupAlertsEnabled: tg.signupAlertsEnabled !== false,
    outageAlertsEnabled: tg.outageAlertsEnabled !== false,
    anomalyAlertsEnabled: tg.anomalyAlertsEnabled !== false,
    minErrorSeverity: ['critical', 'error', 'warn'].includes(tg.minErrorSeverity) ? tg.minErrorSeverity : 'error',
    errorCooldownSec: clampNum(tg.errorCooldownSec, DEFAULT_TELEGRAM_CONFIG.errorCooldownSec, 10, 3600),
    summaryAlertsEnabled: tg.summaryAlertsEnabled !== false,
    summaryInterval: TELEGRAM_SUMMARY_INTERVALS.includes(tg.summaryInterval) ? tg.summaryInterval : 'daily',
    reportsEnabled: tg.reportsEnabled !== false,
    reportCadence: LOG_WINDOWS.includes(tg.reportCadence) ? tg.reportCadence : 'weekly',
    lastSummarySentAt: tg.lastSummarySentAt || null,
    lastReportSentAt: tg.lastReportSentAt || null,
    lastErrorSentAt: tg.lastErrorSentAt || null,
    lastErrorDigestSentAt: tg.lastErrorDigestSentAt || null,
    lastThreatSentAt: tg.lastThreatSentAt || null,
    lastPaymentSentAt: tg.lastPaymentSentAt || null,
    lastSignupSentAt: tg.lastSignupSentAt || null,
    lastOutageSentAt: tg.lastOutageSentAt || null,
    lastAnomalySentAt: tg.lastAnomalySentAt || null,
    lastDeliveryOk: tg.lastDeliveryOk ?? null,
    lastDeliveryAt: tg.lastDeliveryAt || null,
    lastDeliveryError: String(tg.lastDeliveryError || '').slice(0, 240)
  };

  cfg.slack = normalizeSlackConfig(cfg.slack);

  if (!adminState.weeklyRollups || typeof adminState.weeklyRollups !== 'object') adminState.weeklyRollups = {};
  if (!adminState.monthlyRollups || typeof adminState.monthlyRollups !== 'object') adminState.monthlyRollups = {};
  if (!adminState.yearlyRollups || typeof adminState.yearlyRollups !== 'object') adminState.yearlyRollups = {};
  if (!Array.isArray(adminState.unusualUsageEvents)) adminState.unusualUsageEvents = [];
  if (!adminState.activeThrottles || typeof adminState.activeThrottles !== 'object') adminState.activeThrottles = {};
  if (!Array.isArray(adminState.statusIncidents)) adminState.statusIncidents = [];
  if (!adminState.opsMeta || typeof adminState.opsMeta !== 'object') adminState.opsMeta = defaults.opsMeta;
  if (!Array.isArray(adminState.opsMeta.restartHistory)) adminState.opsMeta.restartHistory = [];
  if (!adminState.opsMeta.rateLimitBlockedByBucket || typeof adminState.opsMeta.rateLimitBlockedByBucket !== 'object') {
    adminState.opsMeta.rateLimitBlockedByBucket = {};
  }
  if (!adminState.opsMeta.aiWarningSentWindow || typeof adminState.opsMeta.aiWarningSentWindow !== 'object') {
    adminState.opsMeta.aiWarningSentWindow = {};
  }
  if (!adminState.opsMeta.aiCapAlertSentWindow || typeof adminState.opsMeta.aiCapAlertSentWindow !== 'object') {
    adminState.opsMeta.aiCapAlertSentWindow = {};
  }
  if (!Array.isArray(adminState.opsMeta.pendingTelegramErrors)) {
    adminState.opsMeta.pendingTelegramErrors = [];
  }
  if (!adminState.opsMeta.threatLastSentByKey || typeof adminState.opsMeta.threatLastSentByKey !== 'object') {
    adminState.opsMeta.threatLastSentByKey = {};
  }

  return adminState;
}

export function isoWeekKey(dateInput = new Date()) {
  const d = new Date(Date.UTC(
    (dateInput instanceof Date ? dateInput : new Date(dateInput)).getUTCFullYear(),
    (dateInput instanceof Date ? dateInput : new Date(dateInput)).getUTCMonth(),
    (dateInput instanceof Date ? dateInput : new Date(dateInput)).getUTCDate()
  ));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function isoMonthKey(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function isoYearKey(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  return String(d.getUTCFullYear());
}

export function createEmptyMetricBucket() {
  return {
    signups: 0,
    searches: 0,
    results: 0,
    emails: 0,
    audits: 0,
    aiBriefs: 0,
    aiCalls: 0,
    aiTokens: 0,
    aiSpendUsd: 0,
    apiCalls: 0,
    apiErrors: 0,
    errors: 0,
    upgradeClicks: 0,
    revenueUsd: 0
  };
}

export function addToMetricRollups(adminState, field, amount = 1, dateInput = new Date()) {
  normalizeOpsState(adminState);
  const val = Number(amount) || 0;
  if (!val) return;
  const dt = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(dt.getTime())) return;
  const keys = [
    [adminState.dailyStats, dt.toISOString().slice(0, 10), 400],
    [adminState.weeklyRollups, isoWeekKey(dt), 104],
    [adminState.monthlyRollups, isoMonthKey(dt), 36],
    [adminState.yearlyRollups, isoYearKey(dt), 10]
  ];
  for (const [storeMap, key, maxKeep] of keys) {
    if (!storeMap[key] || typeof storeMap[key] !== 'object') {
      storeMap[key] = createEmptyMetricBucket();
    }
    const prev = Number(storeMap[key][field]) || 0;
    const next = field === 'aiSpendUsd' || field === 'revenueUsd'
      ? Math.round((prev + val) * 100000) / 100000
      : Math.max(0, prev + val);
    storeMap[key][field] = next;
    const sorted = Object.keys(storeMap).sort();
    if (sorted.length > maxKeep) {
      for (const oldKey of sorted.slice(0, sorted.length - maxKeep)) {
        delete storeMap[oldKey];
      }
    }
  }
}

export function estimateAiCostUsd({ tokens = 0, inputTokens = 0, outputTokens = 0, aiSpendingCap = DEFAULT_AI_SPENDING_CAP } = {}) {
  const inRate = clampNum(aiSpendingCap?.inputCostPerMillionUsd, DEFAULT_AI_SPENDING_CAP.inputCostPerMillionUsd, 0.01, 100);
  const outRate = clampNum(aiSpendingCap?.outputCostPerMillionUsd, DEFAULT_AI_SPENDING_CAP.outputCostPerMillionUsd, 0.01, 200);
  const inTok = Math.max(0, Number(inputTokens) || 0);
  const outTok = Math.max(0, Number(outputTokens) || 0);
  if (inTok || outTok) {
    return Math.round((((inTok * inRate) + (outTok * outRate)) / 1_000_000) * 1_000_000) / 1_000_000;
  }
  const totalTok = Math.max(0, Number(tokens) || 0);
  if (!totalTok) return 0;
  // Blend 70% prompt / 30% completion when only aggregate token count is known
  const blendedRate = (inRate * 0.7) + (outRate * 0.3);
  return Math.round(((totalTok * blendedRate) / 1_000_000) * 1_000_000) / 1_000_000;
}

function sumBucketStats(buckets = []) {
  const acc = createEmptyMetricBucket();
  for (const b of buckets) {
    if (!b || typeof b !== 'object') continue;
    for (const k of Object.keys(acc)) {
      acc[k] += Number(b[k]) || 0;
    }
  }
  acc.aiSpendUsd = Math.round(acc.aiSpendUsd * 10000) / 10000;
  acc.revenueUsd = Math.round(acc.revenueUsd * 100) / 100;
  return acc;
}

export function computeAiSpendingStatus(adminState, nowMs = Date.now()) {
  normalizeOpsState(adminState);
  const cap = adminState.opsConfig.aiSpendingCap;
  const now = new Date(nowMs);
  const todayKey = now.toISOString().slice(0, 10);
  const weekStartMs = nowMs - (6 * 86400000);
  const monthPrefix = isoMonthKey(now);

  const dayBucket = adminState.dailyStats?.[todayKey] || {};
  const weekDays = [];
  for (let i = 0; i < 7; i++) {
    const dk = new Date(nowMs - i * 86400000).toISOString().slice(0, 10);
    if (adminState.dailyStats?.[dk]) weekDays.push(adminState.dailyStats[dk]);
  }
  const monthDays = Object.entries(adminState.dailyStats || {})
    .filter(([k]) => k.startsWith(monthPrefix))
    .map(([, v]) => v);

  // Also include recent apiUsageLogs if dailyStats lacks legacy entries for today/7d/30d
  const geminiLogs = (adminState.apiUsageLogs || []).filter(l => l && (l.service === 'gemini' || l.service === 'ai'));
  const logTokens24h = geminiLogs.filter(l => nowMs - Date.parse(l.time || '') <= 86400000).reduce((s, l) => s + (Number(l.tokens) || 0), 0);
  const logTokens7d = geminiLogs.filter(l => Date.parse(l.time || '') >= weekStartMs).reduce((s, l) => s + (Number(l.tokens) || 0), 0);
  const logTokens30d = geminiLogs.filter(l => nowMs - Date.parse(l.time || '') <= 30 * 86400000).reduce((s, l) => s + (Number(l.tokens) || 0), 0);

  const weekRollup = adminState.weeklyRollups?.[isoWeekKey(now)] || {};
  const monthRollup = adminState.monthlyRollups?.[monthPrefix] || {};
  const weekSum = sumBucketStats(weekDays);
  const monthSum = sumBucketStats(monthDays);

  const dailyTokens = Math.max(Number(dayBucket.aiTokens) || 0, logTokens24h);
  const weeklyTokens = Math.max(weekSum.aiTokens, Number(weekRollup.aiTokens) || 0, logTokens7d);
  const monthlyTokens = Math.max(monthSum.aiTokens, Number(monthRollup.aiTokens) || 0, logTokens30d);

  const dailyUsd = Math.max(Number(dayBucket.aiSpendUsd) || 0, estimateAiCostUsd({ tokens: dailyTokens, aiSpendingCap: cap }));
  const weeklyUsd = Math.max(weekSum.aiSpendUsd, Number(weekRollup.aiSpendUsd) || 0, estimateAiCostUsd({ tokens: weeklyTokens, aiSpendingCap: cap }));
  const monthlyUsd = Math.max(monthSum.aiSpendUsd, Number(monthRollup.aiSpendUsd) || 0, estimateAiCostUsd({ tokens: monthlyTokens, aiSpendingCap: cap }));

  const dailyUsdPct = cap.dailyUsdCap > 0 ? Math.round((dailyUsd / cap.dailyUsdCap) * 100) : 0;
  const weeklyUsdPct = cap.weeklyUsdCap > 0 ? Math.round((weeklyUsd / cap.weeklyUsdCap) * 100) : 0;
  const monthlyUsdPct = cap.monthlyUsdCap > 0 ? Math.round((monthlyUsd / cap.monthlyUsdCap) * 100) : 0;
  const dailyTokenPct = cap.dailyTokenCap > 0 ? Math.round((dailyTokens / cap.dailyTokenCap) * 100) : 0;
  const weeklyTokenPct = cap.weeklyTokenCap > 0 ? Math.round((weeklyTokens / cap.weeklyTokenCap) * 100) : 0;
  const monthlyTokenPct = cap.monthlyTokenCap > 0 ? Math.round((monthlyTokens / cap.monthlyTokenCap) * 100) : 0;

  const maxPct = Math.max(dailyUsdPct, weeklyUsdPct, monthlyUsdPct, dailyTokenPct, weeklyTokenPct, monthlyTokenPct);
  const overrideActive = Boolean(cap.overrideUntil && Date.parse(cap.overrideUntil) > nowMs);

  let capReachedWindow = '';
  if (dailyUsdPct >= 100 || dailyTokenPct >= 100) capReachedWindow = 'Daily';
  else if (weeklyUsdPct >= 100 || weeklyTokenPct >= 100) capReachedWindow = 'Weekly';
  else if (monthlyUsdPct >= 100 || monthlyTokenPct >= 100) capReachedWindow = 'Monthly';

  const paused = Boolean(cap.pausedOverride || (cap.enabled && !overrideActive && Boolean(capReachedWindow)));
  const warning = !paused && cap.enabled && maxPct >= cap.warnThresholdPct;
  const state = cap.pausedOverride
    ? 'manual_paused'
    : paused
      ? 'cap_paused'
      : warning
        ? 'warning'
        : 'healthy';

  return {
    enabled: Boolean(cap.enabled),
    state,
    paused,
    warning,
    overrideActive,
    overrideUntil: cap.overrideUntil || null,
    capReachedWindow: cap.pausedOverride ? 'Manual Pause' : capReachedWindow,
    maxPct,
    warnThresholdPct: cap.warnThresholdPct,
    daily: {
      tokens: dailyTokens,
      tokenCap: cap.dailyTokenCap,
      tokenPct: dailyTokenPct,
      spendUsd: Math.round(dailyUsd * 10000) / 10000,
      usdCap: cap.dailyUsdCap,
      usdPct: dailyUsdPct
    },
    weekly: {
      tokens: weeklyTokens,
      tokenCap: cap.weeklyTokenCap,
      tokenPct: weeklyTokenPct,
      spendUsd: Math.round(weeklyUsd * 10000) / 10000,
      usdCap: cap.weeklyUsdCap,
      usdPct: weeklyUsdPct
    },
    monthly: {
      tokens: monthlyTokens,
      tokenCap: cap.monthlyTokenCap,
      tokenPct: monthlyTokenPct,
      spendUsd: Math.round(monthlyUsd * 10000) / 10000,
      usdCap: cap.monthlyUsdCap,
      usdPct: monthlyUsdPct
    }
  };
}

export function buildTimeframeAnalytics(adminState, windowKey = '7d', liveToday = {}, nowMs = Date.now()) {
  normalizeOpsState(adminState);
  const win = LOG_WINDOWS.includes(windowKey) ? windowKey : '7d';
  const now = new Date(nowMs);
  const todayKey = now.toISOString().slice(0, 10);
  const series = [];
  let cutoffMs = nowMs - 7 * 86400000;

  const mergePoint = (key, label, raw = {}, isCurrent = false) => ({
    key,
    date: key,
    label,
    signups: isCurrent ? Math.max(Number(raw.signups) || 0, Number(liveToday.signups) || 0) : (Number(raw.signups) || 0),
    searches: isCurrent ? Math.max(Number(raw.searches) || 0, Number(liveToday.searches) || 0) : (Number(raw.searches) || 0),
    results: isCurrent ? Math.max(Number(raw.results) || 0, Number(liveToday.results) || 0) : (Number(raw.results) || 0),
    emails: isCurrent ? Math.max(Number(raw.emails) || 0, Number(liveToday.emails) || 0) : (Number(raw.emails) || 0),
    audits: Number(raw.audits) || 0,
    aiCalls: Number(raw.aiCalls) || 0,
    aiTokens: Number(raw.aiTokens) || 0,
    aiSpendUsd: Math.round((Number(raw.aiSpendUsd) || 0) * 10000) / 10000,
    apiCalls: Number(raw.apiCalls) || 0,
    apiErrors: Number(raw.apiErrors) || 0,
    errors: Number(raw.errors) || 0,
    revenueUsd: Math.round((Number(raw.revenueUsd) || 0) * 100) / 100
  });

  if (win === '7d') {
    cutoffMs = nowMs - 7 * 86400000;
    for (let i = 6; i >= 0; i--) {
      const d = new Date(nowMs - i * 86400000);
      const dk = d.toISOString().slice(0, 10);
      const st = adminState.dailyStats?.[dk] || {};
      series.push(mergePoint(dk, dk.slice(5), st, dk === todayKey));
    }
  } else if (win === 'weekly') {
    cutoffMs = nowMs - 84 * 86400000;
    const seen = new Set();
    const weekKeys = [];
    for (let i = 11; i >= 0; i--) {
      const wk = isoWeekKey(new Date(nowMs - i * 7 * 86400000));
      if (!seen.has(wk)) {
        seen.add(wk);
        weekKeys.push(wk);
      }
    }
    const currentWeek = isoWeekKey(now);
    for (const wk of weekKeys) {
      const st = adminState.weeklyRollups?.[wk] || {};
      series.push(mergePoint(wk, wk, st, wk === currentWeek));
    }
  } else if (win === 'monthly') {
    cutoffMs = nowMs - 365 * 86400000;
    const currentMonth = isoMonthKey(now);
    for (let i = 11; i >= 0; i--) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      const mk = isoMonthKey(d);
      const st = adminState.monthlyRollups?.[mk] || {};
      const label = d.toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });
      series.push(mergePoint(mk, label, st, mk === currentMonth));
    }
  } else {
    cutoffMs = nowMs - 5 * 365 * 86400000;
    const thisYear = now.getUTCFullYear();
    const existingYears = Object.keys(adminState.yearlyRollups || {}).map(Number).filter(Number.isFinite);
    const minYear = Math.min(thisYear - 2, ...(existingYears.length ? existingYears : [thisYear]));
    for (let y = Math.max(thisYear - 4, minYear); y <= thisYear; y++) {
      const yk = String(y);
      const st = adminState.yearlyRollups?.[yk] || {};
      series.push(mergePoint(yk, yk, st, y === thisYear));
    }
  }

  const totals = sumBucketStats(series);
  const filteredApiLogs = (adminState.apiUsageLogs || []).filter(l => {
    const t = Date.parse(l?.time || '');
    return Number.isFinite(t) && t >= cutoffMs;
  });
  const filteredErrorLogs = (adminState.errorEvents || []).filter(e => {
    const t = Date.parse(e?.lastSeenAt || e?.time || '');
    return Number.isFinite(t) && t >= cutoffMs;
  });

  // Backfill API/error counts from logs if legacy dailyStats didn't capture apiCalls yet
  const logErrorCount = filteredApiLogs.filter(l => Number(l.status) >= 400).length;
  totals.apiCalls = Math.max(totals.apiCalls, filteredApiLogs.length);
  totals.apiErrors = Math.max(totals.apiErrors, logErrorCount);
  totals.errors = Math.max(totals.errors, filteredErrorLogs.length);
  totals.errorRatePct = totals.apiCalls > 0
    ? Number(((totals.apiErrors / totals.apiCalls) * 100).toFixed(1))
    : 0;

  const labelMap = {
    '7d': '7 Days',
    weekly: 'Weekly (12 Weeks)',
    monthly: 'Monthly (12 Months)',
    yearly: 'Yearly'
  };

  return {
    window: win,
    label: labelMap[win],
    series,
    totals,
    apiLogs: filteredApiLogs.slice(0, 300),
    errorLogs: filteredErrorLogs.slice(0, 200).map(({ dedupeKey, ...rest }) => rest)
  };
}

export function classifyRateLimitBucket(reqPath = '') {
  const p = String(reqPath || '');
  if (p.startsWith('/api/auth/')) return 'auth';
  if (p.startsWith('/api/search') || p.startsWith('/api/discover/') || p.startsWith('/api/b2b/') || p === '/api/enrich') return 'search';
  if (
    p === '/api/analyze' ||
    p === '/api/inbox/copilot' ||
    p === '/api/leads/semantic-match' ||
    p.startsWith('/api/agents/') ||
    p.startsWith('/api/research/')
  ) return 'ai';
  if (p === '/api/send' || p.startsWith('/api/calls/')) return 'email';
  return 'api';
}

export function checkRateLimitWindow(bucketsMap, {
  actorKey = 'ip:unknown',
  bucket = 'api',
  rateLimits = DEFAULT_RATE_LIMITS,
  nowMs = Date.now()
} = {}) {
  if (!rateLimits?.enabled) {
    return { allowed: true, limit: 0, remaining: 9999, retryAfterSec: 0, count: 0 };
  }
  const limitByBucket = {
    auth: clampNum(rateLimits.authPerMin, DEFAULT_RATE_LIMITS.authPerMin, 3, 2000),
    search: clampNum(rateLimits.searchPerMin, DEFAULT_RATE_LIMITS.searchPerMin, 3, 2000),
    ai: clampNum(rateLimits.aiPerMin, DEFAULT_RATE_LIMITS.aiPerMin, 2, 2000),
    email: clampNum(rateLimits.emailPerMin, DEFAULT_RATE_LIMITS.emailPerMin, 3, 2000),
    api: clampNum(rateLimits.apiPerMin, DEFAULT_RATE_LIMITS.apiPerMin, 10, 10000)
  };
  const limit = limitByBucket[bucket] || limitByBucket.api;
  const mapKey = `${bucket}:${actorKey}`;
  const cutoff = nowMs - 60_000;
  const existing = (bucketsMap.get(mapKey) || []).filter(ts => ts > cutoff);
  if (existing.length >= limit) {
    const oldest = existing[0] || nowMs;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + 60_000 - nowMs) / 1000));
    bucketsMap.set(mapKey, existing);
    return { allowed: false, limit, remaining: 0, retryAfterSec, count: existing.length };
  }
  existing.push(nowMs);
  bucketsMap.set(mapKey, existing);
  if (bucketsMap.size > 4000) {
    for (const [k, list] of bucketsMap.entries()) {
      if (!list.length || list[list.length - 1] <= cutoff) bucketsMap.delete(k);
    }
  }
  return {
    allowed: true,
    limit,
    remaining: Math.max(0, limit - existing.length),
    retryAfterSec: 0,
    count: existing.length
  };
}

export function evaluateAndRecordAnomaly(adminState, activityBucketsMap, {
  actorKey = '',
  userId = null,
  userEmail = '',
  ip = '',
  category = 'request',
  weight = 1,
  route = '',
  nowMs = Date.now()
} = {}) {
  normalizeOpsState(adminState);
  const cfg = adminState.opsConfig.unusualUsage;
  if (!cfg.enabled || !actorKey) return { anomaly: false, throttled: false };

  const cleanEmail = String(userEmail || '').trim().toLowerCase();
  const cleanIp = String(ip || '').trim();
  if (cfg.allowlist.includes(cleanEmail) || (cleanIp && cfg.allowlist.includes(cleanIp)) || cfg.allowlist.includes(actorKey.toLowerCase())) {
    return { anomaly: false, throttled: false, allowlisted: true };
  }

  // Prune expired throttles
  for (const [k, t] of Object.entries(adminState.activeThrottles || {})) {
    if (!t?.throttledUntil || Date.parse(t.throttledUntil) <= nowMs) {
      delete adminState.activeThrottles[k];
    }
  }
  const activeThrottle = adminState.activeThrottles[actorKey];
  if (activeThrottle && Date.parse(activeThrottle.throttledUntil) > nowMs) {
    const retryAfterSec = Math.max(1, Math.ceil((Date.parse(activeThrottle.throttledUntil) - nowMs) / 1000));
    return { anomaly: true, throttled: true, retryAfterSec, throttle: activeThrottle, newIncident: null };
  }

  let rec = activityBucketsMap.get(actorKey);
  if (!rec) {
    rec = { req5m: [], search1h: [], ai1h: [], authFail15m: [], rate42915m: [] };
    activityBucketsMap.set(actorKey, rec);
  }
  const prune = (arr, ms) => arr.filter(t => nowMs - t <= ms);
  rec.req5m = prune(rec.req5m, 5 * 60_000);
  rec.search1h = prune(rec.search1h, 60 * 60_000);
  rec.ai1h = prune(rec.ai1h, 60 * 60_000);
  rec.authFail15m = prune(rec.authFail15m, 15 * 60_000);
  rec.rate42915m = prune(rec.rate42915m, 15 * 60_000);

  const countToAdd = Math.max(1, Math.min(20, Number(weight) || 1));
  for (let i = 0; i < countToAdd; i++) {
    if (category === 'request') rec.req5m.push(nowMs);
    else if (category === 'search') rec.search1h.push(nowMs);
    else if (category === 'ai') rec.ai1h.push(nowMs);
    else if (category === 'auth_fail') rec.authFail15m.push(nowMs);
    else if (category === 'rate_429') rec.rate42915m.push(nowMs);
  }

  let triggered = null;
  if (rec.req5m.length > cfg.maxRequestsPer5Min) {
    triggered = {
      type: 'burst_traffic',
      reason: `High request burst (${rec.req5m.length} requests in 5 minutes; limit ${cfg.maxRequestsPer5Min})`,
      metricValue: rec.req5m.length,
      threshold: cfg.maxRequestsPer5Min
    };
  } else if (rec.search1h.length > cfg.maxSearchesPerHour) {
    triggered = {
      type: 'search_scrape_spike',
      reason: `Excessive discovery volume (${rec.search1h.length} searches in 1 hour; limit ${cfg.maxSearchesPerHour})`,
      metricValue: rec.search1h.length,
      threshold: cfg.maxSearchesPerHour
    };
  } else if (rec.ai1h.length > cfg.maxAiCallsPerHour) {
    triggered = {
      type: 'ai_token_surge',
      reason: `Rapid AI usage spike (${rec.ai1h.length} AI calls in 1 hour; limit ${cfg.maxAiCallsPerHour})`,
      metricValue: rec.ai1h.length,
      threshold: cfg.maxAiCallsPerHour
    };
  } else if (rec.authFail15m.length >= cfg.maxFailedAuthPer15Min) {
    triggered = {
      type: 'auth_brute_force',
      reason: `Repeated failed login attempts (${rec.authFail15m.length} in 15 minutes)`,
      metricValue: rec.authFail15m.length,
      threshold: cfg.maxFailedAuthPer15Min
    };
  } else if (rec.rate42915m.length >= Math.max(4, Math.round(cfg.spikeMultiplier * 2))) {
    triggered = {
      type: 'rate_limit_abuse',
      reason: `Repeated rate-limit violations (${rec.rate42915m.length} HTTP 429s in 15 minutes)`,
      metricValue: rec.rate42915m.length,
      threshold: Math.max(4, Math.round(cfg.spikeMultiplier * 2))
    };
  }

  if (!triggered) return { anomaly: false, throttled: false };

  const throttledUntil = new Date(nowMs + cfg.autoThrottleMinutes * 60_000).toISOString();
  const throttleEntry = {
    actorKey,
    userId: userId || null,
    userEmail: cleanEmail,
    ip: cleanIp,
    category: triggered.type,
    reason: triggered.reason,
    route: String(route || '').slice(0, 120),
    metricValue: triggered.metricValue,
    threshold: triggered.threshold,
    throttledUntil,
    createdAt: new Date(nowMs).toISOString()
  };
  adminState.activeThrottles[actorKey] = throttleEntry;

  const incident = {
    id: randomUUID(),
    time: new Date(nowMs).toISOString(),
    resolved: false,
    actionTaken: 'auto_throttled',
    ...throttleEntry
  };
  adminState.unusualUsageEvents.unshift(incident);
  if (adminState.unusualUsageEvents.length > 150) adminState.unusualUsageEvents.length = 150;

  return {
    anomaly: true,
    throttled: true,
    retryAfterSec: cfg.autoThrottleMinutes * 60,
    throttle: throttleEntry,
    newIncident: incident
  };
}

export function maskSecretValue(secret = '') {
  const clean = String(secret || '').trim();
  if (!clean) return '';
  if (clean.length <= 8) return '••••' + clean.slice(-2);
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

export function resolveTelegramRuntimeConfig(adminState) {
  normalizeOpsState(adminState);
  const saved = adminState.opsConfig.telegram;
  const envToken = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const envChatId = String(process.env.TELEGRAM_CHAT_ID || '').trim();
  const envSecret = String(process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();

  const botToken = saved.botToken || envToken;
  const chatId = saved.chatId || envChatId;
  const webhookSecret = saved.webhookSecret || envSecret;

  return {
    ...saved,
    botToken,
    chatId,
    webhookSecret,
    tokenConfigured: Boolean(botToken),
    chatConfigured: Boolean(chatId),
    ready: Boolean(botToken && chatId),
    tokenSource: saved.botToken ? 'saved' : (envToken ? 'env' : 'none'),
    tokenMasked: maskSecretValue(botToken),
    webhookSecretConfigured: Boolean(webhookSecret),
    allowedChatIds: [chatId, ...(saved.extraChatIds || [])].map(x => String(x || '').trim()).filter(Boolean)
  };
}

export function sanitizeTelegramPublicConfig(adminState) {
  const rt = resolveTelegramRuntimeConfig(adminState);
  const { botToken: _bt, webhookSecret: _ws, ...safe } = rt;
  const pendingErrors = Array.isArray(adminState?.opsMeta?.pendingTelegramErrors)
    ? adminState.opsMeta.pendingTelegramErrors
    : [];
  return {
    ...safe,
    pendingErrorCount: pendingErrors.reduce((sum, item) => sum + (Number(item?.count) || 1), 0),
    pendingErrorGroups: pendingErrors.length
  };
}

/**
 * Classifies an error event into either:
 * - tier: 'threat' (immediate push, bypasses error digest interval)
 * - tier: 'routine' (batched into the configurable errorDigestInterval digest)
 */
export function classifyTelegramErrorThreat(ev = {}) {
  const sev = String(ev.severity || 'error').toLowerCase();
  const src = String(ev.source || 'server').toLowerCase();
  const route = String(ev.route || '').toLowerCase();
  const msg = String(ev.message || '');
  const hay = `${src} ${route} ${msg}`.toLowerCase();

  const isBillingContext = /\b(payment|paystack|stripe|billing|chargeback|fraud|refund failed|dispute)\b/i.test(hay);
  if (/\b(ssrf|private network|private ip|dns rebind|invalid.*webhook secret|unauthorized admin|csrf|sql injection|xss|brute.?force|forbidden.*admin|token tamper|account takeover|suspended)\b/i.test(hay) ||
      (!isBillingContext && /\bsignature mismatch\b/i.test(hay))) {
    return {
      tier: 'threat',
      category: 'security_attack',
      label: 'Security Threat / Attack',
      immediate: true,
      actionHint: 'Inspect Admin → Security & Anomalies, verify IP/actor logs, and confirm secrets are rotated if tampered.'
    };
  }
  if (isBillingContext && (sev === 'critical' || sev === 'error' || /fail|invalid|tamper|fraud|dispute|mismatch/i.test(hay))) {
    return {
      tier: 'threat',
      category: 'billing_critical',
      label: 'Billing / Payment Threat',
      immediate: true,
      actionHint: 'Check Payment Webhooks & Transactions in Admin and verify signature secret and ledger integrity.'
    };
  }
  if (/\b(supabase|postgres|database|db_down|rpc.*failed|connection refused|econnrefused.*5432|jobhunta_save_workspace)\b/i.test(hay)) {
    return {
      tier: 'threat',
      category: 'database_outage',
      label: 'Database Outage / Failure',
      immediate: true,
      actionHint: 'Check Supabase project health and service_role connectivity immediately.'
    };
  }
  if (/\b(invalid_grant|invalid api key|api key not valid|gemini.*401|gemini.*403|oauth.*invalid|gmail.*401|unauthorized.*token|revoked|permission denied)\b/i.test(hay)) {
    return {
      tier: 'threat',
      category: 'credential_failure',
      label: 'Auth / API Credential Failure',
      immediate: true,
      actionHint: 'Verify GOOGLE_CLIENT_SECRET, GEMINI_API_KEY, SUPABASE_SERVICE_ROLE_KEY, or reconnect Gmail.'
    };
  }
  if (/\b(uncaughtexception|unhandledrejection|out of memory|oom|fatal|heap|process crash|segfault)\b/i.test(hay)) {
    return {
      tier: 'threat',
      category: 'process_crash',
      label: 'Runtime Crash / Uncaught Exception',
      immediate: true,
      actionHint: 'Check server logs, memory RSS, and recent deployment; trigger restart if degraded.'
    };
  }
  if (/\b(cap reached|cap breach|spending cap|quota exhausted)\b|(?<!\d)100%/i.test(hay)) {
    return {
      tier: 'threat',
      category: 'ai_cap_breach',
      label: 'AI Spend Cap Breach',
      immediate: true,
      actionHint: 'Review AI Spending Caps in Admin before automated research stops.'
    };
  }
  if (sev === 'critical') {
    return {
      tier: 'threat',
      category: 'critical_system',
      label: 'Critical System Error',
      immediate: true,
      actionHint: 'Open Admin → Status & Errors to inspect stack trace and affected route.'
    };
  }

  // Routine / non-threat errors — safe to batch into the configured digest interval
  if (/\b(robots\.txt|timed out|timeout|enotfound|fetch failed|404|unreachable|blocked by website|oversized)\b/i.test(hay) && /scrape|enrich|crawl|research|inspect|website/i.test(hay)) {
    return {
      tier: 'routine',
      category: 'external_scrape',
      label: 'External Website Scrape Error',
      immediate: false,
      actionHint: 'Normal remote-site noise; jobs retry automatically or route to Needs Attention.'
    };
  }
  if (/\b(429|rate.?limit|502|503|tavily|serper|bing|duckduckgo)\b/i.test(hay)) {
    return {
      tier: 'routine',
      category: 'provider_transient',
      label: 'Search/External Provider Transient Error',
      immediate: false,
      actionHint: 'Fallback provider handles this automatically unless it spikes across digests.'
    };
  }
  if (sev === 'warn' || sev === 'warning' || /\b(validation|invalid input|enter a valid|bad request)\b/i.test(hay)) {
    return {
      tier: 'routine',
      category: 'validation_warning',
      label: 'Warning / Validation Notice',
      immediate: false,
      actionHint: 'Monitor trend in next digest; no immediate action required.'
    };
  }
  return {
    tier: 'routine',
    category: 'application_error',
    label: 'Application Error',
    immediate: false,
    actionHint: 'Review during your next error digest check in Admin → Errors.'
  };
}

export function formatTelegramErrorAlert(ev = {}) {
  const threat = ev.threat || classifyTelegramErrorThreat(ev);
  const sev = String(ev.severity || 'error').toUpperCase();
  const src = String(ev.source || 'server').toUpperCase();
  const route = ev.route ? `${ev.method ? ev.method + ' ' : ''}${ev.route}` : 'n/a';
  const user = ev.userEmail || 'System / Anonymous';
  const msg = String(ev.message || 'Application error').slice(0, 600);
  const when = new Date(ev.lastSeenAt || ev.time || Date.now()).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  const header = threat.immediate
    ? `🚨 [THREAT · IMMEDIATE] ${threat.label}`
    : `⚠️ Job Hunta ${sev} Alert [${src}]`;
  return [
    header,
    `Category: ${threat.category} · Source: ${src} · Severity: ${sev}`,
    `Message: ${msg}`,
    `Route: ${route}`,
    `Account: ${user}`,
    `Occurrences: ${Number(ev.count) || 1}`,
    `Action: ${threat.actionHint}`,
    `Time: ${when}`
  ].join('\n');
}

export function formatTelegramErrorDigest(pendingItems = [], intervalLabel = '30m') {
  const items = Array.isArray(pendingItems) ? pendingItems : [];
  const totalCount = items.reduce((sum, it) => sum + (Number(it?.count) || 1), 0);
  if (!items.length) {
    return `✅ Job Hunta Error Digest (${intervalLabel})\nNo non-threat errors occurred during this window.`;
  }
  const byCategory = new Map();
  for (const item of items) {
    const cat = item.category || 'application_error';
    const cur = byCategory.get(cat) || { label: item.label || cat, count: 0, routes: new Set(), sample: item.message || '' };
    cur.count += Number(item.count) || 1;
    if (item.route) cur.routes.add(item.route);
    byCategory.set(cat, cur);
  }
  const lines = [
    `📋 Job Hunta Error Digest (${intervalLabel})`,
    `Total: ${totalCount} routine error(s) across ${byCategory.size} categor${byCategory.size === 1 ? 'y' : 'ies'}`,
    `(Critical threats always bypass this digest and arrive immediately.)`,
    ''
  ];
  const sorted = [...byCategory.values()].sort((a, b) => b.count - a.count).slice(0, 8);
  for (const grp of sorted) {
    const routeHint = grp.routes.size ? ` · Routes: ${[...grp.routes].slice(0, 2).join(', ')}` : '';
    lines.push(`• ${grp.label}: ×${grp.count}${routeHint}`);
    if (grp.sample) lines.push(`  Sample: ${String(grp.sample).slice(0, 140)}`);
  }
  lines.push('', 'Open Admin → Errors & Logs for full stack traces and resolution actions.');
  return lines.join('\n').slice(0, 3850);
}

export function formatTelegramPaymentAlert(tx = {}) {
  const provider = String(tx.provider || 'Paystack').slice(0, 40);
  const eventName = String(tx.event || tx.kind || 'charge.success').slice(0, 80);
  const tier = String(tx.tier || 'paid').toUpperCase();
  const cycle = String(tx.billingCycle || 'monthly');
  const amtUsd = Number(tx.amountUsd || 0).toFixed(2);
  const email = String(tx.email || 'Unknown customer').slice(0, 120);
  const ref = String(tx.reference || 'n/a').slice(0, 120);
  const isRefund = String(tx.kind || '').toLowerCase() === 'refund' || /refund/i.test(eventName);
  const when = new Date(tx.time || Date.now()).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  return [
    `${isRefund ? '↩️' : '💰'} Job Hunta Payment Webhook [${provider}]`,
    `Event: ${eventName}`,
    `Amount: $${amtUsd} (${String(tx.currency || 'USD').toUpperCase()}) · Plan: ${tier} (${cycle})`,
    `Customer: ${email}`,
    `Reference: ${ref}`,
    `Time: ${when}`
  ].join('\n');
}

export function formatTelegramSignupAlert(user = {}) {
  const name = String(user.name || 'New User').slice(0, 100);
  const email = String(user.email || 'unknown').slice(0, 120);
  const tier = String(user.tier || 'basic').toUpperCase();
  const when = new Date(user.created_at || user.time || Date.now()).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  return [
    `👤 Job Hunta New User Registration`,
    `Name: ${name}`,
    `Email: ${email}`,
    `Plan: ${tier}`,
    `Time: ${when}`
  ].join('\n');
}

export function formatTelegramOutageAlert(info = {}) {
  const svc = String(info.service || 'AI Worker').slice(0, 60);
  const st = String(info.status || 'outage').toUpperCase();
  const detail = String(info.detail || 'Service health check failed').slice(0, 320);
  const latency = info.latencyMs !== null && info.latencyMs !== undefined ? `${info.latencyMs}ms` : 'n/a';
  const when = new Date(info.checkedAt || info.time || Date.now()).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  return [
    `🔴 Job Hunta Service Outage [${svc}]`,
    `Status: ${st} (Latency: ${latency})`,
    `Detail: ${detail}`,
    `Time: ${when}`
  ].join('\n');
}

export function formatTelegramAnomalyAlert(incident = {}) {
  const cat = String(incident.category || 'usage_spike').toUpperCase();
  const actor = String(incident.userEmail || incident.ip || incident.actorKey || 'unknown').slice(0, 120);
  const reason = String(incident.reason || 'Unusual activity detected').slice(0, 280);
  const route = String(incident.route || 'n/a').slice(0, 120);
  const when = new Date(incident.time || Date.now()).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  return [
    `🛡️ Job Hunta Security Anomaly [${cat}]`,
    `Actor: ${actor}`,
    `Reason: ${reason}`,
    `Route: ${route}`,
    `Action: Auto-throttled`,
    `Time: ${when}`
  ].join('\n');
}

export function formatTelegramSummaryAlert(overview = {}, label = 'Scheduled Summary') {
  const k = overview.kpis || {};
  const ai = overview.aiSpending || {};
  const h = overview.systemHealth || {};
  const openErrors = Number(overview.unresolvedErrorCount || 0);
  const activeThrottles = Object.keys(overview.activeThrottles || {}).length;
  const workerState = h.agentWorker?.status || 'idle';
  const workerQueue = h.agentWorker?.queueDepth || 0;
  return [
    `📊 Job Hunta — ${label}`,
    `Users: ${k.totalUsers || 0} total · ${k.dau || 0} DAU · ${k.paidSubscribers || 0} paid ($${(k.netPaidMrr || 0).toLocaleString()} MRR)`,
    `Activity Today: ${k.searchesToday || 0} searches · ${k.resultsToday || 0} leads · ${k.emailsToday || 0} emails`,
    `AI Spend: $${(ai.daily?.spendUsd || 0).toFixed(4)} / $${ai.daily?.usdCap || 0} daily (${ai.daily?.usdPct || 0}% · ${(ai.daily?.tokens || 0).toLocaleString()} tokens)`,
    `Reliability: ${openErrors} open errors · ${activeThrottles} active throttles · Worker ${workerState} (${workerQueue} queued)`,
    `Runtime: ${h.memoryRssMb || 0} MB RSS · Uptime ${Math.floor((h.uptimeSeconds || 0) / 60)}m`
  ].join('\n');
}

export function formatTelegramReport(overview = {}, windowKey = 'weekly') {
  const tf = overview.timeframe || overview.timeframeSummaries?.[windowKey] || {};
  const t = tf.totals || {};
  const ai = overview.aiSpending || {};
  const k = overview.kpis || {};
  const h = overview.systemHealth || {};
  const titleMap = {
    '7d': '7-Day Performance & Ops Report',
    weekly: 'Weekly Performance & Ops Report',
    monthly: 'Monthly Performance & Ops Report',
    yearly: 'Yearly Performance & Ops Report'
  };
  return [
    `📈 Job Hunta — ${titleMap[windowKey] || titleMap.weekly}`,
    `Searches: ${(t.searches || 0).toLocaleString()} · Leads: ${(t.results || 0).toLocaleString()} · Emails: ${(t.emails || 0).toLocaleString()}`,
    `Audits: ${(t.audits || 0).toLocaleString()} · Signups: ${(t.signups || 0).toLocaleString()} · Revenue: $${(t.revenueUsd || 0).toLocaleString()}`,
    `AI Usage: ${(t.aiCalls || 0).toLocaleString()} calls · ${(t.aiTokens || 0).toLocaleString()} tokens · $${(t.aiSpendUsd || 0).toFixed(4)} est. spend`,
    `AI Caps: Daily $${(ai.daily?.spendUsd || 0).toFixed(2)}/$${ai.daily?.usdCap || 0} · Monthly $${(ai.monthly?.spendUsd || 0).toFixed(2)}/$${ai.monthly?.usdCap || 0} (${ai.state || 'healthy'})`,
    `API Health: ${(t.apiCalls || 0).toLocaleString()} requests · ${t.errorRatePct || 0}% error rate · ${overview.unresolvedErrorCount || 0} open errors`,
    `Workers: ${h.agentWorker?.status || 'idle'} (${h.agentWorker?.queueDepth || 0} queued) · MRR: $${(k.netPaidMrr || 0).toLocaleString()}`
  ].join('\n');
}

function telegramApiUrl(token, method) {
  const clean = String(token || '').trim();
  const pathToken = /^\d+:[A-Za-z0-9_-]+$/.test(clean) ? clean : encodeURIComponent(clean);
  return `https://api.telegram.org/bot${pathToken}/${method}`;
}

export function isBotSelfChatId(botToken = '', chatId = '') {
  const botId = String(botToken || '').trim().split(':')[0];
  const target = String(chatId || '').trim();
  return Boolean(botId && /^\d+$/.test(botId) && target === botId);
}

export async function sendTelegramMessage({
  botToken = '',
  chatId = '',
  text = '',
  fetchFn = fetch
} = {}) {
  const token = String(botToken || '').trim();
  const target = String(chatId || '').trim();
  if (!token || !target) {
    return { ok: false, error: 'Telegram Bot Token and Chat ID are required.' };
  }
  if (isBotSelfChatId(token, target)) {
    return {
      ok: false,
      error: "Chat ID matches this bot's own ID. Telegram bots cannot message themselves — use your personal or group Chat ID (click 'Detect Chat IDs' after sending /start to your bot)."
    };
  }
  const cleanText = String(text || '').trim().slice(0, 3900);
  if (!cleanText) return { ok: false, error: 'Message text cannot be empty.' };

  try {
    const res = await fetchFn(telegramApiUrl(token, 'sendMessage'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: target,
        text: cleanText,
        disable_web_page_preview: true
      }),
      signal: AbortSignal.timeout(10000)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      return { ok: false, error: String(data?.description || `Telegram API returned HTTP ${res.status}`) };
    }
    return { ok: true, messageId: data?.result?.message_id || null };
  } catch (err) {
    return { ok: false, error: String(err?.message || 'Telegram request failed.') };
  }
}

export async function getTelegramRecentChats({ botToken = '', fetchFn = fetch } = {}) {
  const token = String(botToken || '').trim();
  if (!token) return { ok: false, error: 'Telegram Bot Token is not configured.', chats: [] };
  try {
    const res = await fetchFn(telegramApiUrl(token, 'getUpdates?limit=25'), {
      method: 'GET',
      signal: AbortSignal.timeout(8000)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      const desc = String(data?.description || `Telegram API returned HTTP ${res.status}`);
      return {
        ok: false,
        error: /webhook is active/i.test(desc)
          ? 'A webhook is currently active on this bot. Temporarily remove the webhook to detect Chat IDs via getUpdates, or message your bot while webhook is off.'
          : desc,
        chats: []
      };
    }
    const botId = token.split(':')[0];
    const map = new Map();
    for (const upd of Array.isArray(data.result) ? data.result : []) {
      const msg = upd?.message || upd?.edited_message || upd?.channel_post || upd?.my_chat_member;
      const chat = msg?.chat;
      if (!chat?.id) continue;
      const id = String(chat.id);
      if (id === botId) continue;
      map.set(id, {
        id,
        type: String(chat.type || 'private'),
        label: chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(' ') || (chat.username ? `@${chat.username}` : id),
        username: String(chat.username || ''),
        lastText: String(msg?.text || '').slice(0, 60)
      });
    }
    return { ok: true, chats: [...map.values()] };
  } catch (err) {
    return { ok: false, error: String(err?.message || 'Unable to fetch recent Telegram chats.'), chats: [] };
  }
}

export function verifyTelegramWebhookSecret(headerSecret = '', expectedSecret = '') {
  const cleanExpected = String(expectedSecret || '').trim();
  if (!cleanExpected) return false;
  const cleanProvided = String(headerSecret || '').trim();
  if (!cleanProvided) return false;
  const a = Buffer.from(cleanProvided);
  const b = Buffer.from(cleanExpected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function verifyTelegramBot({ botToken = '', fetchFn = fetch } = {}) {
  const token = String(botToken || '').trim();
  if (!token) return { ok: false, error: 'Telegram Bot Token is not configured.' };
  try {
    const res = await fetchFn(telegramApiUrl(token, 'getMe'), {
      method: 'GET',
      signal: AbortSignal.timeout(8000)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      return { ok: false, error: String(data?.description || `Telegram API returned HTTP ${res.status}`) };
    }
    const r = data.result || {};
    return {
      ok: true,
      botId: r.id || null,
      username: r.username || '',
      firstName: r.first_name || '',
      canJoinGroups: Boolean(r.can_join_groups)
    };
  } catch (err) {
    return { ok: false, error: String(err?.message || 'Unable to reach Telegram API.') };
  }
}

export async function setTelegramWebhook({
  botToken = '',
  webhookUrl = '',
  secretToken = '',
  fetchFn = fetch
} = {}) {
  const token = String(botToken || '').trim();
  const cleanUrl = String(webhookUrl || '').trim();
  if (!token) return { ok: false, error: 'Telegram Bot Token is not configured.' };
  let parsed;
  try {
    parsed = new URL(cleanUrl);
  } catch {
    return { ok: false, error: 'Enter a valid HTTPS webhook URL.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Telegram requires an HTTPS webhook URL (https://...).' };
  }
  const payload = {
    url: parsed.href,
    allowed_updates: ['message']
  };
  const cleanSecret = String(secretToken || '').trim();
  if (cleanSecret) payload.secret_token = cleanSecret;
  try {
    const res = await fetchFn(telegramApiUrl(token, 'setWebhook'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      return { ok: false, error: String(data?.description || `Telegram API returned HTTP ${res.status}`) };
    }
    return { ok: true, url: parsed.href, description: String(data?.description || 'Webhook was set') };
  } catch (err) {
    return { ok: false, error: String(err?.message || 'Failed to register Telegram webhook.') };
  }
}

export async function getTelegramWebhookInfo({ botToken = '', fetchFn = fetch } = {}) {
  const token = String(botToken || '').trim();
  if (!token) return { ok: false, error: 'Telegram Bot Token is not configured.' };
  try {
    const res = await fetchFn(telegramApiUrl(token, 'getWebhookInfo'), {
      method: 'GET',
      signal: AbortSignal.timeout(8000)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      return { ok: false, error: String(data?.description || `Telegram API returned HTTP ${res.status}`) };
    }
    const r = data.result || {};
    return {
      ok: true,
      url: String(r.url || ''),
      pendingUpdateCount: Number(r.pending_update_count) || 0,
      lastErrorMessage: String(r.last_error_message || ''),
      lastErrorDate: r.last_error_date ? new Date(Number(r.last_error_date) * 1000).toISOString() : null,
      maxConnections: Number(r.max_connections) || 40
    };
  } catch (err) {
    return { ok: false, error: String(err?.message || 'Unable to fetch Telegram webhook info.') };
  }
}

export async function deleteTelegramWebhook({ botToken = '', fetchFn = fetch } = {}) {
  const token = String(botToken || '').trim();
  if (!token) return { ok: false, error: 'Telegram Bot Token is not configured.' };
  try {
    const res = await fetchFn(telegramApiUrl(token, 'deleteWebhook'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ drop_pending_updates: false }),
      signal: AbortSignal.timeout(8000)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      return { ok: false, error: String(data?.description || `Telegram API returned HTTP ${res.status}`) };
    }
    return { ok: true, description: String(data?.description || 'Webhook was deleted') };
  } catch (err) {
    return { ok: false, error: String(err?.message || 'Failed to delete Telegram webhook.') };
  }
}

export function getTelegramIntervalMs(intervalKey = '30m') {
  switch (intervalKey) {
    case 'immediate': return 0;
    case '5m': return 5 * 60_000;
    case '15m': return 15 * 60_000;
    case '30m': return 30 * 60_000;
    case 'hourly': return 3_600_000;
    case '6h': return 6 * 3_600_000;
    case 'daily': return 86_400_000;
    case 'weekly': return 7 * 86_400_000;
    case 'monthly': return 30 * 86_400_000;
    case 'yearly': return 365 * 86_400_000;
    default: return 30 * 60_000;
  }
}

export function isTelegramDigestDue(tgConfig = {}, kind = 'summary', nowMs = Date.now()) {
  if (!tgConfig?.enabled || !tgConfig?.ready) return false;
  if (kind === 'error_digest') {
    if (!tgConfig.errorAlertsEnabled) return false;
    if (tgConfig.errorDigestInterval === 'immediate') return false;
    const intervalMs = getTelegramIntervalMs(tgConfig.errorDigestInterval || '30m');
    const lastMs = tgConfig.lastErrorDigestSentAt ? Date.parse(tgConfig.lastErrorDigestSentAt) : 0;
    return !lastMs || (nowMs - lastMs) >= intervalMs;
  }
  if (kind === 'summary') {
    if (!tgConfig.summaryAlertsEnabled) return false;
    const intervalMs = getTelegramIntervalMs(tgConfig.summaryInterval || 'daily');
    const lastMs = tgConfig.lastSummarySentAt ? Date.parse(tgConfig.lastSummarySentAt) : 0;
    return !lastMs || (nowMs - lastMs) >= intervalMs;
  }
  if (kind === 'report') {
    if (!tgConfig.reportsEnabled) return false;
    const cadenceMs = getTelegramIntervalMs(tgConfig.reportCadence || 'weekly');
    const lastMs = tgConfig.lastReportSentAt ? Date.parse(tgConfig.lastReportSentAt) : 0;
    return !lastMs || (nowMs - lastMs) >= cadenceMs;
  }
  return false;
}

export function buildTelegramCommandReply(commandText = '', overview = {}) {
  const raw = String(commandText || '').trim();
  const parts = raw.split(/\s+/);
  const cmd = (parts[0] || '').split('@')[0].toLowerCase();
  const arg = (parts[1] || '').toLowerCase();

  if (cmd === '/start' || cmd === '/help') {
    return [
      'Job Hunta Admin Ops Bot Commands:',
      '/status — Live system health, workers & memory',
      '/threats — Active immediate security/DB/auth threats',
      '/usage or /cap — AI spending caps & rate limit metrics',
      '/errors — Open error & anomaly summary',
      '/report [7d|weekly|monthly|yearly] — Usage & revenue report'
    ].join('\n');
  }

  if (cmd === '/threats') {
    const open = (overview.errorEvents || [])
      .filter(e => !e.resolved)
      .map(e => ({ ev: e, threat: classifyTelegramErrorThreat(e) }))
      .filter(x => x.threat.immediate)
      .slice(0, 6);
    const anomalies = (overview.unusualUsageEvents || []).filter(e => !e.resolved).slice(0, 4);
    const lines = [`🚨 Active Threats (${open.length + anomalies.length})`];
    for (const { ev, threat } of open) {
      lines.push(`• [${threat.label}] ${String(ev.message || '').slice(0, 120)} (×${ev.count || 1})`);
    }
    for (const an of anomalies) {
      lines.push(`• [Security Anomaly] ${an.userEmail || an.ip || an.actorKey} — ${String(an.reason || '').slice(0, 100)}`);
    }
    if (!open.length && !anomalies.length) lines.push('• No active threats detected. System looks healthy.');
    return lines.join('\n');
  }

  if (cmd === '/status') {
    const h = overview.systemHealth || {};
    const ai = overview.aiSpending || {};
    return [
      `🟢 Job Hunta System Status`,
      `Core API: Up (${Math.floor((h.uptimeSeconds || 0) / 60)}m · ${h.memoryRssMb || 0} MB RSS)`,
      `Database: ${h.supabaseConfigured ? (h.supabaseConnected ? `Connected (${h.supabaseLatencyMs}ms)` : 'Offline') : 'Local JSON'}`,
      `Gemini AI: ${h.geminiConfigured ? 'Configured' : 'Fallback'} · Budget: ${ai.state || 'healthy'} (${ai.maxPct || 0}%)`,
      `Agent Worker: ${h.agentWorker?.status || 'idle'} (${h.agentWorker?.queueDepth || 0} queued)`,
      `Open Errors: ${overview.unresolvedErrorCount || 0} · Throttles: ${Object.keys(overview.activeThrottles || {}).length}`
    ].join('\n');
  }

  if (cmd === '/usage' || cmd === '/cap') {
    const ai = overview.aiSpending || {};
    const blocked = Number(overview.opsMeta?.rateLimitBlockedTotal || 0);
    return [
      `💳 AI Spending Caps & Usage (${ai.state || 'healthy'})`,
      `Daily: $${(ai.daily?.spendUsd || 0).toFixed(4)} / $${ai.daily?.usdCap || 0} (${ai.daily?.usdPct || 0}%) · ${(ai.daily?.tokens || 0).toLocaleString()} tokens`,
      `Weekly: $${(ai.weekly?.spendUsd || 0).toFixed(4)} / $${ai.weekly?.usdCap || 0} (${ai.weekly?.usdPct || 0}%) · ${(ai.weekly?.tokens || 0).toLocaleString()} tokens`,
      `Monthly: $${(ai.monthly?.spendUsd || 0).toFixed(4)} / $${ai.monthly?.usdCap || 0} (${ai.monthly?.usdPct || 0}%) · ${(ai.monthly?.tokens || 0).toLocaleString()} tokens`,
      `Rate-Limit Blocks Total: ${blocked}`
    ].join('\n');
  }

  if (cmd === '/errors') {
    const open = (overview.errorEvents || []).filter(e => !e.resolved).slice(0, 5);
    const anomalies = (overview.unusualUsageEvents || []).filter(e => !e.resolved).slice(0, 3);
    const lines = [
      `⚠️ Open Errors (${overview.unresolvedErrorCount || 0}) & Anomalies (${anomalies.length})`
    ];
    for (const ev of open) {
      lines.push(`• [${String(ev.severity || 'error').toUpperCase()}] ${String(ev.message || '').slice(0, 120)} (×${ev.count || 1})`);
    }
    if (!open.length) lines.push('• No open application errors.');
    for (const an of anomalies) {
      lines.push(`• Anomaly: ${an.userEmail || an.ip || an.actorKey} — ${String(an.reason || '').slice(0, 100)}`);
    }
    return lines.join('\n');
  }

  if (cmd === '/report') {
    const win = LOG_WINDOWS.includes(arg) ? arg : 'weekly';
    return formatTelegramReport(overview, win);
  }

  return 'Unknown command. Send /help for available Admin Ops Bot commands.';
}
