import { readBusinessCsv, inspectBusinessCsv, BUSINESS_IMPORT_FIELDS, writeBusinessCsv, writeDiscoveredBusinessCsv, writeAgentRunCsv } from './csv.mjs';
import { resolveSenderIdentity, applySenderIdentityToText } from './sender-identity.mjs';
import { inboxGroupKey, inboxThreadFlags, resolveInboxSelection, inboxDraftKey, getInboxDraft, updateInboxDraft, clearInboxDraft, inboxMessageLabel, inboxAuditScore, sameInboxContext } from './inbox-state.mjs';
import { campaignAudience, sequenceEligible, sequencePauseReason, campaignDraftKey, validCallPhone, callContactAllowed } from './campaign-safety.mjs';
import {
  TAG_COLOR_PRESETS,
  DEFAULT_STARTER_TAGS,
  getTagPalette,
  normalizeCustomTags,
  normalizeLeadTagIds,
  getLeadTags,
  countLeadsByTag,
  matchesTagFilter,
  buildTagSearchText
} from './tags.mjs';
import { buildLeadTimeline, normalizeLeadNotes } from './timeline.mjs';
import { applyDossierReview, logDossierEvent, evidenceSolutionSignature, buildEvidenceSolutionPack } from './dossier-review.mjs';
import { iconEl, iconSvg, planBadgeEl } from './icons.mjs';
import { classifyRentedOrIntermediaryUrl, resolveCanonicalDomain, selectAuditWebsite, confirmedAuditWebsite } from './discovery.mjs';
import {
  extractSignatureDetails,
  computeIntentSignals,
  scoreLead,
  SALES_SEQUENCES_CATALOG,
  generateColdCallPlaybook,
  STARTER_LEADGEN_TIPS
} from './intelligence.mjs';
import {
  generateClientOutreach,
  generateLeadSolutionPack,
  buildSolutionPackHtml,
  PERSONA_TOOL_MODULES,
  PERSONA_CATALOG,
  getPersonaConfig,
  getMaxAddedToolsForTier,
  getActivePersonaModules,
  filterAuditFindingsForPersona
} from './audit.mjs';
import {
  initGmailAuth,
  connectGmailPopup,
  getGmailAccessToken,
  forgetGmailTokenOnly,
  clearGmailToken,
  createGoogleSignInButton
} from './gmail-auth.mjs';

const $ = selector => document.querySelector(selector);
const dialog = $('#dialog');
const pageSize = 20;

window.gm_authFailure = () => {
  window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
};
const _origConsoleError = console.error;
console.error = (...args) => {
  _origConsoleError.apply(console, args);
  const msg = args.map(a => String(a)).join(' ');
  if (msg.includes('OverQuotaMapError') || msg.includes('QuotaExceededError')) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
};
window.addEventListener('gmp-quota-exceeded', () => {
  const banner = $('#gmp-quota-banner');
  if (banner) banner.hidden = false;
});

const clientErrorReportCache = new Map();
function reportAppError(source, errorOrMessage, extra = {}) {
  try {
    if (typeof fetch !== 'function') return;
    const rawMsg = errorOrMessage instanceof Error
      ? errorOrMessage.message
      : String(errorOrMessage || 'Unexpected error');
    const message = rawMsg.trim().slice(0, 380);
    if (!message) return;
    // Skip ordinary user/validation/auth/abort noise
    const status = Number(extra.status) || Number(errorOrMessage?.status) || null;
    if (status && status >= 400 && status < 500 && status !== 429 && extra.force !== true) return;
    if (/AbortError|Failed to fetch dynamically imported|ResizeObserver loop/i.test(message) && extra.force !== true) return;
    const route = String(extra.route || '').slice(0, 160);
    const key = `${source}|${route}|${status || ''}|${message.slice(0, 100)}`;
    const now = Date.now();
    const lastSent = clientErrorReportCache.get(key) || 0;
    if (now - lastSent < 60_000) return;
    clientErrorReportCache.set(key, now);
    if (clientErrorReportCache.size > 100) {
      for (const [k, ts] of clientErrorReportCache) {
        if (now - ts > 60_000) clientErrorReportCache.delete(k);
      }
    }
    const stack = errorOrMessage instanceof Error && errorOrMessage.stack
      ? String(errorOrMessage.stack).slice(0, 1000)
      : String(extra.stack || '').slice(0, 1000);
    const payload = JSON.stringify({
      source: (source === 'worker' || source === 'api') ? source : 'client',
      severity: extra.severity || (status && status >= 500 ? 'critical' : 'error'),
      code: String(extra.code || errorOrMessage?.name || '').slice(0, 60),
      status,
      route,
      method: extra.method || '',
      page: String(location?.pathname + (location?.hash || '')).slice(0, 160),
      message,
      stack
    });
    fetch('/api/client-errors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true
    }).catch(() => {});
  } catch {}
}

window.addEventListener('error', event => {
  if (!event?.message && !event?.error) return;
  reportAppError('client', event.error || event.message, {
    severity: 'error',
    route: event.filename ? String(event.filename).replace(location.origin, '') : ''
  });
});

window.addEventListener('unhandledrejection', event => {
  const reason = event?.reason;
  if (!reason) return;
  reportAppError('client', reason instanceof Error ? reason : String(reason), {
    severity: 'error',
    code: 'UnhandledRejection'
  });
});

function sanitizeUserErrorMessage(rawMessage = '', status = 0) {
  if (currentUser?.isAdmin) return String(rawMessage || 'Something went wrong.');
  const msg = String(rawMessage || '').trim();
  if (status >= 500 || /SESSION_SECRET|CRON_SECRET|QStash|Supabase|Vercel environment|invalid response \(HTTP|stack|TypeError|ReferenceError|ECONN|ETIMEDOUT/i.test(msg)) {
    return 'Something went wrong on our end. Our team has been notified—please try again shortly.';
  }
  return msg || 'Could not complete that request. Please try again.';
}

const defaultTemplates = [
  {
    id: 'intro',
    name: 'Initial Introduction',
    desc: 'Introduce your service to a new local lead',
    subject: 'Quick introduction to {{business_name}}',
    body: 'Hi {{business_name}} team,\n\nI’m {{your_name}}. I help businesses with {{your_service}}. I came across your business in {{city}} and wanted to introduce myself.\n\nWould you be open to a short conversation about {{specific_opportunity}}?\n\nThanks,\n{{your_name}}'
  },
  {
    id: 'followup',
    name: 'Follow Up Email',
    desc: 'Follow up with leads who have not replied',
    subject: 'Re: Quick introduction to {{business_name}}',
    body: 'Hi {{business_name}} team,\n\nI wanted to quickly follow up on my previous note in case it got buried. Would you be open to a brief chat this week about how I can help with {{your_service}}?\n\nBest regards,\n{{your_name}}'
  },
  {
    id: 'value',
    name: 'Partnership Proposal',
    desc: 'Direct value pitch with niche opportunity',
    subject: 'Idea for {{business_name}} in {{city}}',
    body: 'Hi {{business_name}} team,\n\nWhile looking at {{industry}} businesses in {{city}}, I noticed {{business_name}} and put together a quick idea around {{specific_opportunity}}.\n\nI work on {{your_service}}—happy to share the details if it is useful to you.\n\nThanks,\n{{your_name}}'
  }
];

const defaultResearchConfig = {
  runTime: '11:00',
  timeZone: 'Africa/Lagos',
  dailyLimit: 20,
  paused: false,
  defaultMode: 'standard',
  requireMxValid: false,
  allowGenericEmails: true,
  autoSkipContacted: true,
  maxRetries: 3,
  retryBackoffMinutes: 15,
  defaultExcludeTerms: '',
  websiteCrawlMaxPages: 25
};
const defaultAgentConfig = {
  defaultMode: 'deep', includeCompetitors: true, dailyRunLimit: 10, maxConcurrentRuns: 2, bulkInvestigationLimit: 100, bulkMailLimit: 1000, bulkMailLimitVersion: 2, maxRetries: 3, pauseNewRuns: false, autoSendAfterQa: false, autoSendDelayMinutes: 2
};

let currentUser = null;
let leads = [];
let settings = {
  senderName: '',
  senderCompany: '',
  senderService: '',
  avatarUrl: '',
  persona: 'web_dev',
  addedTools: [],
  autoEnrichDiscovery: false,
  defaultFollowUpDays: 4,
  researchConfig: { ...defaultResearchConfig },
  agentConfig: { ...defaultAgentConfig },
  researchBatches: [],
  customTags: DEFAULT_STARTER_TAGS.map(t => ({ ...t })),
  templates: defaultTemplates
};

function getResearchConfig() {
  return {
    ...defaultResearchConfig,
    ...(settings?.researchConfig && typeof settings.researchConfig === 'object' ? settings.researchConfig : {})
  };
}

const userLeadsKey = userId => `jobhunta.leads.v2.${userId}`;
const userSettingsKey = userId => `jobhunta.settings.v2.${userId}`;
const userDiscoveryKey = userId => `jobhunta.discovery.v1.${userId}`;
let localLeadCacheNoticeShown = false;
let localLeadCacheMode = { userId: '', compact: false };

const bulkyLocalLeadFields = [
  'siteImages', 'crawledPages', 'auditReport', 'serverMeta', 'brokenLinks', 'brokenAssets',
  'shopifyProducts', 'platformEvidence', 'emailResearch', 'solutionPack', 'aiBrief'
];

function compactLeadForLocalCache(lead) {
  const compact = { ...lead };
  for (const key of bulkyLocalLeadFields) delete compact[key];
  return compact;
}

function writeLocalLeadCache(userId, sourceLeads = leads) {
  if (!userId) return { saved: false, compacted: false };
  if (localLeadCacheMode.userId !== userId) {
    localLeadCacheMode = { userId, compact: false };
    localLeadCacheNoticeShown = false;
  }
  const key = userLeadsKey(userId);
  if (!localLeadCacheMode.compact) {
    try {
      localStorage.setItem(key, JSON.stringify(sourceLeads));
      return { saved: true, compacted: false };
    } catch {
      localLeadCacheMode.compact = true;
    }
  }

  try {
    localStorage.setItem(key, JSON.stringify(sourceLeads.map(compactLeadForLocalCache)));
    return { saved: true, compacted: true };
  } catch {
    return { saved: false, compacted: true };
  }
}

function notifyLocalLeadCacheFallback(cacheResult) {
  if (!cacheResult?.compacted || localLeadCacheNoticeShown) return;
  localLeadCacheNoticeShown = true;
  report(
    cacheResult.saved
      ? 'Browser storage is full. A compact lead cache was saved; the app is syncing full details to your account.'
      : 'Browser storage is full. Full lead details remain in this session; keep the app open while it syncs to your account.',
    true
  );
}

function loadLocalUserCache(userId) {
  if (!userId) return { cachedLeads: [], cachedSettings: {} };
  try {
    return {
      cachedLeads: JSON.parse(localStorage.getItem(userLeadsKey(userId)) || '[]'),
      cachedSettings: JSON.parse(localStorage.getItem(userSettingsKey(userId)) || '{}')
    };
  } catch {
    return { cachedLeads: [], cachedSettings: {} };
  }
}

let account = {};
let results = [];
let resultsPage = 1;
let leadsPage = 1;
let selectedLeadFolder = '';
let smartMatchScoresById = new Map();
let smartMatchQueryLabel = '';
let smartMatchMeta = null;
let activeSearchFolder = '';
let folderPopoverOpen = false;
let folderSearchQuery = '';
let folderSortMode = 'recent';
let folderPopoverDocBound = false;
let autoPersistTimer = null;
let discoveryPersistTimer = null;
let activeBusinessId = null;
let dossierTab = 'overview';
const dossierAiWorkflows = new Map();
let auditCategoryFilter = 'all';
let auditOutreachTab = 'coldEmail';
let settingsTab = 'account';
let adminTab = 'overview';
let adminChartMetric = 'searches';
let adminOverviewData = null;
let adminLoading = false;
let adminUserQuery = '';
let adminPlanFilter = '';
let adminBillingFilter = '';
let adminStatusFilter = '';
let selectedInboxKey = null;
let inboxFilter = 'all';
let inboxSearchQuery = '';
let mobileInboxView = 'list';
let mobileContextOpen = false;
let selectedBroadcastTplId = 'intro';
let broadcastAudience = 'verified';
let broadcastSending = false;
let broadcastProgress = null;
const campaignDrafts = new Map();
let discoverMode = 'live';
let b2bResults = [];
let b2bTotalIndexed = 0;
let b2bSelectedIds = new Set();
let b2bLoading = false;
let resultsQuickTagFilter = '';
let resultsQuickStatusFilter = '';
let dashActiveAgentRuns = 0;
let dashAgentRunsFetchedAt = 0;
let dashAgentRunsFetching = false;
let campaignView = 'sequences';
let selectedSeqId = 'audit_call_closer';
let searchGeneration = 0;
let searchController = null;
let streamActive = false;
let currentScrapeStep = '';
let refreshing = false;
let inboxRefreshError = '';
let enrichingAll = false;
const messages = new Map();
const inboxCopilotResults = new Map();
const inboxDrafts = new Map();

const statusNames = {
  interested: 'Interested',
  declined: 'Declined',
  away: 'Out of office',
  unsubscribe: 'Unsubscribed',
  bounced: 'Bounced'
};

const TIER_CATALOG = [
  {
    key: 'basic',
    label: 'Basic',
    displayLabel: 'Basic (Free)',
    price: 'Free',
    level: 1,
    tagline: 'Taste the product & land your first lead',
    searches: '10',
    leads: '50',
    emails: '150',
    dailySearchLimit: 10,
    dailyResultLimit: 50,
    dailyEmailLimit: 150,
    maxSearchPages: 8,
    maxBroadcastRecipients: 150,
    features: [
      '10 searches & 50 leads discovered / day',
      'Search Depth: Pages 1–8 (Up to Rank #80)',
      '150 outreach emails / day (1-to-1 Gmail)',
      'Single-lead website combing & Audit Score preview',
      'Baseline AI pitch template preview'
    ]
  },
  {
    key: 'silver',
    label: 'Silver',
    displayLabel: 'Silver (Starter)',
    price: '$29/mo',
    level: 2,
    tagline: 'Solo freelancer essentials',
    searches: '40',
    leads: '300',
    emails: '300',
    dailySearchLimit: 40,
    dailyResultLimit: 300,
    dailyEmailLimit: 300,
    maxSearchPages: 11,
    maxBroadcastRecipients: 300,
    features: [
      '40 searches & 300 leads discovered / day',
      'Search Depth: Pages 1–11 (Low-Rank up to #110)',
      '300 outreach emails / day + File/Image Attachments',
      'Bad Ranking & Bad Performance Filters + All Folders',
      'Website Audit Bugs & SEO tabs + Editable 360° AI Pitch',
      'Phase 1 Quick-Wins Solution Pack checklist'
    ]
  },
  {
    key: 'gold',
    label: 'Gold',
    displayLabel: 'Gold (Pro)',
    price: '$79/mo',
    level: 3,
    tagline: 'Full diagnostic & campaign power',
    searches: '150',
    leads: '1,000',
    emails: '500',
    dailySearchLimit: 150,
    dailyResultLimit: 1000,
    dailyEmailLimit: 500,
    dailyAdvancedSearchLimit: 1,
    maxSearchPages: 15,
    maxBroadcastRecipients: 500,
    features: [
      '150 searches & 1,000 leads discovered / day',
      'Search Depth: Pages 1–15 + Weak-SEO Dorks',
      '500 outreach emails / day + Broadcast (up to 500/run)',
      '1/day Multi-Engine Store, Email-Platform & Reddit Lead Search',
      'Full 4-Layer Audit + Custom AI Prompt Refinement',
      'Full 4-Phase Solution Pack, ROI Matrix & CSV Import/Export'
    ]
  },
  {
    key: 'premium',
    label: 'Premium',
    displayLabel: 'Premium (Agency)',
    price: '$199/mo',
    level: 4,
    tagline: 'Regional scale & client closing',
    searches: '500',
    leads: '4,000',
    emails: '700',
    dailySearchLimit: 500,
    dailyResultLimit: 4000,
    dailyEmailLimit: 700,
    dailyAdvancedSearchLimit: null,
    maxSearchPages: 19,
    maxBroadcastRecipients: 700,
    features: [
      '500 searches & 4,000 leads discovered / day',
      'Search Depth: Pages 1–19 Ultra-Low Rank Discovery',
      '700 outreach emails / day + Broadcast (up to 700/run)',
      'Unlimited Multi-Engine Store, Email-Stack & Reddit Discovery',
      'State-Wide Multi-City Scraping + Auto-Comb Enrichment',
      'Downloadable .html Solution Pack & 1-Click Inbox Insert'
    ]
  },
  {
    key: 'diamond',
    label: 'Diamond',
    displayLabel: 'Diamond',
    price: '$499/mo',
    level: 5,
    tagline: 'Unrestricted enterprise scale',
    searches: 'Unlimited',
    leads: 'Unlimited',
    emails: '1,000',
    dailySearchLimit: null,
    dailyResultLimit: null,
    dailyEmailLimit: 1000,
    dailyAdvancedSearchLimit: null,
    maxSearchPages: 25,
    maxBroadcastRecipients: 1000,
    features: [
      'Unlimited searches & leads discovered / day',
      'Deepest Full Page Sweep: Pages 1–25+ & Suburb/300-Node OSM',
      '1,000 outreach emails / day & Broadcast (up to 1,000/run)',
      'Unlimited Multi-Engine, Email-Platform & Reddit Lead Mining',
      'Full 4-Layer Audit, Custom AI Prompts & Bulk Combing',
      'White-Label Downloadable Client Solution Packs'
    ]
  }
];

const TIER_KEY_ALIASES = { free: 'basic', starter: 'silver', pro: 'gold', agency: 'premium' };

function getDynamicTierList() {
  if (!Array.isArray(account?.tiers) || !account.tiers.length) return TIER_CATALOG;
  return TIER_CATALOG.map(base => {
    const srv = account.tiers.find(x => x.key === base.key);
    if (!srv) return base;
    return {
      ...base,
      price: srv.price || base.price,
      monthlyUsd: srv.monthlyUsd,
      dailySearchLimit: srv.dailySearchLimit !== undefined ? srv.dailySearchLimit : base.dailySearchLimit,
      dailyResultLimit: srv.dailyResultLimit !== undefined ? srv.dailyResultLimit : base.dailyResultLimit,
      dailyEmailLimit: srv.dailyEmailLimit !== undefined ? srv.dailyEmailLimit : base.dailyEmailLimit,
      maxBroadcastRecipients: srv.features?.maxBroadcastRecipients !== undefined ? srv.features.maxBroadcastRecipients : base.maxBroadcastRecipients,
      maxSearchPages: srv.maxSearchPages || base.maxSearchPages,
      searches: srv.dailySearchLimit === null ? 'Unlimited' : String(srv.dailySearchLimit ?? base.searches),
      leads: srv.dailyResultLimit === null ? 'Unlimited' : Number(srv.dailyResultLimit ?? 50).toLocaleString(),
      emails: srv.dailyEmailLimit === null ? 'Unlimited' : Number(srv.dailyEmailLimit ?? 20).toLocaleString()
    };
  });
}

function getActiveTier() {
  const list = getDynamicTierList();
  const normEmail = String(currentUser?.email || '').trim().toLowerCase();
  if (normEmail === 'admin@jobhunta.com' || normEmail === 'philipibitade@gmail.com') {
    return list[4] || TIER_CATALOG[4];
  }
  const raw = String(currentUser?.usage?.tier || currentUser?.tier || 'basic').trim().toLowerCase();
  const key = TIER_KEY_ALIASES[raw] || raw;
  return list.find(t => t.key === key) || list[0];
}

function getUserTierLevel() {
  return getActiveTier().level;
}

function buildCheckoutHref(tierKey) {
  const rawUrl = account?.billing?.checkoutUrls?.[tierKey] || '';
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return '';
  try {
    const u = new URL(rawUrl);
    if (currentUser?.email && !u.searchParams.has('prefilled_email')) {
      u.searchParams.set('prefilled_email', currentUser.email);
    }
    return u.toString();
  } catch {
    return rawUrl;
  }
}

let preferredPaystackCurrency = '';
let preferredBillingCycle = 'monthly';

function getAnnualDiscountMultiplier() {
  const pct = Number(account?.billing?.annualDiscountPct ?? 20);
  return 1 - (Math.min(80, Math.max(0, pct)) / 100);
}

const FALLBACK_PAYSTACK_CURRENCIES = [
  { code: 'NGN', symbol: '₦', label: 'Nigerian Naira', rate: 1600, decimals: 0 },
  { code: 'GHS', symbol: 'GH₵', label: 'Ghanaian Cedi', rate: 15.5, decimals: 2 },
  { code: 'KES', symbol: 'KSh', label: 'Kenyan Shilling', rate: 129, decimals: 0 },
  { code: 'ZAR', symbol: 'R', label: 'South African Rand', rate: 18.2, decimals: 2 },
  { code: 'EGP', symbol: 'E£', label: 'Egyptian Pound', rate: 50, decimals: 2 },
  { code: 'XOF', symbol: 'CFA', label: 'West African CFA Franc', rate: 615, decimals: 0 },
  { code: 'USD', symbol: '$', label: 'US Dollar', rate: 1, decimals: 2 }
];

function getBrowserCurrencyHints() {
  let timezone = '';
  try { timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch {}
  const locale = navigator.language || '';
  return { timezone, locale };
}

function getSupportedPaystackCurrencies() {
  const srv = account?.billing?.supportedCurrencies;
  return Array.isArray(srv) && srv.length ? srv : FALLBACK_PAYSTACK_CURRENCIES;
}

function getPaystackCurrencySpec(currency) {
  const code = String(currency || 'USD').toUpperCase();
  const list = getSupportedPaystackCurrencies();
  return list.find(c => c.code === code) || FALLBACK_PAYSTACK_CURRENCIES.find(c => c.code === code) || FALLBACK_PAYSTACK_CURRENCIES[6];
}

function getLiveCurrencyRate(currency) {
  const code = String(currency || 'USD').toUpperCase();
  if (code === 'USD') return 1;
  const fxVal = Number(account?.billing?.fxRates?.[code]);
  if (Number.isFinite(fxVal) && fxVal > 0) return fxVal;
  return Number(getPaystackCurrencySpec(code).rate || 1);
}

function isPaystackCheckoutAvailable() {
  return Boolean(account?.billing?.paystackEnabled);
}

function getPaystackCheckoutCurrency() {
  if (account?.billing?.paystackCurrencyPinned && account?.billing?.paystackCurrency) {
    return String(account.billing.paystackCurrency).toUpperCase();
  }
  return preferredPaystackCurrency
    || String(account?.billing?.detectedCurrency || account?.billing?.paystackCurrency || 'USD').toUpperCase();
}

function formatLocalConvertedPrice(usdAmount, currency) {
  const spec = getPaystackCurrencySpec(currency);
  const rate = getLiveCurrencyRate(spec.code);
  const converted = usdAmount * rate;
  const digits = spec.decimals === 0 ? 0 : 2;
  const rounded = digits === 0 ? Math.round(converted) : Math.round(converted * 100) / 100;
  const formatted = rounded.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${spec.symbol}${formatted} ${spec.code}`;
}

const CHECKOUT_VOUCHER_KEY = 'jh_applied_promo_voucher';
let activeCheckoutVoucher = null;

function isVoucherEligibleForTier(tierKey, voucher = activeCheckoutVoucher) {
  if (!voucher || !(Number(voucher.discountPct) > 0)) return false;
  const target = String(voucher.targetTier || 'all').toLowerCase();
  return target === 'all' || target === String(tierKey || '').toLowerCase();
}

function clearCheckoutVoucher() {
  activeCheckoutVoucher = null;
  try { localStorage.removeItem(CHECKOUT_VOUCHER_KEY); } catch {}
  try { sessionStorage.removeItem('jobhunta.pendingPromoCode'); } catch {}
}

async function applyCheckoutVoucherCode(rawCode) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) return { valid: false, error: 'Enter a promo or voucher code.' };
  try {
    const res = await api(`/api/billing/promo?code=${encodeURIComponent(code)}`);
    if (!res?.valid) {
      return { valid: false, error: res?.error || 'Voucher code not found or expired.' };
    }
    const discountPct = Math.min(90, Math.max(0, Number(res.discountPct) || 0));
    if (discountPct <= 0) {
      return { valid: true, isTrialCode: true, code: res.code, tier: res.tier, days: res.days, label: res.label };
    }
    activeCheckoutVoucher = {
      code: res.code,
      discountPct,
      targetTier: res.targetTier || 'all',
      label: res.label || `${discountPct}% Paystack discount`
    };
    try { localStorage.setItem(CHECKOUT_VOUCHER_KEY, activeCheckoutVoucher.code); } catch {}
    return { valid: true, isTrialCode: false, voucher: activeCheckoutVoucher };
  } catch (err) {
    return { valid: false, error: err?.message || 'Could not validate voucher code.' };
  }
}

function computePlanCycleUsd(tierObj, billingCycle = 'monthly', voucher = activeCheckoutVoucher) {
  const monthlyUsd = Number(tierObj?.monthlyUsd || { basic: 0, silver: 29, gold: 79, premium: 199, diamond: 499 }[tierObj?.key] || 0);
  const cycle = billingCycle === 'annual' ? 'annual' : 'monthly';
  const mult = getAnnualDiscountMultiplier();
  const baseEffectiveMonthly = cycle === 'annual' ? Math.round(monthlyUsd * mult * 100) / 100 : monthlyUsd;
  const baseBillingUsd = cycle === 'annual' ? Math.round(monthlyUsd * 12 * mult * 100) / 100 : monthlyUsd;
  const eligible = isVoucherEligibleForTier(tierObj?.key, voucher);
  const vMult = eligible ? (1 - Number(voucher.discountPct) / 100) : 1;
  const effectiveMonthlyUsd = Math.round(baseEffectiveMonthly * vMult * 100) / 100;
  const billingUsd = Math.round(baseBillingUsd * vMult * 100) / 100;
  return {
    cycle,
    monthlyUsd,
    effectiveMonthlyUsd,
    billingUsd,
    baseEffectiveMonthly,
    baseBillingUsd,
    voucherDiscountPct: eligible ? Number(voucher.discountPct) : 0,
    voucherCode: eligible ? voucher.code : ''
  };
}

function formatUsdCompact(num) {
  const n = Math.round(Number(num) * 100) / 100;
  return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`;
}

function formatPlanCheckoutAmount(tierObj, currency, billingCycle = preferredBillingCycle, voucher = activeCheckoutVoucher) {
  const { cycle, billingUsd } = computePlanCycleUsd(tierObj, billingCycle, voucher);
  if (!billingUsd) return tierObj?.price || 'Free';
  const suffix = cycle === 'annual' ? '/yr' : '/mo';
  const code = String(currency || getPaystackCheckoutCurrency() || 'USD').toUpperCase();
  if (code === 'USD') return `${formatUsdCompact(billingUsd)}${suffix} (USD)`;
  return `${formatUsdCompact(billingUsd)}${suffix} (${formatLocalConvertedPrice(billingUsd, code)})`;
}

async function startPaystackCheckout(tierKey, triggerBtn = null, chosenCurrency = '', billingCycle = preferredBillingCycle, promoCode = '') {
  const prevText = triggerBtn?.textContent || '';
  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.textContent = 'Connecting to Paystack…';
  }
  try {
    const hints = getBrowserCurrencyHints();
    const appliedPromo = promoCode || (isVoucherEligibleForTier(tierKey) ? activeCheckoutVoucher.code : '');
    const res = await api('/api/billing/paystack/initialize', {
      tier: tierKey,
      billingCycle: billingCycle === 'annual' ? 'annual' : 'monthly',
      currency: chosenCurrency || getPaystackCheckoutCurrency(),
      timezone: hints.timezone,
      locale: hints.locale,
      promoCode: appliedPromo
    });
    if (res?.authorizationUrl && /^https?:\/\//i.test(res.authorizationUrl)) {
      report('Redirecting to Paystack secure checkout…');
      location.assign(res.authorizationUrl);
      return true;
    }
    throw new Error('Paystack did not return a checkout URL.');
  } catch (err) {
    const fallbackHref = buildCheckoutHref(tierKey);
    if (fallbackHref) {
      location.assign(fallbackHref);
      return true;
    }
    report(err?.message || 'Could not start Paystack checkout.', true);
    return false;
  } finally {
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.textContent = prevText;
    }
  }
}

function showUpgradeModal(reqTierOrLevel, featureTitle, description = '') {
  const list = getDynamicTierList();
  const reqTier = typeof reqTierOrLevel === 'number'
    ? (list.find(t => t.level === reqTierOrLevel) || list[1])
    : (list.find(t => t.key === reqTierOrLevel?.key) || reqTierOrLevel || list[1]);
  const curTier = getActiveTier();
  api('/api/billing/intent', { targetTier: reqTier.key, featureTitle }).catch(() => {});

  const box = create('div', '', 'stack');
  const badgeRow = create('div', '', 'actions');
  const curPill = create('span', `Current: ${curTier.displayLabel}`, 'pill neutral');
  const reqPill = create('span', '', 'pill');
  reqPill.append(planBadgeEl(reqTier.key, 24), document.createTextNode(`Unlocks on ${reqTier.displayLabel} (${reqTier.price})`));
  badgeRow.append(curPill, reqPill);

  const descP = create('p', description || `"${featureTitle}" is available on the ${reqTier.displayLabel} plan and higher.`);
  descP.style.margin = '0';

  const card = create('div', '', 'surface card-pad stack');
  card.style.background = '#f3faf7';
  card.append(create('strong', `${reqTier.displayLabel} Plan Highlights (${reqTier.price}):`));
  const ul = create('ul', '', 'tier-features');
  for (const f of reqTier.features || []) {
    const li = create('li');
    li.append(iconEl('check', 14), document.createTextNode(f));
    ul.append(li);
  }
  card.append(ul);

  const paystackReady = isPaystackCheckoutAvailable();
  const checkoutHref = buildCheckoutHref(reqTier.key);
  let selectedCurr = getPaystackCheckoutCurrency();
  let selectedCycle = preferredBillingCycle;
  let currRow = null;
  let currSelect = null;
  let payBtn = null;

  const cycleRow = create('div', '', 'actions');
  cycleRow.style.alignItems = 'center';
  cycleRow.style.flexWrap = 'wrap';
  const cycleLbl = create('span', 'Billing Frequency:');
  cycleLbl.style.fontSize = '13px';
  cycleLbl.style.fontWeight = '600';
  const btnMonthly = button('Monthly', () => setCycle('monthly'), selectedCycle === 'monthly' ? '' : 'btn-soft');
  const btnAnnual = button('Annual (Save 20%)', () => setCycle('annual'), selectedCycle === 'annual' ? '' : 'btn-soft');
  btnMonthly.style.minHeight = '36px';
  btnAnnual.style.minHeight = '36px';
  const cycleSummary = create('small', '', 'small');
  cycleSummary.style.color = 'var(--muted)';
  cycleRow.append(cycleLbl, btnMonthly, btnAnnual, cycleSummary);

  // Discount Voucher Box inside Checkout Modal
  const voucherBox = create('div', '', 'promo-checkout-box');
  const voucherRow = create('div', '', 'promo-checkout-row');
  const voucherInput = create('input');
  voucherInput.placeholder = 'Discount voucher code…';
  voucherInput.maxLength = 24;
  if (activeCheckoutVoucher?.code) voucherInput.value = activeCheckoutVoucher.code;
  const voucherApplyBtn = button('Apply Voucher', null, 'btn-soft');
  voucherApplyBtn.type = 'button';
  const voucherClearBtn = button('Remove', () => {
    clearCheckoutVoucher();
    voucherInput.value = '';
    syncCycleUi();
    renderProfile();
  }, 'btn-soft');
  voucherClearBtn.type = 'button';
  const voucherMsg = create('small', '', 'small');
  voucherMsg.style.color = 'var(--muted)';
  voucherRow.append(voucherInput, voucherApplyBtn, voucherClearBtn);
  voucherBox.append(create('strong', 'Paystack Discount Voucher (Optional)'), voucherRow, voucherMsg);

  function syncCycleUi() {
    btnMonthly.className = selectedCycle === 'monthly' ? '' : 'btn-soft';
    btnAnnual.className = selectedCycle === 'annual' ? '' : 'btn-soft';
    const qInfo = computePlanCycleUsd(reqTier, selectedCycle);
    const voucherNote = qInfo.voucherDiscountPct > 0
      ? ` · ${qInfo.voucherCode} (-${qInfo.voucherDiscountPct}%)`
      : '';
    cycleSummary.textContent = selectedCycle === 'annual'
      ? `${formatUsdCompact(qInfo.effectiveMonthlyUsd)}/mo billed ${formatUsdCompact(qInfo.billingUsd)}/yr (20% off${voucherNote})`
      : `${formatUsdCompact(qInfo.effectiveMonthlyUsd)}/mo billed monthly${voucherNote}`;
    if (qInfo.voucherDiscountPct > 0) {
      voucherMsg.textContent = `Applied ${qInfo.voucherCode}: ${qInfo.voucherDiscountPct}% off Paystack checkout (${formatUsdCompact(qInfo.baseBillingUsd)} → ${formatUsdCompact(qInfo.billingUsd)}).`;
      voucherMsg.style.color = '#059669';
      voucherClearBtn.hidden = false;
    } else if (activeCheckoutVoucher?.code) {
      voucherMsg.textContent = `Voucher ${activeCheckoutVoucher.code} only applies to the ${activeCheckoutVoucher.targetTier} plan.`;
      voucherMsg.style.color = '#b45309';
      voucherClearBtn.hidden = false;
    } else {
      const bannerOffer = account?.billing?.activePromoBanner;
      voucherMsg.textContent = bannerOffer?.enabled && bannerOffer.code
        ? `Seasonal offer active: apply ${bannerOffer.code} for ${bannerOffer.discountPct}% off.`
        : 'Enter an admin-issued discount voucher before Paystack checkout.';
      voucherMsg.style.color = 'var(--muted)';
      voucherClearBtn.hidden = true;
    }
    if (currSelect) {
      const prevVal = currSelect.value || selectedCurr;
      currSelect.replaceChildren(
        ...getSupportedPaystackCurrencies().map(c => new Option(`${c.code} (${c.symbol}) — ${formatPlanCheckoutAmount(reqTier, c.code, selectedCycle)}`, c.code))
      );
      currSelect.value = prevVal;
    }
    if (payBtn) {
      payBtn.textContent = `Pay with Paystack — ${formatPlanCheckoutAmount(reqTier, selectedCurr, selectedCycle)} →`;
    }
  }

  voucherApplyBtn.onclick = async () => {
    const code = voucherInput.value.trim();
    if (!code) return;
    voucherApplyBtn.disabled = true;
    try {
      const res = await applyCheckoutVoucherCode(code);
      if (!res.valid) {
        voucherMsg.textContent = res.error;
        voucherMsg.style.color = '#dc2626';
      } else if (res.isTrialCode) {
        voucherMsg.textContent = `${res.code} is a plan trial code — redeem it in the Profile Promo Code bar.`;
        voucherMsg.style.color = '#b45309';
      } else {
        voucherInput.value = res.voucher.code;
        syncCycleUi();
        renderProfile();
      }
    } finally {
      voucherApplyBtn.disabled = false;
    }
  };

  function setCycle(nextCycle) {
    selectedCycle = nextCycle === 'annual' ? 'annual' : 'monthly';
    preferredBillingCycle = selectedCycle;
    syncCycleUi();
  }

  if (paystackReady && !account?.billing?.paystackCurrencyPinned) {
    currRow = create('div', '', 'actions');
    currRow.style.alignItems = 'center';
    currRow.style.flexWrap = 'wrap';
    const currLabel = create('label', 'Paystack Currency:');
    currLabel.style.fontSize = '13px';
    currLabel.style.fontWeight = '600';
    currSelect = create('select');
    currSelect.style.width = 'auto';
    currSelect.style.minWidth = '215px';
    for (const c of getSupportedPaystackCurrencies()) {
      currSelect.append(
        new Option(`${c.code} (${c.symbol}) — ${formatPlanCheckoutAmount(reqTier, c.code, selectedCycle)}`, c.code)
      );
    }
    currSelect.value = selectedCurr;
    const detectedCurr = account?.billing?.detectedCurrency;
    const fxNote = create(
      'small',
      detectedCurr
        ? `Auto-detected ${detectedCurr}${account?.billing?.detectedCountry ? ` (${account.billing.detectedCountry})` : ''} · Live FX rate`
        : 'Live USD exchange rate applied',
      'small'
    );
    fxNote.style.color = 'var(--muted)';
    currSelect.onchange = () => {
      selectedCurr = currSelect.value;
      preferredPaystackCurrency = selectedCurr;
      if (payBtn) payBtn.textContent = `Pay with Paystack — ${formatPlanCheckoutAmount(reqTier, selectedCurr, selectedCycle)} →`;
    };
    currRow.append(currLabel, currSelect, fxNote);
  }

  const acts = create('div', '', 'actions');
  if (paystackReady) {
    payBtn = btnWithIcon('crown', `Pay with Paystack — ${formatPlanCheckoutAmount(reqTier, selectedCurr, selectedCycle)} →`, () => {
      const promoToSend = isVoucherEligibleForTier(reqTier.key) ? activeCheckoutVoucher.code : '';
      startPaystackCheckout(reqTier.key, payBtn, selectedCurr, selectedCycle, promoToSend);
    });
    acts.append(payBtn);
  } else if (checkoutHref) {
    acts.append(
      btnWithIcon('crown', `Checkout ${reqTier.displayLabel} (${reqTier.price}) →`, () => {
        location.assign(checkoutHref);
      })
    );
  }
  acts.append(
    btnWithIcon('sparkles', 'Compare Plans / Redeem Code', () => {
      dialog.close();
      location.hash = '#profile';
    }, (paystackReady || checkoutHref) ? 'btn-soft' : ''),
    button('Maybe Later', () => dialog.close(), true)
  );
  syncCycleUi();
  if (currRow) box.append(badgeRow, descP, card, cycleRow, voucherBox, currRow, acts);
  else box.append(badgeRow, descP, card, cycleRow, voucherBox, acts);
  show(`Upgrade Required: ${featureTitle}`, box);
}

function requireTier(minLevel, featureTitle, description = '') {
  if (getUserTierLevel() >= minLevel) return true;
  const reqTier = TIER_CATALOG.find(t => t.level === minLevel) || TIER_CATALOG[1];
  pushNotification({
    icon: 'crown',
    tone: 'amber',
    title: `${featureTitle} requires ${reqTier.displayLabel}`,
    sub: `Upgrade from ${getActiveTier().displayLabel} to ${reqTier.displayLabel} (${reqTier.price}) to unlock.`,
    targetHash: '#profile'
  });
  report(`${featureTitle} requires the ${reqTier.displayLabel} plan or higher.`, true);
  showUpgradeModal(reqTier, featureTitle, description);
  return false;
}

function getCurrentPersonaState() {
  return getActivePersonaModules(settings, getUserTierLevel());
}

function collectLeadResearchAssets(lead = {}) {
  const images = [];
  const seenImg = new Set();
  const pushImg = (url, label, sub = '', warn = false, contain = false) => {
    const safeUrl = normalizeBusinessImageUrl(url);
    if (!safeUrl || seenImg.has(safeUrl)) return;
    seenImg.add(safeUrl);
    images.push({ url: safeUrl, label, sub, warn, contain });
  };

  if (lead.logoUrl) pushImg(lead.logoUrl, 'Brand Logo', 'Extracted from website header / touch icon', false, true);
  if (lead.ogImage) pushImg(lead.ogImage, 'Social Share Preview (og:image)', 'Open Graph social card image');
  if (lead.imageUrl) pushImg(lead.imageUrl, 'Map / Listing Photo', 'Business listing thumbnail');
  for (const img of lead.siteImages || []) {
    pushImg(
      img.url,
      img.missingAlt ? 'Website Image (Missing Alt)' : 'Website Visual',
      img.alt ? `Alt: "${img.alt}"` : 'No alt text attribute found on <img>',
      Boolean(img.missingAlt)
    );
  }
  for (const prod of lead.shopifyProducts || []) {
    if (prod.image) {
      pushImg(prod.image, `Product: ${prod.title}`, prod.price ? `Price: $${prod.price}` : 'Store catalog item');
    }
  }

  const links = [];
  const seenLinks = new Set();
  const pushLink = (category, url, note = '', broken = false) => {
    if (!url || !/^https?:\/\//i.test(url)) return;
    const key = `${category}|${url}`;
    if (seenLinks.has(key)) return;
    seenLinks.add(key);
    links.push({ category, url, note, broken });
  };

  if (lead.website) pushLink('Official Website', lead.website, lead.platform || 'Primary homepage');
  if (lead.channelMeta?.listingUrl && lead.channelMeta.listingUrl !== lead.website) {
    const cmLabel = lead.channelMeta.channel === 'new_domain'
      ? 'Certificate Transparency Log (crt.sh)'
      : lead.channelMeta.channel === 'job_board'
        ? `Job Post (${lead.channelMeta.openRole || 'Hiring'})`
        : `Channel Profile (${lead.channelMeta.badgeLabel || 'Source'})`;
    pushLink(cmLabel, lead.channelMeta.listingUrl, 'Original discovery proof');
  }
  for (const bioLink of (lead.channelMeta?.outboundBioLinks || []).slice(0, 4)) {
    pushLink('Outbound Bio / Profile Link', bioLink, 'Extracted from rented profile');
  }
  if (lead.contactPage) pushLink('Contact Page', lead.contactPage, 'Crawled for direct contact details');
  if (lead.contactFormSource && lead.contactFormSource !== lead.contactPage) {
    pushLink('Lead / Contact Form', lead.contactFormSource, 'Form detected on page');
  }
  for (const pg of lead.crawledPages || []) {
    if (pg !== lead.website && pg !== lead.contactPage) pushLink('Crawled Subpage', pg, 'Reviewed public page');
  }
  if (lead.source) {
    pushLink(lead.redditMeta ? `Reddit Post (r/${lead.redditMeta.subreddit})` : 'Discovery Source / Map', lead.source, lead.searchRank ? `Rank #${lead.searchRank}` : 'Original listing');
  }
  if (lead.emailSources && typeof lead.emailSources === 'object') {
    for (const [em, srcUrl] of Object.entries(lead.emailSources)) {
      pushLink(`Email Proof (${em})`, srcUrl, 'Page where email was found');
    }
  }
  if (lead.phone && lead.phoneSource) {
    pushLink(`Phone Proof (${lead.phone})`, lead.phoneSource, 'Page where phone number was found');
  }
  const socialDefs = [
    ['Instagram', lead.instagram],
    ['Facebook', lead.facebook],
    ['LinkedIn', lead.linkedin],
    ['TikTok', lead.tiktok],
    ['X / Twitter', lead.twitter],
    ['YouTube', lead.youtube]
  ];
  for (const [sName, sUrl] of socialDefs) {
    if (sUrl) pushLink(`Social · ${sName}`, sUrl, 'Linked social profile');
  }
  for (const kl of (lead.keyLinks || []).slice(0, 5)) {
    pushLink(`Site Link · ${kl.label}`, kl.url, 'Navigation / CTA link');
  }
  if (lead.robotsTxtUrl) {
    pushLink('SEO · robots.txt', lead.robotsTxtUrl, lead.robotsTxtOk === false ? 'Missing / Error' : '200 OK', lead.robotsTxtOk === false);
  }
  if (lead.sitemapXmlUrl) {
    pushLink('SEO · sitemap.xml', lead.sitemapXmlUrl, lead.sitemapXmlOk === false ? 'Missing / Error' : '200 OK', lead.sitemapXmlOk === false);
  }
  for (const bl of lead.brokenLinks || []) {
    pushLink(`Broken Link (HTTP ${bl.status || 404})`, bl.url, 'Broken internal link spotted', true);
  }
  for (const ba of lead.brokenAssets || []) {
    pushLink(`Broken Image (HTTP ${ba.status || 404})`, ba.url, 'Broken image asset spotted', true);
  }

  return { images, links };
}

function buildResearchEvidenceText(lead = {}) {
  const { images, links } = collectLeadResearchAssets(lead);
  const lines = [
    `RESEARCH & VERIFIED SOURCE EVIDENCE — ${(lead.name || 'Business').toUpperCase()}`,
    `Location / Market: ${[lead.industry, lead.city].filter(Boolean).join(' · ') || 'N/A'}`,
    lead.website ? `Website Reviewed: ${lead.website}` : 'Website Reviewed: No official website linked',
    lead.auditReport?.overallScore !== undefined ? `Website Audit Health Score: ${lead.auditReport.overallScore}/100${lead.auditReport.ttfbMs ? ` (${lead.auditReport.ttfbMs}ms response)` : ''}` : '',
    lead.platform ? `Detected Platform & Stack: ${lead.platform}${lead.techStack?.length ? ` (${lead.techStack.join(', ')})` : ''}` : ''
  ].filter(Boolean);

  if (lead.siteTitle || lead.metaDescription || lead.headings?.length) {
    lines.push('\n1. ON-PAGE POSITIONING & HEADINGS REVIEWED:');
    if (lead.siteTitle) lines.push(`• Page Title (<title>): "${lead.siteTitle}"`);
    if (lead.metaDescription) lines.push(`• Meta Description: "${lead.metaDescription}"`);
    if (lead.headings?.length) lines.push(`• Main Headings (H1/H2): ${lead.headings.slice(0, 5).join(' | ')}`);
  }

  if (links.length) {
    lines.push(`\n2. VERIFIED LINKS, PAGES & SOURCES (${links.length}):`);
    for (const l of links) {
      lines.push(`• [${l.category}] ${l.url}${l.note ? ` — ${l.note}` : ''}`);
    }
  }

  if (images.length) {
    lines.push(`\n3. VISUAL ASSETS & PICTURES CAPTURED (${images.length}):`);
    for (const img of images) {
      lines.push(`• [${img.label}] ${img.url}${img.sub ? ` (${img.sub})` : ''}`);
    }
  }

  if (lead.aiBrief?.gaps?.length) {
    lines.push(`\n4. KEY AUDIT FINDINGS IDENTIFIED:`);
    lead.aiBrief.gaps.slice(0, 8).forEach((g, idx) => {
      lines.push(`${idx + 1}. ${g.replace(/^\[Spotted Issue\]\s*/i, '')}`);
    });
  }

  return lines.join('\n');
}

function buildResearchEvidenceHtml(lead = {}) {
  const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const { images, links } = collectLeadResearchAssets(lead);
  const senderName = esc(settings.senderName || currentUser?.name || 'Digital Specialist');
  const senderService = esc(settings.senderService || getCurrentPersonaState().persona.defaultService || '');
  const score = lead.auditReport?.overallScore;

  const imgCards = images.map(img => `
    <div class="img-card">
      <div class="thumb"><img src="${esc(img.url)}" alt="${esc(img.label)}"></div>
      <div class="meta">
        <span class="tag ${img.warn ? 'warn' : ''}">${esc(img.label)}</span>
        <p>${esc(img.sub || '')}</p>
        <a href="${esc(img.url)}" target="_blank" rel="noreferrer">Open Full Image ↗</a>
      </div>
    </div>`).join('');

  const linkRows = links.map(l => `
    <tr class="${l.broken ? 'broken' : ''}">
      <td><strong>${esc(l.category)}</strong></td>
      <td><a href="${esc(l.url)}" target="_blank" rel="noreferrer">${esc(l.url)}</a></td>
      <td>${esc(l.note || '')}</td>
    </tr>`).join('');

  const findingsList = (lead.aiBrief?.gaps || (lead.auditReport?.findings || []).map(f => `${f.title} — ${f.businessImpact || f.detail || ''}`)).slice(0, 8)
    .map(g => `<li>${esc(String(g).replace(/^\[Spotted Issue\]\s*/i, ''))}</li>`).join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Research &amp; Audit Evidence — ${esc(lead.name || 'Business')}</title>
<style>
  body{font-family:"DM Sans",system-ui,-apple-system,"Segoe UI",sans-serif;background:#f4f8f6;color:#0f172a;margin:0;padding:28px 16px;line-height:1.55}
  .wrap{max-width:920px;margin:0 auto;display:grid;gap:20px}
  .hero{background:linear-gradient(135deg,#042e2a,#065f46);color:#fff;padding:28px;border-radius:18px}
  .hero h1{margin:0 0 6px;font-size:26px}
  .hero p{margin:0;color:#d1fae5;font-size:14px}
  .pills{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
  .pill{background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.24);padding:4px 12px;border-radius:99px;font-size:12px;font-weight:600}
  .card{background:#fff;border:1px solid #dce8e3;border-radius:16px;padding:22px}
  .card h2{margin:0 0 12px;font-size:17px;color:#065f46}
  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:14px}
  .img-card{border:1px solid #e2ece8;border-radius:12px;overflow:hidden;background:#fafcfb}
  .thumb{height:130px;background:#eef3f1;display:grid;place-items:center;overflow:hidden}
  .thumb img{width:100%;height:100%;object-fit:cover}
  .meta{padding:10px 12px;font-size:12px}
  .meta p{margin:6px 0;color:#475569}
  .meta a{color:#059669;font-weight:600;text-decoration:none}
  .tag{display:inline-block;padding:2px 8px;border-radius:99px;font-size:11px;font-weight:700;background:#d1fae5;color:#065f46}
  .tag.warn{background:#fef3c7;color:#b45309}
  table{width:100%;border-collapse:collapse;font-size:13px}
  th,td{text-align:left;padding:9px 10px;border-bottom:1px solid #edf3f0;word-break:break-word}
  th{font-size:11px;text-transform:uppercase;color:#64748b}
  tr.broken td{background:#fef2f2;color:#991b1b}
  a{color:#059669}
  ul{margin:0;padding-left:20px;display:grid;gap:8px;font-size:14px}
  .foot{text-align:center;font-size:12.5px;color:#64748b;padding:8px}
</style>
</head>
<body>
  <div class="wrap">
    <section class="hero">
      <h1>Research &amp; Digital Audit Evidence: ${esc(lead.name || 'Client')}</h1>
      <p>Compiled by ${senderName}${senderService ? ` · ${senderService}` : ''}</p>
      <div class="pills">
        ${lead.website ? `<span class="pill">Website: ${esc(lead.website)}</span>` : ''}
        ${lead.platform ? `<span class="pill">Platform: ${esc(lead.platform)}</span>` : ''}
        ${score !== undefined ? `<span class="pill">Health Score: ${esc(score)}/100</span>` : ''}
        ${lead.searchRank ? `<span class="pill">Search Rank: #${esc(lead.searchRank)}</span>` : ''}
      </div>
    </section>
    ${(lead.siteTitle || lead.metaDescription || lead.headings?.length) ? `
    <section class="card">
      <h2>1. On-Page Copy &amp; Positioning Reviewed</h2>
      ${lead.siteTitle ? `<p><strong>Page Title (&lt;title&gt;):</strong> ${esc(lead.siteTitle)}</p>` : ''}
      ${lead.metaDescription ? `<p><strong>Meta Description:</strong> ${esc(lead.metaDescription)}</p>` : ''}
      ${lead.headings?.length ? `<p><strong>Key Headings (H1/H2):</strong> ${esc(lead.headings.slice(0, 6).join(' · '))}</p>` : ''}
      ${lead.techStack?.length ? `<p><strong>Detected Tech Stack:</strong> ${esc(lead.techStack.join(', '))}</p>` : ''}
    </section>` : ''}
    ${images.length ? `
    <section class="card">
      <h2>2. Visual Assets, Screenshots &amp; Pictures Reviewed (${images.length})</h2>
      <div class="grid">${imgCards}</div>
    </section>` : ''}
    ${links.length ? `
    <section class="card">
      <h2>3. Verified Links, Crawled Pages &amp; Sources (${links.length})</h2>
      <table>
        <thead><tr><th>Source Type</th><th>Verified URL</th><th>Notes</th></tr></thead>
        <tbody>${linkRows}</tbody>
      </table>
    </section>` : ''}
    ${findingsList ? `
    <section class="card">
      <h2>4. Key Findings &amp; Growth Opportunities</h2>
      <ul>${findingsList}</ul>
    </section>` : ''}
    <div class="foot">Prepared for ${esc(lead.name || 'your team')} by ${senderName}</div>
  </div>
</body>
</html>`;
}

function makeResearchHtmlAttachment(lead = {}) {
  const htmlDoc = buildResearchEvidenceHtml(lead);
  const slug = (lead.name || 'business').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'business';
  const bytes = new TextEncoder().encode(htmlDoc);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return {
    filename: `${slug}-research-evidence.html`,
    mimeType: 'text/html',
    dataBase64: btoa(binary),
    size: bytes.length,
    htmlDoc
  };
}

function getSelectedEvidenceForLead(lead = {}) {
  const { images, links } = collectLeadResearchAssets(lead);
  const selectedImgUrls = Array.isArray(lead.selectedProofImages)
    ? lead.selectedProofImages
    : images.slice(0, 3).map(i => i.url);
  const selectedLinkUrls = Array.isArray(lead.selectedProofLinks)
    ? lead.selectedProofLinks
    : links.slice(0, 6).map(l => l.url);

  const chosenImages = images.filter(i => selectedImgUrls.includes(i.url));
  const chosenLinks = links.filter(l => selectedLinkUrls.includes(l.url));
  return { images, links, chosenImages, chosenLinks, selectedImgUrls, selectedLinkUrls };
}

function makeSolutionPackAttachment(lead = {}) {
  const { persona, addedTools } = getCurrentPersonaState();
  if (isSolutionPackStale(lead.solutionPack, persona, addedTools)) {
    lead.solutionPack = generateLeadSolutionPack(lead, settings, getUserTierLevel());
  }
  const htmlDoc = buildSolutionPackHtml(lead.solutionPack, lead, settings);
  const slug = (lead.name || 'business').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'business';
  const bytes = new TextEncoder().encode(htmlDoc);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return {
    filename: `${slug}-4-phase-solution-pack.html`,
    mimeType: 'text/html',
    dataBase64: btoa(binary),
    size: bytes.length
  };
}

function buildRichHtmlEmailWithEvidence(plainBody = '', lead = {}, includeProofCard = true) {
  const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const linkify = escapedText => escapedText.replace(/(https?:\/\/[^\s<)]+)/g, '<a href="$1" style="color:#059669;font-weight:600">$1</a>');
  const paragraphsHtml = String(plainBody || '')
    .split(/\n{2,}/)
    .map(block => `<p style="margin:0 0 14px;white-space:pre-line">${linkify(esc(block))}</p>`)
    .join('');

  if (!includeProofCard) {
    return `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:14.5px;line-height:1.6;color:#0f172a;max-width:680px">${paragraphsHtml}</div>`;
  }

  const { chosenImages, chosenLinks } = getSelectedEvidenceForLead(lead);
  const score = lead.auditReport?.overallScore;
  const imgRow = chosenImages.slice(0, 3).map(img => `
    <td style="width:33%;padding:4px;vertical-align:top">
      <div style="border:1px solid #dce8e3;border-radius:10px;overflow:hidden;background:#ffffff">
        <a href="${esc(img.url)}" target="_blank" style="display:block;text-decoration:none">
          <img src="${esc(img.url)}" alt="${esc(img.label)}" style="width:100%;height:96px;object-fit:cover;display:block;background:#f1f5f9">
        </a>
        <div style="padding:6px 8px;font-size:11px;color:#334155">
          <strong style="display:block;color:#065f46">${esc(img.label)}</strong>
          <span>${esc((img.sub || '').slice(0, 56))}</span>
        </div>
      </div>
    </td>`).join('');

  const linkItems = chosenLinks.slice(0, 7).map(l =>
    `<li style="margin:0 0 5px"><strong>${esc(l.category)}:</strong> <a href="${esc(l.url)}" style="color:#059669">${esc(l.url)}</a>${l.note ? ` <span style="color:#64748b">(${esc(l.note)})</span>` : ''}</li>`
  ).join('');

  const appendix = (imgRow || linkItems) ? `
    <div style="margin-top:22px;border:1px solid #b7ebd3;border-radius:14px;background:#f4fbf8;padding:16px 18px">
      <div style="font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:.04em;color:#065f46;margin-bottom:8px">
        Verified Research &amp; Audit Proof — ${esc(lead.name || 'Website Review')}${score !== undefined ? ` (Health Score: ${esc(score)}/100)` : ''}
      </div>
      ${imgRow ? `<table role="presentation" style="width:100%;border-collapse:collapse;margin-bottom:10px"><tr>${imgRow}</tr></table>` : ''}
      ${linkItems ? `<div style="font-size:12.5px;color:#1e293b"><strong>Pages &amp; Sources Checked:</strong><ul style="margin:6px 0 0;padding-left:18px">${linkItems}</ul></div>` : ''}
    </div>` : '';

  return `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:14.5px;line-height:1.6;color:#0f172a;max-width:680px">${paragraphsHtml}${appendix}</div>`;
}

async function launchComposeWithFullAiBundle(lead, triggerBtn = null, overridePitch = null) {
  if (!requireTier(2, 'Send AI Email with Attached Research Docs & Pictures', 'Attach visual research dossiers, captured site pictures, and clickable link proof directly in Gmail on Silver (Starter) and above.')) {
    return;
  }
  const origLabel = triggerBtn ? [...triggerBtn.childNodes] : null;
  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.textContent = 'Bundling docs, pictures & links…';
  }
  try {
    if (lead.website && !(lead.crawledPages || []).length && !(lead.siteImages || []).length) {
      try {
        const enriched = await api('/api/enrich', emailEnrichmentPayload(lead));
        lead.scanned = true;
        applyEnrichmentToItem(lead, enriched);
        persist();
      } catch {}
    }
    const { chosenImages, chosenLinks } = getSelectedEvidenceForLead(lead);
    const bundledAttachments = [makeResearchHtmlAttachment(lead)];

    if (chosenImages.length) {
      try {
        const imgRes = await api('/api/evidence-assets', {
          items: chosenImages.slice(0, 3).map(i => ({ url: i.url, label: i.label }))
        });
        for (const att of imgRes.attachments || []) {
          if (bundledAttachments.length < 5) bundledAttachments.push(att);
        }
      } catch {}
    }

    const baseSubj = overridePitch?.subject || lead.aiBrief?.pitchSubject || `Audit Report & Research Documentation for ${lead.name}`;
    let baseBody = overridePitch?.body || lead.aiBrief?.pitchBody ||
      `Hi ${lead.name} team,\n\nI’ve put together a detailed review of ${lead.name} along with our visual Research & Audit Documentation attached to this email.\n\nBest regards,\n${settings.senderName || currentUser?.name || ''}`;

    if (chosenLinks.length && !/VERIFIED PAGES & LINKS REVIEWED:/i.test(baseBody)) {
      const linksSnippet = chosenLinks.slice(0, 5).map(l => `• ${l.category}: ${l.url}${l.note ? ` (${l.note})` : ''}`).join('\n');
      baseBody = `${baseBody.trim()}\n\nVERIFIED PAGES & LINKS REVIEWED:\n${linksSnippet}\n\n(Attached: Visual Research & Audit Dossier${bundledAttachments.length > 1 ? ` + ${bundledAttachments.length - 1} captured site image(s)` : ''})`;
    }

    compose(lead, null, null, {
      subject: baseSubj,
      body: baseBody,
      attachments: bundledAttachments,
      richProofDefault: true
    });
    report(`Prepared Gmail draft with ${bundledAttachments.length} attachment(s) (Research Document + captured pictures & links).`);
  } finally {
    if (triggerBtn && origLabel) {
      triggerBtn.disabled = false;
      triggerBtn.replaceChildren(...origLabel);
    }
  }
}

function renderResearchEvidenceSection(lead) {
  const { images, links, chosenImages, chosenLinks, selectedImgUrls, selectedLinkUrls } = getSelectedEvidenceForLead(lead);
  const wrap = create('section', '', 'evidence-dossier');

  const head = create('div', '', 'heading');
  head.style.margin = '0';
  const titleBox = create('div');
  const titleLine = create('div', '', 'actions');
  const hlBadge = create('span', '', 'pill');
  hlBadge.append(iconEl('sparkles', 12), document.createTextNode(`${chosenImages.length}/${images.length} Picture${images.length === 1 ? '' : 's'} · ${chosenLinks.length}/${links.length} Link${links.length === 1 ? '' : 's'} Selected`));
  titleLine.append(create('h3', 'Collected research & optional attachments'), hlBadge);
  titleBox.append(
    titleLine,
    create('p', 'These are captured sources and optional attachments. Selection controls what accompanies the email, not which facts the AI can see.', 'small')
  );

  const shareActs = create('div', '', 'actions');
  shareActs.append(
    btnWithIcon('copy', 'Copy Research Links & Proof', async () => {
      try {
        await navigator.clipboard.writeText(buildResearchEvidenceText(lead));
        report('Copied formatted research documentation & links to clipboard.');
      } catch {}
    }, 'btn-soft', 13),
    btnWithIcon('fileText', 'Download Evidence (.html)', () => {
      const { filename, htmlDoc } = makeResearchHtmlAttachment(lead);
      const url = URL.createObjectURL(new Blob([htmlDoc], { type: 'text/html;charset=utf-8' }));
      const a = create('a');
      a.href = url;
      a.download = filename;
      document.body.append(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      report(`Downloaded ${filename}.`);
    }, 'btn-soft', 13)
  );
  head.append(titleBox, shareActs);
  wrap.append(head);
  const sourceStatus=create('div','','dossier-evidence-source');
  sourceStatus.append(create('strong',lead.auditReport?'Evidence from the latest website review':'Saved lead evidence'),create('p',lead.auditReport?.auditedWebsite||lead.website||'No website captured','small'));
  if(lead.auditReport?.auditedAt||lead.serverMeta?.auditedAt)sourceStatus.append(create('small',new Date(lead.auditReport?.auditedAt||lead.serverMeta.auditedAt).toLocaleString()));
  if(lead.crawledPages?.length)sourceStatus.append(create('small',lead.crawledPages.length+' page(s) reviewed. Images are website assets, not necessarily screenshots.'));
  wrap.append(sourceStatus);

  // 1. Highlighted Scraped Copy & Deep Technical Signals Block
  if (lead.siteTitle || lead.metaDescription || lead.headings?.length || lead.techStack?.length || lead.redditMeta || lead.schemaTypes?.length || lead.ctaButtons?.length || lead.serverMeta) {
    const sigBlock = create('div', '', 'evidence-block');
    const h4 = create('h4');
    h4.append(iconEl('checkCircle', 14), document.createTextNode('Documented Positioning, Schema, CTAs & Server Telemetry'));
    const qGrid = create('div', '', 'evidence-quotes-grid');
    const addQuote = (lbl, val) => {
      if (!val) return;
      const qb = create('div', '', 'evidence-quote-box');
      qb.append(create('small', lbl), create('div', val));
      qGrid.append(qb);
    };
    if (lead.redditMeta) {
      addQuote(`Reddit Post (r/${lead.redditMeta.subreddit})`, `${lead.redditMeta.postTitle}${lead.redditMeta.budgetHint ? ` · ${lead.redditMeta.budgetHint}` : ''}`);
    }
    addQuote('Website <title>', lead.siteTitle);
    addQuote('Meta Description', lead.metaDescription || (lead.website ? (lead.signals?.hasMetaDescription === false ? 'Not detected in captured scan' : 'Not checked') : ''));
    if (lead.headings?.length) addQuote('H1 / H2 Headings', lead.headings.slice(0, 4).join(' · '));
    if (lead.ctaButtons?.length) addQuote('CTA Buttons Found', lead.ctaButtons.join(' · '));
    if (lead.website) addQuote('Schema.org JSON-LD', lead.schemaTypes?.length ? lead.schemaTypes.join(', ') : (lead.crawledPages?.length ? 'Not detected in captured scan' : 'Not checked'));
    if (lead.platform || lead.techStack?.length) {
      addQuote('Platform & Tech Stack', [lead.platform, ...(lead.techStack || [])].filter(Boolean).join(' · '));
    }
    if (lead.auditReport?.overallScore !== undefined || lead.serverMeta) {
      const sm = lead.serverMeta || {};
      const secFlags = [sm.hasHsts && 'HSTS', sm.hasCsp && 'CSP', sm.hasXFrameOptions && 'X-Frame'].filter(Boolean);
      addQuote(
        'HTTP & Security Telemetry',
        `${lead.auditReport?.overallScore !== undefined ? `${lead.auditReport.overallScore}/100 Health · ` : ''}${sm.ttfbMs || lead.auditReport?.ttfbMs ? `${sm.ttfbMs || lead.auditReport?.ttfbMs}ms TTFB · ` : ''}${secFlags.length ? `Headers: ${secFlags.join(', ')}` : 'Security header presence not fully verified'}`
      );
    }
    if (lead.blockingScriptUrls?.length) {
      addQuote('Render-Blocking <head> Scripts', `${lead.blockingScriptUrls.length} script(s): ${lead.blockingScriptUrls.map(u => u.split('/').pop()?.split('?')[0] || u).slice(0, 3).join(', ')}`);
    }
    sigBlock.append(h4, qGrid);
    wrap.append(sigBlock);
  }

  // 2. Selectable Highlighted Pictures & Visual Assets Block
  const picBlock = create('div', '', 'evidence-block');
  const picH4 = create('h4');
  picH4.append(iconEl('camera', 14), document.createTextNode(`Captured Pictures, Logos & Store Visuals (${images.length} — check up to 3 to attach as files)`));
  picBlock.append(picH4);
  if (images.length) {
    const mGrid = create('div', '', 'evidence-media-grid');
    for (const img of images) {
      const isSelected = selectedImgUrls.includes(img.url);
      const card = create('div', '', 'evidence-img-card' + (isSelected ? ' selected' : ''));
      const thumb = create('div', '', 'evidence-img-thumb' + (img.contain ? ' contain' : ''));
      const imgEl = create('img');
      imgEl.src = img.url;
      imgEl.alt = img.label;
      imgEl.loading = 'lazy';
      imgEl.onerror = () => { imgEl.hidden=true; thumb.append(create('span','Preview unavailable','small')); };
      const tag = create('span', img.label, 'evidence-img-tag' + (img.warn ? ' warn' : ''));
      thumb.append(imgEl, tag);

      const meta = create('div', '', 'evidence-img-meta');
      const selLabel = create('label', '', 'evidence-select-row');
      const selCb = create('input');
      selCb.type = 'checkbox';
      selCb.checked = isSelected;
      selCb.onchange = () => {
        const next = new Set(Array.isArray(lead.selectedProofImages) ? lead.selectedProofImages : selectedImgUrls);
        if (selCb.checked) {
          if (next.size >= 3) {
            selCb.checked = false;
            report('Select up to 3 pictures per email so attachments stay fast and lightweight.', true);
            return;
          }
          next.add(img.url);
        } else {
          next.delete(img.url);
        }
        lead.selectedProofImages = [...next];
        persist();
        renderBusinessPage();
      };
      selLabel.append(selCb, document.createTextNode('Attach to Email'));

      meta.append(selLabel, create('strong', img.label), create('small', img.sub || img.url));
      const acts = create('div', '', 'evidence-img-acts');
      const openLink = create('a', 'View ↗');
      openLink.href = img.url;
      openLink.target = '_blank';
      openLink.rel = 'noreferrer';
      const copyBtn = create('button', 'Copy Link');
      copyBtn.type = 'button';
      copyBtn.onclick = async () => {
        try { await navigator.clipboard.writeText(img.url); report('Copied image link to clipboard.'); } catch {}
      };
      acts.append(openLink, copyBtn);
      meta.append(acts);
      card.append(thumb, meta);
      mGrid.append(card);
    }
    picBlock.append(mGrid);
  } else {
    picBlock.append(create('p', lead.website ? 'No pictures captured yet. Review the website to look for available assets.' : 'No official website linked — no website images available.', 'small'));
  }
  wrap.append(picBlock);

  // 3. Selectable Highlighted Verified Links & Crawled Pages Block
  const linkBlock = create('div', '', 'evidence-block');
  const linkH4 = create('h4');
  linkH4.append(iconEl('globe', 14), document.createTextNode(`Captured links, crawled pages & contact sources (${links.length} — check to include in email)`));
  linkBlock.append(linkH4);
  if (links.length) {
    const lGrid = create('div', '', 'evidence-links-list');
    for (const l of links) {
      const isSelected = selectedLinkUrls.includes(l.url);
      const row = create('div', '', 'evidence-link-item' + (l.broken ? ' broken' : '') + (isSelected ? ' selected' : ''));
      const cb = create('input');
      cb.type = 'checkbox';
      cb.checked = isSelected;
      cb.title = 'Include this link in email proof';
      cb.style.cssText = 'width:15px;height:15px;margin:0;accent-color:var(--green);flex-shrink:0;cursor:pointer';
      cb.onchange = () => {
        const next = new Set(Array.isArray(lead.selectedProofLinks) ? lead.selectedProofLinks : selectedLinkUrls);
        if (cb.checked) next.add(l.url);
        else next.delete(l.url);
        lead.selectedProofLinks = [...next];
        persist();
        renderBusinessPage();
      };

      const main = create('div', '', 'evidence-link-main');
      const catSpan = create('span', `${l.category}${l.note ? ` · ${l.note}` : ''}`);
      const a = create('a', l.url.replace(/^https?:\/\/(www\.)?/, ''));
      a.href = l.url;
      a.target = '_blank';
      a.rel = 'noreferrer';
      a.title = l.url;
      main.append(catSpan, a);

      const cp = create('button', '', 'icon-ghost');
      cp.type = 'button';
      cp.title = 'Copy URL';
      cp.append(iconEl('copy', 13));
      cp.onclick = async () => {
        try { await navigator.clipboard.writeText(l.url); report(`Copied ${l.url}`); } catch {}
      };
      row.append(cb, main, cp);
      lGrid.append(row);
    }
    linkBlock.append(lGrid);
  } else {
    linkBlock.append(create('p', 'No external links recorded for this lead yet.', 'small'));
  }
  wrap.append(linkBlock);

  return wrap;
}

function getPersonaSettingsPayload() {
  return {
    persona: settings.persona || 'web_dev',
    addedTools: Array.isArray(settings.addedTools) ? settings.addedTools : [],
    senderName: settings.senderName || '',
    senderCompany: settings.senderCompany || '',
    senderService: settings.senderService || ''
  };
}

function isSolutionPackStale(pack, activePersona, activeAddedTools = []) {
  if (!pack || pack.personaId !== activePersona?.id) return true;
  const packTools = Array.isArray(pack.addedTools) ? [...pack.addedTools].sort().join(',') : '';
  const curTools = Array.isArray(activeAddedTools) ? [...activeAddedTools].sort().join(',') : '';
  return packTools !== curTools;
}

function switchActivePersona(newPersonaId, { keepAddedTools = false, silent = false } = {}) {
  const chosen = getPersonaConfig(newPersonaId);
  settings.persona = chosen.id;
  if (!keepAddedTools) {
    // By default, switching persona turns OFF non-persona added tools so the pitch stays 100% focused
    settings.addedTools = [];
  } else {
    settings.addedTools = getActivePersonaModules(settings, getUserTierLevel()).addedTools;
  }
  const headerSel = $('#header-persona-select');
  if (headerSel && headerSel.value !== chosen.id) headerSel.value = chosen.id;
  persist();
  if (!silent) {
    report(`Switched active persona to "${chosen.title}". Non-persona added tools are turned off by default (enable extras in Settings if needed).`);
  }
}

function buildPersonaAndAddedToolsCard(onChanged) {
  const tierLevel = getUserTierLevel();
  const activeTier = getActiveTier();
  const { persona, addedTools, availableExtraModules, maxAddedTools } = getCurrentPersonaState();

  const wrap = create('article', '', 'surface card-pad');
  const head = create('div', '', 'setting-card-head');
  const titleWrap = create('div', '', 'setting-card-title');
  const ico = create('div', '', 'setting-ico');
  ico.append(iconEl(persona.icon || 'sparkles', 19));
  const txt = create('div');
  txt.append(
    create('h2', 'Outreach Persona & Added Pitch Tools'),
    create('p', 'Choose your primary role so AI pitches, website audits, and 4-phase solution packs only include data relevant to your craft.')
  );
  titleWrap.append(ico, txt);
  const lensPill = create('span', '', 'pill');
  lensPill.append(iconEl('check', 12), document.createTextNode(`${persona.label}${addedTools.length ? ` + ${addedTools.length} Added` : ''}`));
  head.append(titleWrap, lensPill);
  wrap.append(head);

  // 1. 6 Persona Cards
  const pGrid = create('div', '', 'persona-grid');
  for (const p of PERSONA_CATALOG) {
    const isActive = p.id === persona.id;
    const card = create('div', '', 'persona-card' + (isActive ? ' active' : ''));
    const cHead = create('div', '', 'persona-card-head');
    const cTitle = create('div', '', 'persona-card-title');
    cTitle.append(iconEl(p.icon || 'sparkles', 16), document.createTextNode(p.label));
    cHead.append(cTitle);
    if (isActive) cHead.append(create('span', 'Active', 'pill'));
    const coreNames = p.coreModules.map(k => PERSONA_TOOL_MODULES[k]?.shortLabel).filter(Boolean).join(' + ');
    card.append(
      cHead,
      create('p', p.tagline),
      create('small', `Core Default: ${coreNames}`, 'small')
    );
    card.onclick = () => {
      switchActivePersona(p.id, { keepAddedTools: false });
      if (onChanged) onChanged();
    };
    pGrid.append(card);
  }
  wrap.append(pGrid);

  // 2. Added Tools Checkboxes (Turned OFF by default, tier-limited: Basic=0, Silver=1, Gold=2, Premium/Diamond=All)
  const toolsBox = create('div', '', 'added-tools-box');
  const tHead = create('div', '', 'heading');
  tHead.style.margin = '0';
  const tCopy = create('div');
  tCopy.append(
    create('strong', `Added Tools for ${persona.title} (Optional Checkboxes — Off by Default)`),
    create('p', 'Check extra modules only if you want Job Hunta to include them as added tools in your audits, AI pitches, and solution packs.', 'small')
  );
  let allowanceText = '';
  if (tierLevel === 1) allowanceText = 'Basic Plan: 0 Added Tools (Upgrade to Silver for +1, Gold for +2)';
  else if (tierLevel === 2) allowanceText = `Silver Plan: ${addedTools.length} / 1 Added Tool Checked`;
  else if (tierLevel === 3) allowanceText = `Gold Plan: ${addedTools.length} / 2 Added Tools Checked`;
  else allowanceText = `${activeTier.displayLabel}: ${addedTools.length} / ${availableExtraModules.length} Checked (All Unlocked · Off by Default)`;

  const allowancePill = create('span', allowanceText, tierLevel === 1 ? 'pill wait' : 'pill neutral');
  tHead.append(tCopy, allowancePill);
  toolsBox.append(tHead);

  const cbGrid = create('div', '', 'added-tools-grid');
  for (const mod of availableExtraModules) {
    const isChecked = addedTools.includes(mod.key);
    const isLockedByTier = !isChecked && addedTools.length >= maxAddedTools;
    const lbl = create('label', '', 'tool-checkbox-card' + (isChecked ? ' checked' : '') + (isLockedByTier ? ' locked' : ''));
    const cb = create('input');
    cb.type = 'checkbox';
    cb.checked = isChecked;
    cb.onchange = () => {
      if (cb.checked) {
        if (tierLevel === 1) {
          cb.checked = false;
          requireTier(2, 'Added Persona Tools (+1 Extra Tool on Silver)', 'Basic plans include your core Persona signals only. Upgrade to Silver (Starter) to check 1 extra tool, Gold (Pro) to check 2, or Premium/Diamond for unlimited added tools.');
          return;
        }
        if (tierLevel === 2 && addedTools.length >= 1) {
          cb.checked = false;
          requireTier(3, '2 Added Persona Tools (Gold / Pro)', 'Silver (Starter) lets you check 1 extra Added Tool. Upgrade to Gold (Pro) to check up to 2 extra tools, or Premium/Diamond to check any combination.');
          return;
        }
        if (tierLevel === 3 && addedTools.length >= 2) {
          cb.checked = false;
          requireTier(4, 'Unlimited Added Persona Tools (Premium / Agency & Diamond)', 'Gold (Pro) lets you check up to 2 extra Added Tools. Upgrade to Premium (Agency) or Diamond to check any or all extra tools.');
          return;
        }
        settings.addedTools = [...new Set([...addedTools, mod.key])];
      } else {
        settings.addedTools = addedTools.filter(k => k !== mod.key);
      }
      persist();
      if (onChanged) onChanged();
      report(
        cb.checked
          ? `Enabled "${mod.shortLabel}" as an added tool for your ${persona.label} persona.`
          : `Turned off "${mod.shortLabel}" added tool.`
      );
    };

    const copy = create('div', '', 'tool-checkbox-copy');
    const titleSuffix = tierLevel === 1
      ? ' [Starter+]'
      : (isLockedByTier && tierLevel === 2)
        ? ' [Pro+ for 2nd Tool]'
        : (isLockedByTier && tierLevel === 3)
          ? ' [Agency+ for 3+ Tools]'
          : '';
    copy.append(
      create('strong', mod.label + titleSuffix),
      create('small', mod.description)
    );
    lbl.append(cb, copy);
    cbGrid.append(lbl);
  }
  toolsBox.append(cbGrid);
  wrap.append(toolsBox);
  return wrap;
}

const avatarColors = ['#0f4c81', '#059669', '#7c3aed', '#b45309', '#be185d', '#0369a1'];
function getInitials(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}
function getAvatarColor(name = '') {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0;
  return avatarColors[Math.abs(hash) % avatarColors.length];
}
function normalizeBusinessImageUrl(value) {
  const raw = String(value || '').trim();
  if (!/^https?:\/\//i.test(raw)) return '';
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    if (url.protocol === 'http:') {
      url.protocol = 'https:';
    }
    return url.href;
  } catch {
    return '';
  }
}
const FAILED_AVATAR_CACHE_KEY = 'jobhunta.failedAvatars';
const MAX_FAILED_AVATARS = 300;
const failedAvatarUrls = new Set();
try {
  const saved = JSON.parse(sessionStorage.getItem(FAILED_AVATAR_CACHE_KEY) || '[]');
  if (Array.isArray(saved)) {
    for (const item of saved.slice(-MAX_FAILED_AVATARS)) {
      if (typeof item === 'string' && item) failedAvatarUrls.add(item);
    }
  }
} catch {}

function markAvatarFailed(src) {
  if (!src) return;
  failedAvatarUrls.add(src);
  while (failedAvatarUrls.size > MAX_FAILED_AVATARS) {
    const oldest = failedAvatarUrls.values().next().value;
    failedAvatarUrls.delete(oldest);
  }
  try {
    sessionStorage.setItem(FAILED_AVATAR_CACHE_KEY, JSON.stringify([...failedAvatarUrls]));
  } catch {}
}

function isPublicFaviconHost(host = '') {
  const clean = String(host || '').trim().toLowerCase();
  if (!clean || !clean.includes('.')) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(clean) || clean.includes(':')) return false;
  if (/(^|\.)(localhost|local|internal|invalid|test|example)$/i.test(clean)) return false;
  return true;
}

function resolveLeadLogoUrl(leadOrName) {
  if (!leadOrName || typeof leadOrName !== 'object') return '';
  const logoUrl = normalizeBusinessImageUrl(leadOrName.logoUrl);
  if (logoUrl && !failedAvatarUrls.has(logoUrl)) return logoUrl;
  const imageUrl = normalizeBusinessImageUrl(leadOrName.imageUrl);
  if (imageUrl && !failedAvatarUrls.has(imageUrl)) return imageUrl;
  if (leadOrName.website) {
    try {
      const host = new URL(leadOrName.website).hostname.toLowerCase();
      if (isPublicFaviconHost(host)) {
        const faviconUrl = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`;
        if (!failedAvatarUrls.has(faviconUrl)) return faviconUrl;
      }
    } catch {}
  }
  return '';
}

function makeAvatar(nameOrLead, large = false) {
  const isObj = Boolean(nameOrLead && typeof nameOrLead === 'object');
  const displayName = isObj ? (nameOrLead.name || 'Business') : String(nameOrLead || '?');
  const logoSrc = isObj ? resolveLeadLogoUrl(nameOrLead) : '';
  const el = create('div', '', 'biz-avatar' + (large ? ' lg' : ''));
  let fellBack = false;
  const applyFallback = (failedSrc = '') => {
    if (failedSrc) markAvatarFailed(failedSrc);
    if (fellBack) return;
    fellBack = true;
    el.classList.remove('has-logo');
    el.style.background = getAvatarColor(displayName);
    el.replaceChildren(document.createTextNode(getInitials(displayName)));
  };
  if (logoSrc) {
    el.classList.add('has-logo');
    const img = create('img');
    img.alt = displayName;
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.onerror = () => applyFallback(logoSrc);
    img.onload = () => {
      if (img.naturalWidth < 12 || img.naturalHeight < 12) applyFallback(logoSrc);
    };
    img.src = logoSrc;
    el.append(img);
    if (img.complete && img.naturalWidth === 0) applyFallback(logoSrc);
    return el;
  }
  applyFallback();
  return el;
}

function create(tag, value, className) {
  const element = document.createElement(tag);
  if (value) element.textContent = value;
  if (className) element.className = className;
  return element;
}

function button(label, handler, variant = '') {
  const className = variant === true ? 'secondary' : variant;
  const element = create('button', label, className);
  element.type = 'button';
  element.onclick = handler;
  return element;
}

function btnWithIcon(iconName, label, handler, variant = '', iconSize = 15) {
  const className = variant === true ? 'secondary' : variant;
  const element = create('button', '', className);
  element.type = 'button';
  element.append(iconEl(iconName, iconSize), document.createTextNode(label));
  element.onclick = handler;
  return element;
}

function renderPagination(container, currentPage, totalPages, totalItems, onPageChange) {
  if (!container) return;
  if (totalPages <= 1) {
    container.hidden = true;
    return;
  }
  container.hidden = false;
  const nums = create('div', '', 'page-nums');
  const prev = create('button', '', 'page-num-btn');
  prev.type = 'button';
  prev.setAttribute('aria-label', 'Previous page');
  prev.disabled = currentPage <= 1;
  prev.append(iconEl('chevronLeft', 15));
  prev.onclick = () => onPageChange(currentPage - 1);
  nums.append(prev);

  const pages = [];
  if (totalPages <= 7) {
    for (let i = 1; i <= totalPages; i++) pages.push(i);
  } else {
    pages.push(1);
    if (currentPage > 3) pages.push('…');
    const start = Math.max(2, currentPage - 1);
    const end = Math.min(totalPages - 1, currentPage + 1);
    for (let i = start; i <= end; i++) pages.push(i);
    if (currentPage < totalPages - 2) pages.push('…');
    pages.push(totalPages);
  }
  for (const p of pages) {
    if (p === '…') {
      nums.append(create('span', '…', 'small'));
    } else {
      const b = create('button', String(p), 'page-num-btn' + (p === currentPage ? ' active' : ''));
      b.type = 'button';
      b.onclick = () => onPageChange(p);
      nums.append(b);
    }
  }

  const next = create('button', '', 'page-num-btn');
  next.type = 'button';
  next.setAttribute('aria-label', 'Next page');
  next.disabled = currentPage >= totalPages;
  next.append(iconEl('chevronRight', 15));
  next.onclick = () => onPageChange(currentPage + 1);
  nums.append(next);

  container.replaceChildren(nums);
}

async function api(path, payload) {
  const gmailToken = getGmailAccessToken();
  const headers = {};
  if (gmailToken) headers.Authorization = `Bearer ${gmailToken}`;
  if (payload !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(path, payload === undefined
    ? (gmailToken ? { headers } : undefined)
    : { method: 'POST', headers, body: JSON.stringify(payload) });
  const text = await response.text();
  if (response.status === 413) {
    throw new Error('This workspace save is larger than the server limit (4 MB). Remove unusually large images or research attachments, then try again.');
  }
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    reportAppError('api', `Invalid JSON response (HTTP ${response.status})`, {
      severity: response.status >= 500 ? 'critical' : 'error',
      status: response.status,
      route: path,
      method: payload === undefined ? 'GET' : 'POST',
      force: true
    });
    const parseErr = new Error(sanitizeUserErrorMessage(`Server returned an invalid response (HTTP ${response.status}).`, response.status || 500));
    parseErr.status = response.status;
    throw parseErr;
  }
  if (path === '/api/enrich' && response.ok && data?.websiteScanStatus === 'unavailable') {
    const scanError = new Error(data.websiteScanError || 'Could not reach the business website.');
    scanError.code = 'EXTERNAL_SITE_UNREACHABLE';
    throw scanError;
  }
  if (!response.ok) {
    const rawErrMsg = data.error || 'Request failed.';
    if (response.status >= 500 || /SESSION_SECRET|CRON_SECRET|QStash|Supabase/i.test(rawErrMsg)) {
      reportAppError('api', rawErrMsg, {
        severity: response.status >= 500 ? 'critical' : 'error',
        status: response.status,
        route: path,
        method: payload === undefined ? 'GET' : 'POST',
        force: true
      });
    }
    const errMsg = sanitizeUserErrorMessage(rawErrMsg, response.status);
    if (response.status === 401 && gmailToken && /gmail|mailbox/i.test(rawErrMsg)) {
      forgetGmailTokenOnly();
      if (account) account.mailbox = null;
      renderAccount();
    }
    if (response.status === 429 || /limit|quota/i.test(rawErrMsg)) {
      pushNotification({
        icon: 'barChart',
        tone: 'warn',
        title: 'Daily quota limit reached',
        sub: errMsg,
        targetHash: '#profile'
      });
    }
    const apiErr = new Error(errMsg);
    apiErr.status = response.status;
    const retryAfterHeader = response.headers.get('retry-after');
    if (retryAfterHeader) {
      const retrySec = Number(retryAfterHeader);
      if (Number.isFinite(retrySec) && retrySec > 0) {
        apiErr.retryAfterMs = Math.min(retrySec * 1000, 120000);
      }
    }
    throw apiErr;
  }
  return data;
}

let noticePage = '';
function report(message = '', error = false) {
  noticePage = message ? (location.hash.slice(1) || 'dashboard') : '';
  const notice = $('#notice');
  notice.textContent = message;
  notice.hidden = !message;
  notice.classList.toggle('error', error);
}

function empty(iconName, title, description) {
  const box = create('div', '', 'surface empty');
  const mark = create('div', '', 'empty-ico');
  mark.setAttribute('aria-hidden', 'true');
  mark.append(iconEl(iconName || 'search', 22));
  box.append(mark, create('h3', title), create('p', description));
  return box;
}

function loadingSkeleton(label = 'Loading content', rows = 3) {
  const list = create('div', '', 'async-skeleton-list');
  list.setAttribute('role', 'status');
  list.setAttribute('aria-label', label);
  for (let index = 0; index < rows; index += 1) {
    const card = create('div', '', 'async-skeleton-card');
    card.setAttribute('aria-hidden', 'true');
    const icon = create('span', '', 'async-skeleton-icon');
    const lines = create('span', '', 'async-skeleton-lines');
    lines.append(create('span', '', 'async-skeleton-line is-wide'), create('span', '', 'async-skeleton-line'));
    card.append(icon, lines);
    list.append(card);
  }
  return list;
}

let workspaceWrite = Promise.resolve();
let workspaceSyncBaseline = { userId: '', leads: new Map() };

function snapshotLead(lead) {
  return JSON.stringify(lead);
}

function setWorkspaceSyncBaseline(userId, sourceLeads = []) {
  workspaceSyncBaseline = {
    userId: String(userId || ''),
    leads: new Map((Array.isArray(sourceLeads) ? sourceLeads : [])
      .filter(lead => lead?.id)
      .map(lead => [String(lead.id), snapshotLead(lead)]))
  };
}

function markLeadSynced(lead) {
  if (currentUser?.id && workspaceSyncBaseline.userId === currentUser.id && lead?.id) {
    workspaceSyncBaseline.leads.set(String(lead.id), snapshotLead(lead));
  }
}

function chunkLeadSyncItems(items, maxBytes = 2 * 1024 * 1024) {
  const chunks = [];
  let chunk = [];
  let chunkBytes = 32;
  const encoder = new TextEncoder();
  for (const item of items) {
    const bytes = encoder.encode(JSON.stringify(item)).byteLength + 1;
    if (bytes + 32 > maxBytes) throw new Error(`A saved business exceeds the ${Math.round(maxBytes / 1024 / 1024)} MB sync limit. Remove unusually large attachments from that lead and retry.`);
    if (chunk.length && (chunk.length >= 40 || chunkBytes + bytes > maxBytes)) {
      chunks.push(chunk);
      chunk = [];
      chunkBytes = 32;
    }
    chunk.push(item);
    chunkBytes += bytes;
  }
  if (chunk.length) chunks.push(chunk);
  return chunks;
}

function syncWorkspaceToServer() {
  if (!currentUser?.id) return;
  const userId = currentUser.id;
  const snapshot = JSON.parse(JSON.stringify({ userId, leads, settings }));
  const request = workspaceWrite.then(() => {
    const assertOwner = () => {
      if (currentUser?.id !== userId) throw new Error('Workspace changed before saving.');
    };
    assertOwner();
    if (workspaceSyncBaseline.userId !== userId) setWorkspaceSyncBaseline(userId, []);
    const baseline = workspaceSyncBaseline.leads;
    return api('/api/workspace', { userId, settings: snapshot.settings }).then(async () => {
      assertOwner();
      const currentById = new Map(snapshot.leads.filter(lead => lead?.id).map(lead => [String(lead.id), lead]));
      const updates = [...currentById.entries()]
        .filter(([id, lead]) => baseline.get(id) !== snapshotLead(lead))
        .map(([, lead]) => lead);
      const removedIds = [...baseline.keys()].filter(id => !currentById.has(id));
      for (const batch of chunkLeadSyncItems(updates)) {
        assertOwner();
        const result = await api('/api/leads/sync', { userId, leads: batch });
        if (Number(result.updated) !== batch.length) throw new Error(`Supabase saved ${Number(result.updated) || 0} of ${batch.length} changed businesses.`);
        for (const lead of batch) baseline.set(String(lead.id), snapshotLead(lead));
      }
      for (let index = 0; index < removedIds.length; index += 40) {
        assertOwner();
        const batch = removedIds.slice(index, index + 40);
        const result = await api('/api/leads/sync', { userId, removedIds: batch });
        if (Number(result.removed) !== batch.length) throw new Error(`Supabase removed ${Number(result.removed) || 0} of ${batch.length} deleted businesses.`);
        for (const id of batch) baseline.delete(id);
      }
      return { ok: true };
    });
  });
  workspaceWrite = request.catch(() => {});
  return request;
}

function persist({ syncWorkspace = true } = {}) {
  let savePromise = Promise.resolve();
  if (currentUser?.id) {
    const cacheResult = writeLocalLeadCache(currentUser.id, leads);
    notifyLocalLeadCacheFallback(cacheResult);
    try { localStorage.setItem(userSettingsKey(currentUser.id), JSON.stringify(settings)); } catch {}
    if (syncWorkspace) savePromise = syncWorkspaceToServer();
  }
  updateHeaderBadges();
  renderDashboard();
  renderLeads();
  renderInbox();
  renderBroadcast();
  renderProfile();
  renderSettings();
  if (activeBusinessId && location.hash === '#business') renderBusinessPage();
  return savePromise;
}

const leadEnrichmentSyncFields = [
  'email', 'emails', 'emailSources', 'emailResearch', 'emailStatus', 'mxValid', 'mxHost', 'phone', 'phoneSource', 'contactPage',
  'contactFormSource', 'logoUrl', 'ogImage', 'siteImages', 'keyLinks', 'schemaTypes', 'ctaButtons', 'robotsTxtUrl', 'sitemapXmlUrl', 'roleTitle', 'headings', 'signals',
  'blockingScriptUrls', 'serverMeta', 'crawledPages', 'robotsTxtOk', 'sitemapXmlOk', 'brokenLinks', 'brokenAssets',
  'channelMeta', 'discoveredUrl', 'mainWebpage', 'rootDomain', 'pageRelation', 'websiteHierarchy', 'parentHomepageInspected', 'mainWebsiteResolved', 'mainWebsiteResolution', 'hostedLandingPageUrl', 'suggestedMainWebsite', 'platformLinkEvidence', 'emailVerification', 'emailVerificationCheckedAt',
  'isEcommerceSite', 'ecommerceRootAction', 'rootWebsiteCombed', 'rootFooterCombed', 'rootContactCombed',
  'scanned', 'siteTitle', 'metaDescription', 'aboutSummary', 'platform', 'techStack', 'shopifyMeta',
  'shopifyProducts', 'facebook', 'instagram', 'twitter', 'linkedin', 'youtube', 'tiktok', 'socials', 'auditReport',
  'platformEvidence', 'platformConfidence', 'detectedPlatforms', 'platformsByCategory', 'ecommercePlatform',
  'emailMarketingCrm', 'newsletterPlatform', 'landingPagePlatform', 'detectedLandingPages', 'detectedNewsletterPages',
  'pageTypes', 'forms', 'verificationStatus'
];

async function persistLeadEnrichment(items = []) {
  const userId = currentUser?.id;
  if (!userId) return 0;
  const updates = items.filter(item => item?.id && leads.includes(item)).map(item => ({
    id: String(item.id),
    lead: {
      id: String(item.id), name: item.name || '', industry: item.industry || '', city: item.city || '',
      address: item.address || '', email: item.email || '', phone: item.phone || '', website: item.website || '',
      source: item.source || '', platform: item.platform || '', rating: item.rating || '',
      openHours: item.openHours || '', searchRank: item.searchRank ?? null, classification: item.classification || '',
      due: item.due || '', about: item.about || '', folder: item.folder || '', savedAt: item.savedAt || Date.now(),
      notes: typeof item.notes === 'string' ? item.notes.slice(0, 10000) : '',
      threads: Array.isArray(item.threads) ? item.threads.slice(0, 100) : []
    },
    enrichment: Object.fromEntries(leadEnrichmentSyncFields
      .filter(key => item[key] !== undefined)
      .map(key => [key, item[key]]))
  })).filter(item => Object.keys(item.enrichment).length);
  for (let index = 0; index < updates.length; index += 5) {
    if (currentUser?.id !== userId) throw new Error('Workspace changed before saving.');
    const batch = updates.slice(index, index + 5);
    const result = await api('/api/leads/enrichment', { userId, leads: batch });
    if (currentUser?.id !== userId) throw new Error('Workspace changed before saving.');
    if (Number(result.updated) !== batch.length) {
      throw new Error(`Supabase saved ${Number(result.updated) || 0} of ${batch.length} enriched businesses. Please retry the remaining leads.`);
    }
    for (const item of batch) {
      const lead = items.find(candidate => String(candidate?.id) === item.id);
      if (lead) markLeadSynced(lead);
    }
  }
  return updates.length;
}

function mergeCachedLeadEnrichment(serverLead, cachedLead) {
  if (!serverLead || !cachedLead || typeof serverLead !== 'object' || typeof cachedLead !== 'object') return serverLead;
  const fields = [
    'email', 'phone', 'emailStatus', 'mxValid', 'mxHost', 'emailSources', 'emails', 'emailResearch', 'logoUrl', 'ogImage',
    'siteImages', 'keyLinks', 'schemaTypes', 'ctaButtons', 'blockingScriptUrls', 'serverMeta', 'crawledPages', 'robotsTxtUrl', 'sitemapXmlUrl', 'roleTitle', 'headings',
    'scanned', 'robotsTxtOk', 'sitemapXmlOk', 'brokenLinks', 'brokenAssets', 'channelMeta', 'discoveredUrl',
    'mainWebpage', 'rootDomain', 'pageRelation', 'websiteHierarchy', 'parentHomepageInspected', 'mainWebsiteResolved', 'mainWebsiteResolution', 'hostedLandingPageUrl', 'suggestedMainWebsite', 'platformLinkEvidence', 'emailVerification', 'emailVerificationCheckedAt',
    'isEcommerceSite', 'ecommerceRootAction', 'rootWebsiteCombed', 'rootFooterCombed', 'rootContactCombed', 'platform',
    'techStack', 'shopifyMeta', 'shopifyProducts', 'contactPage', 'contactFormSource', 'phoneSource', 'aboutSummary',
    'siteTitle', 'metaDescription', 'socials', 'facebook', 'instagram', 'twitter', 'linkedin', 'youtube', 'tiktok',
    'platformEvidence', 'platformConfidence', 'detectedPlatforms', 'platformsByCategory', 'ecommercePlatform',
    'emailMarketingCrm', 'newsletterPlatform', 'landingPagePlatform', 'detectedLandingPages', 'detectedNewsletterPages',
    'pageTypes', 'forms', 'verificationStatus', 'signals', 'auditReport'
  ];
  const cachedIsNewer = Boolean(cachedLead.scanned && !serverLead.scanned);
  for (const key of fields) {
    const cachedValue = cachedLead[key];
    if (cachedValue === undefined || cachedValue === null || cachedValue === '') continue;
    const serverValue = serverLead[key];
    if (Array.isArray(cachedValue)) {
      if (!Array.isArray(serverValue) || !serverValue.length) serverLead[key] = cachedValue;
      else if (key === 'emails' || key === 'techStack' || key === 'crawledPages') serverLead[key] = [...new Set([...serverValue, ...cachedValue])];
    } else if (cachedValue && typeof cachedValue === 'object') {
      if (!serverValue || typeof serverValue !== 'object' || !Object.keys(serverValue).length) serverLead[key] = cachedValue;
      else if (key === 'emailSources' || key === 'socials') serverLead[key] = { ...cachedValue, ...serverValue };
    } else if (cachedIsNewer || serverValue === undefined || serverValue === null || serverValue === '') {
      serverLead[key] = cachedValue;
    }
  }
  return serverLead;
}

const norm = value => (value || '').trim().toLowerCase();
function duplicate(item, exclude) {
  return leads.find(lead => lead.id !== exclude && (lead.id === item.id || (
    norm(lead.name) === norm(item.name) &&
    ((norm(lead.city) === norm(item.city) && (!lead.address || !item.address || norm(lead.address) === norm(item.address))) ||
      (item.email && norm(lead.email) === norm(item.email)) ||
      (item.address && norm(lead.address) === norm(item.address)))
  )));
}

function blocked(email) {
  return leads.some(lead => (lead.suppressed || []).includes(norm(email)));
}

function website(url, label) {
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) return '';
    const link = create('a', label);
    link.href = parsed.href;
    link.target = '_blank';
    link.rel = 'noreferrer';
    link.onclick = e => e.stopPropagation();
    return link;
  } catch { return ''; }
}

function socialLinks(item) {
  return [
    website(item.facebook, 'Facebook'),
    website(item.instagram, 'Instagram'),
    website(item.twitter, 'X/Twitter'),
    website(item.linkedin, 'LinkedIn'),
    website(item.youtube, 'YouTube'),
    website(item.tiktok, 'TikTok')
  ].filter(Boolean);
}

function leadStatus(lead) {
  if (['unsubscribe', 'bounced'].includes(lead.classification)) return statusNames[lead.classification];
  if (lead.due && lead.due <= new Date().toLocaleDateString('en-CA')) return 'Follow-up due';
  if (lead.classification && statusNames[lead.classification]) return statusNames[lead.classification];
  if (lead.replied) return 'Replied';
  if ((lead.threads || []).length) return 'Contacted';
  return lead.email ? 'New' : 'Needs email';
}

function statusPillClass(status) {
  if (status === 'Needs email' || status === 'Follow-up due' || status === 'Out of office') return 'pill wait';
  if (status === 'Declined' || status === 'Unsubscribed' || status === 'Bounced') return 'pill warn';
  return 'pill';
}

async function resizeAvatarImageFile(file) {
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(file);
  });
  const img = await new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error('Invalid image file.'));
    i.src = dataUrl;
  });
  // Center-crop to a crisp 256x256 square JPEG so it syncs fast to Supabase & localStorage
  const size = 256;
  const side = Math.min(img.width, img.height);
  const sx = Math.floor((img.width - side) / 2);
  const sy = Math.floor((img.height - side) / 2);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
  return canvas.toDataURL('image/jpeg', 0.85);
}

function triggerProfilePhotoUpload() {
  const input = create('input');
  input.type = 'file';
  input.accept = 'image/png,image/jpeg,image/webp,image/gif';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      report('Please choose a valid image file (JPG, PNG, or WebP).', true);
      return;
    }
    try {
      const croppedUrl = await resizeAvatarImageFile(file);
      settings.avatarUrl = croppedUrl;
      persist();
      report('Profile picture updated and synced to your workspace.');
    } catch (err) {
      report(err.message || 'Could not process profile picture.', true);
    }
  };
  input.click();
}

function renderUserAvatarVisual(containerEl, fallbackText) {
  if (settings.avatarUrl) {
    const img = create('img');
    img.src = settings.avatarUrl;
    img.alt = currentUser?.name || 'Profile picture';
    img.onerror = () => { containerEl.textContent = fallbackText; };
    containerEl.replaceChildren(img);
  } else {
    containerEl.textContent = fallbackText;
  }
}

function updateHeaderBadges() {
  const navCount = $('#nav-leads-count');
  if (navCount) {
    navCount.textContent = String(leads.length);
    navCount.hidden = leads.length === 0;
  }
  const convCount = getInboxGroups().length;
  const navInbox = $('#nav-inbox-count');
  if (navInbox) {
    navInbox.textContent = String(convCount);
    navInbox.hidden = convCount === 0;
  }
  const notifications = buildNotifications();
  const unreadCount = notifications.filter(n => n.unread).length;
  const badgeCount = unreadCount || notifications.length;
  const bellDot = $('#bell-dot');
  if (bellDot) {
    bellDot.hidden = badgeCount === 0;
    bellDot.textContent = badgeCount > 9 ? '9+' : String(badgeCount);
  }
  if (!$('#notif-popover')?.hidden) renderNotificationsPopover();

  const avatarBtn = $('#header-avatar-btn');
  if (avatarBtn && currentUser) {
    renderUserAvatarVisual(avatarBtn, getInitials(currentUser.name || currentUser.email));
  }
  const sidebarUser = $('#sidebar-user');
  if (sidebarUser && currentUser) {
    if (settings.avatarUrl) {
      const img = create('img', '', 'sidebar-user-avatar');
      img.src = settings.avatarUrl;
      img.alt = currentUser.name || 'User';
      sidebarUser.replaceChildren(img, document.createTextNode(currentUser.name || currentUser.email));
    } else {
      sidebarUser.replaceChildren(create('i'), document.createTextNode(' ' + (currentUser.name || currentUser.email)));
    }
  }
  const activeTier = getActiveTier();
  const tierLabel = activeTier.displayLabel;
  const planTitle = $('#sidebar-plan-title');
  const planSub = $('#sidebar-plan-sub');
  const planCta = document.querySelector('#sidebar-plan-card .plan-cta');
  if (planTitle) {
    planTitle.replaceChildren(
      planBadgeEl(activeTier.key, 30),
      document.createTextNode(activeTier.key === 'diamond' ? 'Diamond Plan Active' : `${tierLabel} Plan`)
    );
    planTitle.style.cssText = 'display:flex;align-items:center;gap:8px';
  }
  if (planSub) {
    planSub.textContent = activeTier.key === 'diamond'
      ? 'Unlimited searches, leads & outreach'
      : `${activeTier.searches} searches · ${activeTier.leads} leads · ${activeTier.emails} emails/day`;
  }
  if (planCta) planCta.textContent = activeTier.key === 'diamond' ? 'View Usage & Plan' : 'Upgrade Plan';

  const rankModeSelect = $('#rank-mode');
  if (rankModeSelect) {
    const lowOpt = rankModeSelect.querySelector('option[value="low"]');
    const shopOpt = rankModeSelect.querySelector('option[value="shopify"]');
    if (lowOpt) lowOpt.textContent = activeTier.level < 2 ? 'Low-Ranked (Pages 3–8) [Starter+]' : 'Low-Ranked (Pages 3–8)';
    if (shopOpt) shopOpt.textContent = activeTier.level < 3 ? 'Low-Ranked Shopify Stores [Pro+]' : 'Low-Ranked Shopify Stores';
  }
  const headerPersonaSel = $('#header-persona-select');
  if (headerPersonaSel) {
    const curP = getPersonaConfig(settings.persona).id;
    if (headerPersonaSel.value !== curP) headerPersonaSel.value = curP;
  }
  const oppSelect = $('#filter-opportunity');
  if (oppSelect) {
    const pOpt = oppSelect.querySelector('option[value="persona-match"]');
    if (pOpt) {
      const { persona, addedTools } = getCurrentPersonaState();
      pOpt.textContent = `Best Matches for ${persona.label}${addedTools.length ? ` (+${addedTools.length} Tool${addedTools.length === 1 ? '' : 's'})` : ''}`;
    }
  }
}

function applyEnrichmentToItem(item, found) {
  if (found.email && !item.email) item.email = found.email;
  if (found.phone && !item.phone) item.phone = found.phone;
  if (Array.isArray(found.emails) && found.emails.length) {
    item.emails = [...new Set([...(item.emails || []), ...found.emails])];
  }
  for (const fieldName of ['logoUrl', 'ogImage', 'contactPage', 'contactFormSource', 'phoneSource', 'robotsTxtUrl', 'sitemapXmlUrl', 'facebook', 'instagram', 'twitter', 'linkedin', 'youtube', 'tiktok', 'siteTitle', 'metaDescription', 'aboutSummary', 'platform', 'roleTitle']) {
    if (found[fieldName] && !item[fieldName]) item[fieldName] = found[fieldName];
  }
  if (found.emailVerification) item.emailVerification={...(item.emailVerification||{}),...found.emailVerification};
  if (found.emailVerificationCheckedAt)item.emailVerificationCheckedAt=found.emailVerificationCheckedAt;
  if (typeof found.mxValid === 'boolean' && (!item.email || item.email===found.email)) { item.mxValid=found.mxValid; item.mxHost=found.mxHost||''; }
  if (found.emailStatus && (!item.email||item.email===found.email) && item.emailStatus !== 'verified_active' && item.emailStatus !== 'bounced') item.emailStatus = found.emailStatus;
  if (found.logoUrl) item.logoUrl = found.logoUrl;
  if (found.ogImage) item.ogImage = found.ogImage;
  if (Array.isArray(found.siteImages) && found.siteImages.length) item.siteImages = found.siteImages;
  if (Array.isArray(found.keyLinks) && found.keyLinks.length) item.keyLinks = found.keyLinks;
  if (Array.isArray(found.schemaTypes) && found.schemaTypes.length) item.schemaTypes = found.schemaTypes;
  if (Array.isArray(found.ctaButtons) && found.ctaButtons.length) item.ctaButtons = found.ctaButtons;
  if (Array.isArray(found.blockingScriptUrls) && found.blockingScriptUrls.length) item.blockingScriptUrls = found.blockingScriptUrls;
  if (found.serverMeta && typeof found.serverMeta === 'object') item.serverMeta = found.serverMeta;
  if (Array.isArray(found.crawledPages) && found.crawledPages.length) {
    item.crawledPages = [...new Set([...(item.crawledPages || []), ...found.crawledPages])];
  }
  if (typeof found.robotsTxtOk === 'boolean') item.robotsTxtOk = found.robotsTxtOk;
  if (typeof found.sitemapXmlOk === 'boolean') item.sitemapXmlOk = found.sitemapXmlOk;
  if (Array.isArray(found.brokenLinks)) item.brokenLinks = found.brokenLinks;
  if (Array.isArray(found.brokenAssets)) item.brokenAssets = found.brokenAssets;
  if (found.emailSources && typeof found.emailSources === 'object') {
    item.emailSources = { ...(item.emailSources || {}), ...found.emailSources };
  }
  if (found.emailResearch && typeof found.emailResearch === 'object') item.emailResearch = found.emailResearch;
  if (found.channelResolution && typeof found.channelResolution === 'object') {
    const cr = found.channelResolution;
    item.channelMeta = {
      ...(item.channelMeta || {}),
      listingUrl: item.channelMeta?.listingUrl || cr.listingUrl || item.source || '',
      hasStandaloneSite: Boolean(cr.hasStandaloneSite),
      resolvedStandaloneWebsite: cr.resolvedStandaloneWebsite || '',
      outboundBioLinks: cr.outboundBioLinks || []
    };
    if (cr.resolvedStandaloneWebsite) {
      item.website = cr.resolvedStandaloneWebsite;
    }
  }
  for(const key of ['mainWebsiteResolved','mainWebsiteResolution','hostedLandingPageUrl','suggestedMainWebsite','platformLinkEvidence'])if(found[key]!==undefined)item[key]=found[key];
  const confirmedSite=confirmedAuditWebsite({...item,...found,website:found.website||item.website});
  if(confirmedSite && confirmedSite!==item.website){item.discoveredUrl=item.discoveredUrl||item.website;item.website=confirmedSite;}
  if (found.discoveredUrl && !item.discoveredUrl) item.discoveredUrl = found.discoveredUrl;
  if (found.mainWebpage) item.mainWebpage = found.mainWebpage;
  if (found.rootDomain) item.rootDomain = found.rootDomain;
  if (found.pageRelation) item.pageRelation = found.pageRelation;
  if (found.websiteHierarchy) item.websiteHierarchy = found.websiteHierarchy;
  if (typeof found.parentHomepageInspected === 'boolean') item.parentHomepageInspected = found.parentHomepageInspected;
  if (typeof found.isEcommerceSite === 'boolean') item.isEcommerceSite = found.isEcommerceSite;
  if (found.ecommerceRootAction) item.ecommerceRootAction = found.ecommerceRootAction;
  if (typeof found.rootWebsiteCombed === 'boolean') item.rootWebsiteCombed = found.rootWebsiteCombed;
  if (typeof found.rootFooterCombed === 'boolean') item.rootFooterCombed = found.rootFooterCombed;
  if (typeof found.rootContactCombed === 'boolean') item.rootContactCombed = found.rootContactCombed;
  if (found.platform && found.platform !== 'Custom / Website') {
    item.platform = found.platform;
  }
  if (Array.isArray(found.techStack) && found.techStack.length) {
    item.techStack = [...new Set([...(item.techStack || []), ...found.techStack])];
  }
  if (found.shopifyMeta) {
    item.shopifyMeta = { ...(item.shopifyMeta || {}), ...found.shopifyMeta };
  }
  if (Array.isArray(found.shopifyProducts) && found.shopifyProducts.length) {
    item.shopifyProducts = found.shopifyProducts;
  }
  if (Array.isArray(found.headings) && found.headings.length) {
    item.headings = found.headings;
  }
  if (found.signals) {
    item.signals = { ...(item.signals || {}), ...found.signals };
  }
  if (found.auditReport) {
    item.auditReport = found.auditReport;
  }
  const savedLead = duplicate(item);
  if (savedLead && savedLead !== item) {
    applyEnrichmentToItem(savedLead, found);
  }
}

function isAutoCombActive() {
  const toggle = $('#autocomb-toggle');
  if (toggle) return Boolean(toggle.checked);
  return settings.autoEnrichDiscovery !== false;
}

function updateScrapeBanner() {
  const banner = $('#scrape-banner');
  const statusEl = $('#scrape-status');
  const metricsEl = $('#scrape-metrics');
  const stopBtn = $('#stop-search');
  const bannerStopBtn = $('#banner-stop-search');
  if (!banner || !statusEl || !metricsEl) return;

  const scanningWebsites = results.filter(item => item.scanning).length;
  const pendingWebsites = results.filter(canAutoCombItem).length;
  const activeEnrichment = scanningWebsites > 0 || (isAutoCombActive() && (streamActive || activeWorkers > 0) && pendingWebsites > 0);
  const isWorking = streamActive || activeEnrichment;

  if (stopBtn) stopBtn.hidden = !isWorking;
  if (bannerStopBtn) bannerStopBtn.hidden = !isWorking;
  if (!results.length && !streamActive) {
    banner.hidden = true;
    return;
  }
  banner.hidden = false;
  banner.classList.toggle('done', !isWorking);

  const emailsFound = results.filter(item => item.email).length;
  if (streamActive) statusEl.textContent = activeRunPhase==='enrich' ? 'Checking business details…' : 'Finding businesses…';
  else if (activeEnrichment) statusEl.textContent = 'Checking business details…';
  else statusEl.textContent = 'Results ready';
  metricsEl.textContent = results.length
    ? results.length + ' businesses found · ' + emailsFound + ' with an email address'
    : 'Results will appear as they are ready.';
}

async function enrichItemEmail(item, triggerButton) {
  if (!item.website) return;
  const ownerId = currentUser?.id;
  const website = item.website;
  if (!ownerId) return;
  item.scanning = true;
  if (triggerButton) {
    triggerButton.disabled = true;
    triggerButton.textContent = 'Deep scanning…';
  }
  try {
    const found = await api('/api/enrich', { ...emailEnrichmentPayload(item), deepCrawl: true });
    if (currentUser?.id !== ownerId || item.website !== website) return;
    delete item.websiteScanError;
    item.scanned = true;
    applyEnrichmentToItem(item, found);
    const savedMatch = duplicate(item);
    if (savedMatch && savedMatch !== item) applyEnrichmentToItem(savedMatch, found);
    const savedLead = leads.includes(item) ? item : (savedMatch && leads.includes(savedMatch) ? savedMatch : null);
    if (savedLead) {
      await persist({ syncWorkspace: false });
      await persistLeadEnrichment([savedLead]);
    } else {
      await persist();
    }
    if (found.email) {
      report(`Found ${found.email} on ${item.name}'s website and saved the source with the business.`);
    } else {
      report(found.emailResearchError
        ? `Scanned ${item.name}'s website; Python email research could not finish: ${found.emailResearchError}`
        : `No public email found on the ${found.crawledPages?.length || 0} pages scanned for ${item.name}.`, true);
    }
  } catch (error) {
    if (currentUser?.id !== ownerId || item.website !== website) return;
    item.scanned = false;
    item.websiteScanError = error.message;
    report(error.message, true);
  } finally {
    item.scanning = false;
    if (currentUser?.id === ownerId && results.includes(item)) {
      renderResults();
      scheduleDiscoveryPersist(true);
    }
    if (triggerButton) {
      triggerButton.disabled = false;
      triggerButton.textContent = item.websiteScanError ? 'Retry scan' : 'Deep scan';
    }
  }
}

function emailEnrichmentPayload(item = {}) {
  return {
    website: item.website,
    business: {
      name: String(item.name || '').slice(0, 180),
      website: String(item.website || '').slice(0, 2000),
      city: String(item.city || item.registeredLocation || '').slice(0, 100),
      industry: String(item.industry || '').slice(0, 120)
    }
  };
}

let activeWorkers = 0;
const canAutoCombItem = item => item.website && !item.email && !item.scanned && !item.scanning && !item.websiteScanError;
function triggerEnrichmentWorkers(generation) {
  if (!isAutoCombActive()) return;
  const maxWorkers = 5;
  while (activeWorkers < maxWorkers && generation === searchGeneration) {
    const nextItem = results.find(canAutoCombItem);
    if (!nextItem) break;
    activeWorkers++;
    nextItem.scanning = true;
    renderResults();
    updateScrapeBanner();
    (async () => {
      try {
        const found = await api('/api/enrich', emailEnrichmentPayload(nextItem));
        if (generation !== searchGeneration) return;
        applyEnrichmentToItem(nextItem, found);
        nextItem.scanned = true;
        const savedLead = duplicate(nextItem);
        if (savedLead) {
          if (savedLead !== nextItem) applyEnrichmentToItem(savedLead, found);
          scheduleAutoPersist(false);
        }
      } catch (error) {
        if (generation === searchGeneration) nextItem.websiteScanError = error.message;
      } finally {
        nextItem.scanning = false;
        if (generation === searchGeneration) {
          activeWorkers--;
          renderResults();
          updateScrapeBanner();
          scheduleDiscoveryPersist(false);
          triggerEnrichmentWorkers(generation);
        }
      }
    })();
  }
}

function openBusinessPage(item) {
  let saved = duplicate(item);
  if (!saved) {
    const copy = { ...item, id: item.id || crypto.randomUUID(), savedAt: Date.now(), threads: [] };
    delete copy.scanning;
    delete copy.scanned;
    leads.unshift(copy);
    persist();
    saved = copy;
  }
  activeBusinessId = saved.id;
  dossierTab = 'overview';
  location.hash = '#business';
  renderBusinessPage();
}

function jumpToLeadsFilter(statusValue = '') {
  const select = $('#filter-status');
  if (select) select.value = statusValue;
  location.hash = '#leads';
  renderLeads();
}

/* ---------------- DASHBOARD (Figma Desktop Dashboard & Mobile Home) ---------------- */
function buildActivitySvg() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 540 185');
  svg.setAttribute('class', 'chart-svg');

  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    days.push({
      key: d.toLocaleDateString('en-CA'),
      label: d.toLocaleDateString('en-US', { weekday: 'short' }),
      leads: 0,
      emails: 0
    });
  }
  for (const l of leads) {
    const dayKey = l.savedAt ? new Date(l.savedAt).toLocaleDateString('en-CA') : '';
    const slot = days.find(d => d.key === dayKey);
    if (slot) slot.leads++;
    for (const t of l.threads || []) {
      const tKey = t.time ? new Date(t.time).toLocaleDateString('en-CA') : '';
      const tSlot = days.find(d => d.key === tKey);
      if (tSlot) tSlot.emails++;
    }
  }
  const rawMax = Math.max(3, ...days.map(d => Math.max(d.leads, d.emails)));
  const maxVal = Math.ceil(rawMax / 3) * 3;

  for (let g = 0; g <= 3; g++) {
    const y = 20 + (g * 38);
    const val = Math.round(maxVal * (1 - g / 3));
    const yLbl = document.createElementNS(ns, 'text');
    yLbl.setAttribute('x', '28');
    yLbl.setAttribute('y', String(y + 4));
    yLbl.setAttribute('text-anchor', 'end');
    yLbl.setAttribute('fill', '#839a9e');
    yLbl.setAttribute('font-size', '11');
    yLbl.textContent = String(val);
    svg.append(yLbl);

    const line = document.createElementNS(ns, 'line');
    line.setAttribute('x1', '38'); line.setAttribute('x2', '522');
    line.setAttribute('y1', String(y)); line.setAttribute('y2', String(y));
    line.setAttribute('stroke', '#ebf2f0'); line.setAttribute('stroke-width', '1');
    svg.append(line);
  }

  const ptsLeads = days.map((d, idx) => {
    const x = 52 + idx * 76;
    const y = 134 - Math.round((d.leads / maxVal) * 114);
    return `${x},${y}`;
  }).join(' ');
  const ptsEmails = days.map((d, idx) => {
    const x = 52 + idx * 76;
    const y = 134 - Math.round((d.emails / maxVal) * 114);
    return `${x},${y}`;
  }).join(' ');

  const polyLeads = document.createElementNS(ns, 'polyline');
  polyLeads.setAttribute('fill', 'none');
  polyLeads.setAttribute('stroke', '#059669');
  polyLeads.setAttribute('stroke-width', '2.8');
  polyLeads.setAttribute('stroke-linecap', 'round');
  polyLeads.setAttribute('stroke-linejoin', 'round');
  polyLeads.setAttribute('points', ptsLeads);

  const polyEmails = document.createElementNS(ns, 'polyline');
  polyEmails.setAttribute('fill', 'none');
  polyEmails.setAttribute('stroke', '#6ee7b7');
  polyEmails.setAttribute('stroke-width', '2.4');
  polyEmails.setAttribute('stroke-linecap', 'round');
  polyEmails.setAttribute('stroke-linejoin', 'round');
  polyEmails.setAttribute('points', ptsEmails);
  svg.dataset.hasActivity = String(days.some(day => day.leads || day.emails));

  svg.append(polyEmails, polyLeads);

  days.forEach((d, idx) => {
    const x = 52 + idx * 76;
    const txt = document.createElementNS(ns, 'text');
    txt.setAttribute('x', String(x));
    txt.setAttribute('y', '166');
    txt.setAttribute('text-anchor', 'middle');
    txt.setAttribute('fill', '#647b80');
    txt.setAttribute('font-size', '11.5');
    txt.textContent = d.label;
    svg.append(txt);
  });
  return svg;
}

function buildDonutSvg(segments) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 120 120');
  svg.setAttribute('width', '124');
  svg.setAttribute('height', '124');
  const total = Math.max(1, segments.reduce((s, x) => s + x.count, 0));
  const r = 42;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  segments.forEach(seg => {
    const len = (seg.count / total) * circ;
    const circle = document.createElementNS(ns, 'circle');
    circle.setAttribute('cx', '60');
    circle.setAttribute('cy', '60');
    circle.setAttribute('r', String(r));
    circle.setAttribute('fill', 'none');
    circle.setAttribute('stroke', seg.color);
    circle.setAttribute('stroke-width', '20');
    circle.setAttribute('stroke-dasharray', `${len} ${circ - len}`);
    circle.setAttribute('stroke-dashoffset', String(-offset));
    circle.setAttribute('transform', 'rotate(-90 60 60)');
    svg.append(circle);
    offset += len;
  });
  return svg;
}

let dashHistoryOwner = '';
let dashHistoryFetchedAt = 0;
let dashHistoryLoading = false;
let dashHistoryError = false;
let dashHistory = [];
function renderDashboard() {
  const container = $('#dashboard-content');
  if (!container) return;

  const firstName = (currentUser?.name || settings.senderName || 'there').split(/\s+/)[0];
  const tierLabel = currentUser?.usage?.label || 'Basic';
  const usage = currentUser?.usage || {};
  const searchesLeft = usage.dailySearchLimit == null
    ? 'Unlimited searches'
    : `${Math.max(0, usage.dailySearchLimit - (usage.searchesToday || 0))} searches left today`;
  const emailsSent = leads.reduce((sum, l) => sum + (l.threads?.length || 0), 0);
  const repliedCount = leads.filter(l => (l.threads?.length || 0) > 0 && l.replied).length;
  const contactedCount = leads.filter(l => (l.threads?.length || 0) > 0).length;
  const responseRate = contactedCount ? Math.round((repliedCount / contactedCount) * 100) : 0;
  const withEmailCount = leads.filter(l => l.email).length;
  const convertedCount = leads.filter(l => l.classification === 'interested').length;
  const conversionRate = leads.length ? Math.round((convertedCount / leads.length) * 100) : 0;
  const historyOwner = currentUser?.id || '';
  if (dashHistoryOwner !== historyOwner) {
    dashHistoryOwner = historyOwner;
    dashHistory = [];
    dashHistoryFetchedAt = 0;
    dashHistoryLoading = false;
    dashHistoryError = false;
  }
  if (historyOwner && !dashHistoryLoading && Date.now() - dashHistoryFetchedAt > 30000) {
    dashHistoryLoading = true;
    dashHistoryFetchedAt = Date.now();
    api('/api/search/history').then(payload => {
      if (currentUser?.id !== historyOwner) return;
      dashHistory = Array.isArray(payload?.history) ? payload.history : [];
      dashHistoryError = false;
    }).catch(() => { if (currentUser?.id === historyOwner) dashHistoryError = true; }).finally(() => {
      if (currentUser?.id !== historyOwner) return;
      dashHistoryLoading = false;
      if (location.hash === '#dashboard' || !location.hash) renderDashboard();
    });
  }
  const activeBackgroundSearches = dashHistory.filter(run => ['queued','running','continuing'].includes(run.status)).length;
  const activeSearchesTotal = Math.max(streamActive ? 1 : 0, activeBackgroundSearches) + dashActiveAgentRuns;
  if (currentUser?.id && !dashAgentRunsFetching && Date.now() - dashAgentRunsFetchedAt > 30_000) {
    dashAgentRunsFetching = true;
    const ownerAtFetch = currentUser.id;
    api('/api/agents/runs').then(payload => {
      if (currentUser?.id !== ownerAtFetch) return;
      const activeRuns = Array.isArray(payload?.runs)
        ? payload.runs.filter(r => r.status === 'queued' || r.status === 'running').length
        : 0;
      dashAgentRunsFetchedAt = Date.now();
      if (activeRuns !== dashActiveAgentRuns) {
        dashActiveAgentRuns = activeRuns;
        if (location.hash === '#dashboard' || !location.hash || location.hash === '#') renderDashboard();
      }
    }).catch(() => {
      dashAgentRunsFetchedAt = Date.now();
    }).finally(() => {
      dashAgentRunsFetching = false;
    });
  }

  // --- Mobile Home Layout (matches mobile-home.png on <= 640px) ---
  const mobWrap = create('div', '', 'mobile-home-wrap');
  const mobHero = create('div', '', 'mob-hero');
  mobHero.append(
    create('h1', `Hello, ${firstName}`),
    create('p', "Let's find new business opportunities today.")
  );
  const planGlass = create('button', '', 'mob-plan-glass');
  planGlass.type = 'button';
  const planLeft = create('div', '', 'mob-plan-left');
  const planIco = create('div', '', 'mob-plan-ico');
  planIco.style.background = 'transparent';
  planIco.append(planBadgeEl(getActiveTier().key, 38));
  const planText = create('div');
  planText.append(create('strong', `${tierLabel} Plan`), create('div', searchesLeft, 'small'));
  planText.lastChild.style.color = '#bfe0d8';
  planLeft.append(planIco, planText);
  const planChev = iconEl('chevronRight', 18);
  planGlass.append(planLeft, planChev);
  planGlass.onclick = () => { location.hash = '#profile'; };
  mobHero.append(planGlass);

  const mobSheet = create('div', '', 'mob-sheet');
  const mobKpis = create('div', '', 'mob-kpi-grid');
  const addMobKpi = (icoName, val, lbl, hash) => {
    const tile = create('button', '', 'mob-kpi');
    tile.type = 'button';
    const ic = create('div', '', 'kpi-ico');
    ic.style.marginBottom = '4px';
    ic.append(iconEl(icoName, 20));
    tile.append(ic, create('strong', String(val)), create('small', lbl));
    tile.onclick = () => { location.hash = hash; };
    mobKpis.append(tile);
  };
  addMobKpi('users', leads.length, 'Total Leads', '#leads');
  addMobKpi('mail', withEmailCount, 'Leads with Email', '#leads');
  addMobKpi('mail', contactedCount, 'Contacted Leads', '#inbox');
  addMobKpi('checkCircle', `${responseRate}%`, 'Response Rate', '#inbox');

  const ctaBanner = create('button', '', 'mob-cta-banner');
  ctaBanner.type = 'button';
  const ctaCopy = create('div');
  ctaCopy.append(create('strong', 'Find new leads'), create('small', 'Search local businesses and online stores'));
  const ctaBtn = create('div', '', 'mob-cta-btn');
  ctaBtn.append(iconEl('search', 20));
  ctaBanner.append(ctaCopy, ctaBtn);
  ctaBanner.onclick = () => { location.hash = '#discover'; };

  const mobQuickHead = create('h2', 'Quick Actions');
  const mobQuick = create('div', '', 'mob-quick-grid');
  const addQuick = (icoName, label, hash) => {
    const t = create('button', '', 'mob-quick-tile');
    t.type = 'button';
    const sp = create('span'); sp.append(iconEl(icoName, 17));
    t.append(sp, document.createTextNode(label));
    t.onclick = () => { location.hash = hash; };
    mobQuick.append(t);
  };
  addQuick('bookmark', 'Saved Leads', '#leads');
  addQuick('send', 'Broadcast', '#broadcast');
  addQuick('mail', 'Inbox', '#inbox');
  addQuick('settings', 'Settings', '#settings');

  const mobSummaryBar = create('div', '', 'dash-summary-bar dash-summary-bar-mob');
  const buildSummaryMetric = (icoName, label, value, sub, onClick, isLive = false, tone = '') => {
    const item = create('button', '', `dash-summary-item${tone ? ` is-${tone}` : ''}`);
    item.type = 'button';
    item.setAttribute('aria-label', `${label}: ${value}. ${sub}`);
    const head = create('div', '', 'dash-summary-head');
    const ico = create('span', '', 'dash-summary-ico');
    ico.append(iconEl(icoName, 16));
    const lblWrap = create('span', '', 'dash-summary-label');
    if (isLive) {
      const dot = create('span', '', 'dash-live-dot');
      dot.setAttribute('aria-hidden', 'true');
      lblWrap.append(dot);
    }
    lblWrap.append(document.createTextNode(label));
    head.append(ico, lblWrap);
    const valRow = create('div', '', 'dash-summary-val-row');
    valRow.append(create('strong', String(value)), create('span', sub, 'dash-summary-sub'));
    item.append(head, valRow);
    item.onclick = onClick;
    return item;
  };
  const openActiveSearches = () => { location.hash = (!streamActive && dashActiveAgentRuns > 0) ? '#agents' : '#discover'; };
  mobSummaryBar.append(
    buildSummaryMetric('search', 'Work in Progress', activeSearchesTotal, `${usage.searchesToday || 0} today`, openActiveSearches, activeSearchesTotal > 0, 'teal'),
    buildSummaryMetric('trendingUp', 'Interested Leads', convertedCount, `${conversionRate}% rate`, () => jumpToLeadsFilter('Interested'), false, 'emerald'),
    buildSummaryMetric('search', 'Searches Used', usage.searchesToday || 0, searchesLeft, () => { location.hash = '#discover'; }, false, 'blue')
  );

  const buildPipelineCard = () => {
    const panel = create('article', '', 'surface card-pad dash-pipeline-card');
    const head = create('div', '', 'heading');
    head.append(create('h2', 'Your pipeline'), button('View leads', () => jumpToLeadsFilter(''), 'link-btn'));
    panel.append(head);
    if (!leads.length) {
      panel.append(create('p', 'Save a business to start building your pipeline.', 'small'));
      return panel;
    }
    const stages = [
      { label:'New', status:'New' }, { label:'Needs email', status:'Needs email' },
      { label:'Contacted', status:'Contacted' }, { label:'Follow-up due', status:'Follow-up due' },
      { label:'Replied', status:'Replied' }, { label:'Interested', status:'Interested' },
      { label:'Declined', status:'Declined' }, { label:'Out of office', status:'Out of office' },
      { label:'Unsubscribed', status:'Unsubscribed' }, { label:'Bounced', status:'Bounced' }
    ];
    const counts = new Map();
    for (const lead of leads) counts.set(leadStatus(lead), (counts.get(leadStatus(lead)) || 0) + 1);
    const rows = create('div', '', 'dash-pipeline-rows');
    for (const stage of stages) {
      const count = counts.get(stage.status) || 0;
      if (!count && ['Declined','Out of office','Unsubscribed','Bounced'].includes(stage.status)) continue;
      const btn = create('button', '', 'dash-pipeline-stage');
      btn.type = 'button';
      btn.setAttribute('aria-label', stage.label + ': ' + count + ' leads');
      const name = create('span', stage.label, 'dash-pipeline-label');
      const track = create('span', '', 'dash-pipeline-track');
      const fill = create('span', '', 'dash-pipeline-fill');
      fill.style.width = (count / leads.length * 100) + '%';
      track.append(fill);
      btn.append(name, track, create('strong', String(count)));
      btn.onclick = () => jumpToLeadsFilter(stage.status);
      rows.append(btn);
    }
    panel.append(rows);
    return panel;
  };
  const buildRecentSearchCard = () => {
    const panel = create('article', '', 'surface card-pad dash-search-history');
    const head = create('div', '', 'heading');
    head.append(create('h2', 'Recent searches'), button('Discover', () => { location.hash = '#discover'; }, 'link-btn'));
    panel.append(head);
    if (dashHistoryLoading && !dashHistory.length) panel.append(loadingSkeleton('Loading recent searches', 2));
    else if (dashHistoryError && !dashHistory.length) panel.append(create('p', 'Recent searches are temporarily unavailable.', 'small'), button('Retry', () => { dashHistoryFetchedAt = 0; renderDashboard(); }, 'btn-soft'));
    else if (!dashHistory.length) panel.append(create('p', 'Your completed and ongoing searches will appear here.', 'small'));
    else for (const run of dashHistory.slice(0, 4)) {
      const row = create('div', '', 'dash-history-row');
      const copy = create('div', '', 'dash-history-copy');
      copy.append(create('strong', run.industry || 'Business search'), create('small', run.city || [run.state,run.country].filter(Boolean).join(' · ') || 'Online'));
      const labels = {queued:'Queued',running:'In progress',continuing:'In progress',completed:'Completed',failed:'Failed',limited:'Limit reached',interrupted:'Interrupted'};
      const state = create('span', labels[run.status] || 'Unknown', 'pill neutral');
      row.append(copy,state);
      if (Number.isInteger(run.savedCount)) row.append(create('small', run.savedCount + ' saved'));
      panel.append(row);
    }
    return panel;
  };
  mobSheet.append(ctaBanner, mobKpis, mobSummaryBar, buildPipelineCard(), buildRecentSearchCard(), mobQuickHead, mobQuick);
  mobWrap.append(mobHero, mobSheet);

  // --- Desktop Dashboard Layout (matches desktop-dashboard.png) ---
  const deskWrap = create('div', '', 'desktop-dash-only');
  const headerBar = create('div', '', 'heading section-title');
  const titleWrap = create('div', '', 'dash-title-copy');
  titleWrap.append(
    create('h1', `Welcome back, ${firstName}`),
    create('p', 'Your leads, outreach activity, and next steps in one place.')
  );
  const rightActions = create('div', '', 'actions');
  rightActions.append(
    btnWithIcon('sparkles', 'Open Agent Studio', () => { location.hash = '#agents'; }, 'btn-soft'),
    btnWithIcon('search', 'Find Businesses', () => { location.hash = '#discover'; })
  );
  headerBar.classList.add('dash-welcome');
  headerBar.append(titleWrap, rightActions);

  const summaryBar = create('div', '', 'surface dash-summary-bar');
  summaryBar.setAttribute('role', 'region');
  summaryBar.setAttribute('aria-label', 'Summary performance metrics');
  const activeSearchSub = activeSearchesTotal > 0 ? 'Searches and investigations in progress' : 'Nothing running right now';
  summaryBar.append(
    buildSummaryMetric('search', 'Work in Progress', activeSearchesTotal, activeSearchSub, openActiveSearches, activeSearchesTotal > 0, 'teal'),
    buildSummaryMetric('trendingUp', 'Interested Leads', convertedCount, `${conversionRate}% of ${leads.length} saved lead${leads.length === 1 ? '' : 's'}`, () => jumpToLeadsFilter('Interested'), false, 'emerald'),
    buildSummaryMetric('search', 'Searches Used', usage.searchesToday || 0, searchesLeft, () => { location.hash = '#discover'; }, false, 'blue')
  );

  const kpiGrid = create('div', '', 'kpi-grid');
  const makeKpi = (icoName, value, label, trend, targetStatus) => {
    const card = create('button', '', 'surface kpi-card');
    card.type = 'button';
    card.setAttribute('aria-label', `${label}: ${value}. ${trend}. Open related leads.`);
    const ico = create('div', '', 'kpi-ico');
    ico.append(iconEl(icoName, 24));
    const foot = create('div', '', 'kpi-foot-row');
    foot.append(create('small', label), create('span', trend, 'kpi-trend'));
    card.append(ico, create('strong', String(value)), foot);
    card.onclick = () => jumpToLeadsFilter(targetStatus);
    return card;
  };
  kpiGrid.append(
    makeKpi('users', leads.length, 'Saved Leads', 'View pipeline', ''),
    makeKpi('mail', withEmailCount, 'Leads with Email', 'Address available', ''),
    makeKpi('mail', contactedCount, 'Contacted Leads', 'View conversations', 'Contacted'),
    makeKpi('messageCircle', `${responseRate}%`, 'Response Rate', `${repliedCount} replies`, 'Replied')
  );

  const midRow = create('div', '', 'dash-mid');
  const activityCard = create('article', '', 'surface card-pad');
  const actHead = create('div', '', 'heading');
  actHead.style.margin = '0';
  const legend = create('div', '', 'legend');
  const legLeads = create('span'); legLeads.innerHTML = '<i style="background:#059669"></i>Leads';
  const legEmails = create('span'); legEmails.innerHTML = '<i style="background:#6ee7b7"></i>Conversations';
  legend.append(legLeads, legEmails);
  actHead.append(create('h2', 'Lead Activity'), legend);
  const activityChart = buildActivitySvg();
  if (activityChart.dataset.hasActivity === 'true') {
    activityCard.append(actHead, activityChart);
  } else {
    const chartEmpty = create('div', '', 'chart-empty-state');
    const chartIcon = create('span', '', 'chart-empty-icon');
    chartIcon.append(iconEl('barChart', 20));
    chartEmpty.append(
      chartIcon,
      create('strong', 'Your activity will show here'),
      create('p', 'Save leads or send an email to start building your weekly activity view.'),
      button('Find Businesses', () => { location.hash = '#discover'; })
    );
    activityCard.append(actHead, chartEmpty);
  }

  const priorityCard = create('article', '', 'surface card-pad');
  priorityCard.append(create('h2', 'Priority Actions'));
  const dueLeads = leads.filter(l => leadStatus(l) === 'Follow-up due');
  const repliedLeads = leads.filter(l => leadStatus(l) === 'Replied' || leadStatus(l) === 'Interested');
  const missingEmailLeads = leads.filter(l => !l.email && l.website);

  const addActionRow = (title, meta, rightLabel, handler) => {
    const item = create('button', '', 'priority-row');
    item.type = 'button';
    item.setAttribute('aria-label', `${title}. ${meta}. ${rightLabel}.`);
    const left = create('div', '', 'priority-left');
    const textWrap = create('div');
    textWrap.append(create('h4', title), create('p', meta));
    left.append(create('span', '', 'priority-dot'), textWrap);
    item.append(left, create('span', rightLabel, 'priority-time'));
    item.onclick = handler;
    priorityCard.append(item);
  };
  if (dueLeads.length) addActionRow('Follow up with ' + dueLeads.length + ' due leads', 'Scheduled reminders', 'Today', () => jumpToLeadsFilter('Follow-up due'));
  if (repliedLeads.length) addActionRow('Review ' + repliedLeads.length + ' responses', 'Outreach inbox', 'Inbox', () => { location.hash = '#inbox'; });
  if (missingEmailLeads.length) addActionRow('Find email addresses for ' + missingEmailLeads.length + ' leads', 'Contact details missing', 'Review', () => jumpToLeadsFilter('Needs email'));
  if (!dueLeads.length && !repliedLeads.length && !missingEmailLeads.length) priorityCard.append(create('p', 'You’re all caught up. Find more businesses when you’re ready.', 'small'));
  addActionRow('Daily quota & tier usage' , `${usage.searchesToday || 0} searches used today`, tierLabel, () => { location.hash = '#profile'; });

  midRow.append(activityCard, priorityCard);

  const botRow = create('div', '', 'dash-bot');
  const sourceCard = buildPipelineCard();
  const recentCard = create('article', '', 'surface card-pad');
  const recHead = create('div', '', 'heading');
  recHead.style.margin = '0';
  recHead.append(create('h2', 'Recent Leads'), button('View All →', () => { location.hash = '#leads'; }, 'link-btn'));
  recentCard.append(recHead);
  if (leads.length) {
    for (const l of leads.slice(0, 4)) {
      const item = create('button', '', 'biz-mini');
      item.type = 'button';
      item.setAttribute('aria-label', `Open ${l.name}, ${leadStatus(l)}`);
      const left = create('div', '', 'biz-mini-left');
      const info = create('div');
      info.append(create('h4', l.name), create('p', [l.industry, l.city].filter(Boolean).join(' · ') || 'Saved business'));
      left.append(makeAvatar(l), info);
      item.append(left, create('span', leadStatus(l), statusPillClass(leadStatus(l))));
      item.onclick = () => openBusinessPage(l);
      recentCard.append(item);
    }
  } else {
    recentCard.append(empty('search', 'No saved leads yet', 'Find businesses or inspect a website to start building your pipeline.'));
  }
  botRow.append(sourceCard, recentCard);

  deskWrap.append(headerBar, summaryBar, kpiGrid, botRow, midRow, buildRecentSearchCard());
  container.replaceChildren(mobWrap, deskWrap, renderActionQueue());
}

function renderActionQueue() {
  const queue = create('section', '', 'surface outreach-queue');
  const heading = create('div', '', 'outreach-queue-head');
  heading.append(create('h2', 'Outreach Action Queue'), button('New Matches', openRecurringDiscovery, true));
  queue.append(heading);
  const items = [];
  for (const group of getInboxGroups()) {
    const last = group.messages.at(-1);
    if (last?.kind !== 'reply' || last.sent || blocked(group.email)) continue;
    items.push({ lead: group.lead, reason: 'Reply awaiting response', label: 'Review reply', action: () => {
      selectedInboxKey = group.key;
      mobileInboxView = 'thread';
      location.hash = '#inbox';
      renderInbox();
    } });
  }
  for (const lead of leads) {
    if (leadStatus(lead) !== 'Follow-up due' || blocked(lead.email)) continue;
    const conversation = (lead.threads || []).filter(item => item.mailbox === account.mailbox)
      .sort((a, b) => b.time - a.time)[0];
    items.push({ lead, reason: `Follow-up due · ${lead.due}`, label: 'Open follow-up draft', action: () => {
      if (!conversation) return compose(lead);
      api('/api/thread', { id: conversation.id, mailbox: conversation.mailbox }).then(thread => {
        const parent = thread.findLast(message => ['sent', 'reply'].includes(message.kind));
        if (parent) compose(lead, conversation, parent, { onSent: () => { lead.due = ''; } });
        else report('No message is available for this follow-up.', true);
      }).catch(error => report(error.message, true));
    } });
  }
  for (const enrollment of settings.sequences || []) {
    if (enrollment.status !== 'active' || enrollment.nextDueAt > Date.now()) continue;
    const lead = leads.find(item => item.id === enrollment.leadId);
    if (!lead || lead.replied || blocked(lead.email) || ['interested', 'bounced', 'unsubscribe', 'declined'].includes(lead.classification)) continue;
    items.push({ lead, reason: 'Sequence touchpoint due', label: 'Open sequence queue', action: () => {
      campaignView = 'sequences';
      location.hash = '#broadcast';
      renderBroadcast();
    } });
  }
  for (const lead of leads) {
    if (lead.replied || lead.threads?.length || ['unsubscribe', 'bounced', 'declined'].includes(lead.classification) || blocked(lead.email)) continue;
    if (lead.email) items.push({ lead, reason: 'Email address on file', label: 'Open first-touch draft', action: () => compose(lead, null, null,
      lead.aiBrief?.pitchBody ? { subject: lead.aiBrief.pitchSubject, body: lead.aiBrief.pitchBody } : null) });
    else if (lead.website) items.push({ lead, reason: 'Missing email address', label: 'Find contact', action: event => enrichItemEmail(lead, event.currentTarget) });
  }
  const list = create('div', '', 'stack');
  function showItems(limit) {
    list.replaceChildren();
    for (const item of items.slice(0, limit)) {
      const row = create('div', '', 'outreach-queue-row');
      const copy = create('div');
      copy.append(create('strong', item.lead.name), create('p', item.reason, 'small'));
      row.append(copy, button(item.label, item.action, true));
      list.append(row);
    }
    if (items.length > limit) list.append(button(`Show ${Math.min(20, items.length - limit)} more`, () => showItems(limit + 20), true));
    if (!items.length) list.append(create('p', 'No outreach actions are due.', 'small'));
  }
  showItems(4);
  queue.append(list);
  const activity = Object.values(settings.inboxMetrics || {});
  const sent = activity.filter(item => Number.isFinite(item.responseMs));
  const suggestions = activity.filter(item => item.suggested);
  if (sent.length || suggestions.length) {
    const minutes = sent.length ? Math.round(sent.reduce((sum, item) => sum + item.responseMs, 0) / sent.length / 60000) : null;
    const draftCount = suggestions.filter(item => item.used).length;
    queue.append(create('p', [
      minutes === null ? '' : `Average reply time: ${minutes} min across ${sent.length} replies`,
      suggestions.length ? `Copilot drafts sent: ${draftCount} of ${suggestions.length} suggested` : ''
    ].filter(Boolean).join(' · '), 'small'));
  }
  return queue;
}

function recordInboxActivity(key, update) {
  const metrics = settings.inboxMetrics ||= {};
  metrics[key] = { ...metrics[key], ...update };
  const keys = Object.keys(metrics);
  for (const oldKey of keys.slice(0, Math.max(0, keys.length - 200))) delete metrics[oldKey];
}

let researchView = 'progress'; // 'batches' | 'progress' | 'drafts' | 'attention' | 'sent'
let researchProgressStageFilter = 'all';
let researchAttentionCategoryFilter = 'all';
let selectedResearchBatchId = '';
let researchPollTimer;
let selectedAgentRunId = '';
let agentPollTimer;
let selectedAgentTab = 'studio';
let selectedDiagnosticRunId = '';
const autoSentAttemptedRunIds = new Set();
const autoSendCancelledIds = new Set();
const autoSendDueByRunId = new Map();
const autoSendTimerByRunId = new Map();
const autoSendErrorByRunId = new Map();
let dossierTimelineSort = 'desc';
const dossierTimelineHydrating = new Set();

// Persistent app-level Web Worker controller so Agent Studio investigations
// keep polling and advancing even when the user switches tabs or routes.
let agentBgWorker = null;
let agentBgWorkerListenersBound = false;
let agentBgWorkerSubscriber = null;
let agentBgWorkerState = {
  mode: typeof Worker !== 'undefined' ? 'web-worker' : 'fallback',
  running: false,
  ticking: false,
  intervalMs: 4000,
  failures: 0,
  hasActiveRuns: false,
  lastTickAt: 0,
  lastError: ''
};
const knownAgentRunStatuses = new Map();
let latestServerWorkerStatus = null;
let latestCronConfigured = false;
let latestQstashConfigured = false;

function isServerCronRecentlyActive() {
  const ts = Date.parse(latestServerWorkerStatus?.lastCompletedAt || latestServerWorkerStatus?.lastStartedAt || '');
  return Number.isFinite(ts) && (Date.now() - ts) < 90_000;
}

function getAgentBgWorkerConfig() {
  const isStudioVisible = location.hash === '#agents' && !document.hidden && !dialog.open;
  const serverActive = isServerCronRecentlyActive();
  return {
    isStudioVisible,
    tabHidden: Boolean(document.hidden),
    hasActiveRuns: agentBgWorkerState.hasActiveRuns,
    autoAdvance: !serverActive
  };
}

function handleAgentBgRunsUpdate(runsPayload, metricsPayload, fromWorker = true) {
  const runs = Array.isArray(runsPayload?.runs) ? runsPayload.runs : null;
  if (runs) {
    let completedWhileAway = null;
    for (const r of runs) {
      if (!r?.id) continue;
      const prev = knownAgentRunStatuses.get(r.id);
      if (prev && (prev === 'queued' || prev === 'running') && r.status === 'complete') {
        if (location.hash !== '#agents' || document.hidden) {
          completedWhileAway = r.business?.name || 'Business investigation';
        }
      }
      knownAgentRunStatuses.set(r.id, r.status);
    }
    agentBgWorkerState.hasActiveRuns = runs.some(r => r && (r.status === 'queued' || r.status === 'running'));
    if (completedWhileAway && typeof report === 'function') {
      report(`Agent Studio finished investigating ${completedWhileAway}.`);
    }
  }
  if (metricsPayload) {
    latestServerWorkerStatus = metricsPayload.workerStatus || null;
    latestCronConfigured = Boolean(metricsPayload.runtimeChecks?.cronConfigured);
    latestQstashConfigured = Boolean(metricsPayload.runtimeChecks?.qstashConfigured);
  }
  if (typeof agentBgWorkerSubscriber === 'function') {
    agentBgWorkerSubscriber({ type: 'tick', runsPayload, metricsPayload, fromWorker, state: { ...agentBgWorkerState } });
  }
}

function bindAgentBgWorkerListeners() {
  if (agentBgWorkerListenersBound) return;
  agentBgWorkerListenersBound = true;
  const pushConfig = (immediate = false) => {
    if (!agentBgWorker) return;
    agentBgWorker.postMessage({ type: 'configure', ...getAgentBgWorkerConfig(), immediate });
  };
  document.addEventListener('visibilitychange', () => pushConfig(!document.hidden && location.hash === '#agents'));
  window.addEventListener('hashchange', () => pushConfig(location.hash === '#agents'));
  window.addEventListener('focus', () => {
    if (!document.hidden && location.hash === '#agents') pushConfig(true);
  });
  window.addEventListener('pageshow', () => {
    if (!document.hidden) pushConfig(location.hash === '#agents');
  });
}

function ensureAgentBackgroundWorker(options = {}) {
  if (typeof options.hasActiveRuns === 'boolean') agentBgWorkerState.hasActiveRuns = options.hasActiveRuns;
  if (typeof Worker === 'undefined') {
    agentBgWorkerState.mode = 'fallback';
    return null;
  }
  bindAgentBgWorkerListeners();
  if (!agentBgWorker) {
    try {
      agentBgWorker = new Worker('/agent-worker.js');
      agentBgWorkerState.mode = 'web-worker';
      agentBgWorker.onmessage = event => {
        const msg = event?.data || {};
        if (msg.type === 'status') {
          agentBgWorkerState.running = Boolean(msg.running);
          agentBgWorkerState.ticking = Boolean(msg.ticking);
          agentBgWorkerState.intervalMs = Number(msg.intervalMs) || agentBgWorkerState.intervalMs;
          agentBgWorkerState.failures = Number(msg.failures) || 0;
          agentBgWorkerState.hasActiveRuns = Boolean(msg.hasActiveRuns);
          if (msg.lastTickAt) agentBgWorkerState.lastTickAt = msg.lastTickAt;
          if (typeof agentBgWorkerSubscriber === 'function') {
            agentBgWorkerSubscriber({ type: 'status', state: { ...agentBgWorkerState } });
          }
          return;
        }
        if (msg.type === 'tick') {
          agentBgWorkerState.lastError = '';
          handleAgentBgRunsUpdate(msg.runsPayload, msg.metricsPayload, true);
          return;
        }
        if (msg.type === 'error') {
          agentBgWorkerState.lastError = String(msg.message || 'Background polling error.');
          reportAppError('worker', agentBgWorkerState.lastError, {
            severity: 'warn',
            route: '/agent-worker.js',
            force: true
          });
          if (typeof agentBgWorkerSubscriber === 'function') {
            agentBgWorkerSubscriber({ type: 'error', message: agentBgWorkerState.lastError, state: { ...agentBgWorkerState } });
          }
          return;
        }
        if (msg.type === 'auth_error') {
          stopAgentBackgroundWorker();
        }
      };
      agentBgWorker.onerror = event => {
        reportAppError('worker', event?.message || 'Background worker failed to initialize.', {
          severity: 'error',
          route: '/agent-worker.js',
          force: true
        });
        agentBgWorkerState.mode = 'fallback';
        agentBgWorkerState.running = false;
        try { agentBgWorker?.terminate(); } catch {}
        agentBgWorker = null;
      };
      agentBgWorker.postMessage({ type: 'start', ...getAgentBgWorkerConfig(), immediate: Boolean(options.immediate) });
    } catch {
      agentBgWorkerState.mode = 'fallback';
      agentBgWorker = null;
      return null;
    }
  } else {
    agentBgWorker.postMessage({ type: 'configure', ...getAgentBgWorkerConfig(), immediate: Boolean(options.immediate) });
  }
  return agentBgWorker;
}

function stopAgentBackgroundWorker() {
  agentBgWorkerSubscriber = null;
  knownAgentRunStatuses.clear();
  if (agentBgWorker) {
    try { agentBgWorker.postMessage({ type: 'stop' }); } catch {}
    try { agentBgWorker.terminate(); } catch {}
    agentBgWorker = null;
  }
  agentBgWorkerState = {
    mode: typeof Worker !== 'undefined' ? 'web-worker' : 'fallback',
    running: false,
    ticking: false,
    intervalMs: 4000,
    failures: 0,
    hasActiveRuns: false,
    lastTickAt: 0,
    lastError: ''
  };
}

function getAutoSendDelayMinutes() {
  const raw = settings?.agentConfig?.autoSendDelayMinutes;
  const n = raw === undefined || raw === null || raw === '' ? 2 : Number(raw);
  return Number.isFinite(n) ? Math.max(0, Math.min(10, Math.round(n))) : 2;
}

function formatDelayLabel(minutes) {
  return minutes === 0 ? '0 min (immediate)' : `${minutes} min grace period`;
}

function buildAutoSendDelayControl(onSave) {
  const cur = getAutoSendDelayMinutes();
  const wrap = create('div', '', 'agent-delay-control');
  const head = create('div', '', 'agent-delay-head');
  head.append(create('small', 'Delay before sending', 'small'));
  const badge = create('span', formatDelayLabel(cur), 'agent-delay-pill');
  head.append(badge);
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = '0';
  slider.max = '10';
  slider.step = '1';
  slider.value = String(cur);
  slider.className = 'agent-delay-slider';
  slider.setAttribute('aria-label', 'Auto-send grace period delay in minutes');
  slider.oninput = () => {
    badge.textContent = formatDelayLabel(Number(slider.value) || 0);
  };
  slider.onchange = () => {
    const val = Math.max(0, Math.min(10, Math.round(Number(slider.value) || 0)));
    badge.textContent = formatDelayLabel(val);
    onSave(val);
  };
  const ticks = create('div', '', 'agent-delay-ticks');
  for (const t of ['0m', '2m', '5m', '8m', '10m']) ticks.append(create('span', t));
  wrap.append(head, slider, ticks);
  return wrap;
}

function isValidOutreachEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

function agentWorkerWakeNotice(wake) {
  if (wake?.enqueued) return wake.mode === 'local' ? 'The local worker was woken.' : 'The background worker was queued to start.';
  return `The run is queued, but the worker could not be woken${wake?.reason ? `: ${wake.reason}` : '.'}`;
}

async function sendToAgentStudio(item, triggerBtn = null) {
  if (!item || !currentUser) return;
  if (triggerBtn) triggerBtn.disabled = true;
  try {
    const existing = leads.find(l => l.id === item.id) || duplicate(item);
    const payload = existing
      ? { action: 'start', leadId: existing.id }
      : {
          action: 'start',
          business: {
            name: String(item.name || '').trim(),
            website: String(item.website || '').trim(),
            city: String(item.city || item.registeredLocation || '').trim(),
            industry: String(item.industry || '').trim(),
            address: String(item.address || '').trim(),
            email: String(item.email || '').trim(),
            phone: String(item.phone || '').trim(),
            source: String(item.source || '').trim()
          }
        };
    const result = await api('/api/agents/runs', payload);
    if (!existing && result.savedLeadId) {
      const savedCopy = {
        ...item,
        id: result.savedLeadId,
        savedAt: item.savedAt || Date.now(),
        folder: item.folder || 'Agent Studio',
        threads: Array.isArray(item.threads) ? item.threads : [],
        notes: item.notes || ''
      };
      delete savedCopy.scanning;
      delete savedCopy.scanned;
      leads.unshift(savedCopy);
      persist();
    }
    selectedAgentRunId = result.run.id;
    selectedAgentTab = 'studio';
    if (dialog.open) dialog.close();
    if (location.hash === '#agents') {
      await renderAgentStudio();
    } else {
      location.hash = '#agents';
    }
    if (result.workerWake && !result.workerWake.enqueued) {
      report(agentWorkerWakeNotice(result.workerWake));
      return;
    }
    report(
      result.reused
        ? `Opened active Agent Studio investigation for ${item.name || 'this business'}. ${agentWorkerWakeNotice(result.workerWake)}`
        : `Sent ${item.name || 'business'} to Agent Studio. ${agentWorkerWakeNotice(result.workerWake)}`
    );
  } catch (error) {
    report(error.message, true);
  } finally {
    if (triggerBtn) triggerBtn.disabled = false;
  }
}

function getSavedLeadFoldersSummary() {
  const folderMap = new Map();
  for (const l of leads) {
    const fName = (l.folder || '').trim() || 'General / Manual';
    const entry = folderMap.get(fName) || { name: fName, count: 0, latest: 0 };
    entry.count++;
    entry.latest = Math.max(entry.latest, Number(l.savedAt) || 0);
    folderMap.set(fName, entry);
  }
  return [...folderMap.values()].sort((a, b) => b.latest - a.latest);
}

function openResearchQueue(opts = {}) {
  if (opts.view) researchView = opts.view;
  if (opts.batchId !== undefined) selectedResearchBatchId = opts.batchId;
  if (opts.stageFilter !== undefined) researchProgressStageFilter = opts.stageFilter;
  selectedAgentTab = 'scheduled';
  if (location.hash === '#agents') renderAgentStudio();
  else location.hash = '#agents';
}

async function openFolderResearchModal(initialFolderName = '', onStarted = null) {
  if (!currentUser) return;
  const folderSummaries = getSavedLeadFoldersSummary();
  if (!leads.length || !folderSummaries.length) {
    report('Save at least one business folder in Saved Leads before starting folder research.', true);
    return;
  }
  const cfg = getResearchConfig();
  let chosenFolder = initialFolderName && (initialFolderName === '__all__' || folderSummaries.some(f => f.name === initialFolderName))
    ? initialFolderName
    : folderSummaries[0].name;
  let chosenMode = cfg.defaultMode === 'deep' ? 'deep' : 'standard';
  let excludeTerms = cfg.defaultExcludeTerms || '';

  const wrap = create('div', '', 'stack folder-intake-modal');
  const introNote = create('p', 'Creates a point-in-time snapshot of the selected folder. Leads added to the folder later will leave this batch alone.', 'small');

  const controlsGrid = create('div', '', 'grid-2');
  const folderOptions = Object.fromEntries([
    ...folderSummaries.map(f => [f.name, `${f.name} (${f.count} saved)`]),
    ...(folderSummaries.length > 1 ? [['__all__', `All Saved Leads (${leads.length} total)`]] : [])
  ]);
  const folderPicker = selectField('Saved Leads Folder', 'folderName', folderOptions, chosenFolder);
  const modePicker = selectField('Research Mode', 'mode', {
    standard: 'Standard Research (Fast · 1 pass + draft)',
    deep: 'Deep Research (Multi-run · Deep crawl + Web/Reviews + MX)'
  }, chosenMode);
  controlsGrid.append(folderPicker, modePicker);

  const excludeField = field('Exclude terms for this batch (optional)', 'excludeTerms', excludeTerms, {
    placeholder: 'e.g. directory, wikipedia, association, gov',
    maxLength: 300
  });

  const previewHost = create('div', '', 'folder-preview-box');
  const feedbackEl = create('p', '', 'small');
  const footerActs = create('div', '', 'actions folder-intake-actions');
  const cancelBtn = button('Cancel', () => dialog.close(), true);
  const startBtn = btnWithIcon('sparkles', 'Start research', async () => {
    startBtn.disabled = true;
    feedbackEl.textContent = 'Creating folder snapshot and queuing businesses…';
    try {
      await workspaceWrite;
      const res = await api('/api/research/jobs', {
        action: 'start_folder',
        folderName: chosenFolder,
        mode: chosenMode,
        excludeTerms
      });
      if (res.batch) {
        const cur = Array.isArray(settings.researchBatches) ? settings.researchBatches : [];
        settings.researchBatches = [res.batch, ...cur.filter(b => b.id !== res.batch.id)];
      }
      dialog.close();
      report(`Started research batch "${res.batch?.folderName || chosenFolder}" (${res.queuedCount} queued, ${res.linkedCount} linked, ${res.skippedCount} skipped).`);
      if (typeof onStarted === 'function') {
        await onStarted(res.batch);
      } else {
        openResearchQueue({ view: 'batches', batchId: res.batch?.id || '' });
      }
    } catch (err) {
      feedbackEl.textContent = err.message;
      startBtn.disabled = false;
    }
  });
  footerActs.append(cancelBtn, startBtn);

  let previewReqSeq = 0;
  async function loadPreview() {
    const seq = ++previewReqSeq;
    startBtn.disabled = true;
    feedbackEl.textContent = '';
    previewHost.replaceChildren(create('p', 'Checking folder against saved leads, active research jobs, and Gmail history…', 'small'));
    try {
      await workspaceWrite;
      const { preview } = await api('/api/research/jobs', {
        action: 'preview_folder',
        folderName: chosenFolder,
        mode: chosenMode,
        excludeTerms
      });
      if (seq !== previewReqSeq) return;

      const statsGrid = create('div', '', 'folder-preview-kpis');
      const makeStat = (num, label, sub, toneClass) => {
        const box = create('div', '', `folder-preview-kpi ${toneClass}`);
        box.append(create('strong', String(num)), create('span', label));
        if (sub) box.append(create('small', sub));
        return box;
      };
      statsGrid.append(
        makeStat(preview.willQueueCount, 'Will be queued', chosenMode === 'deep' ? 'Multi-run Deep Research' : 'Standard background run', 'tone-queue'),
        makeStat(preview.alreadyInResearchCount, 'Already in research', 'Linked to batch (no duplicate work)', 'tone-linked'),
        makeStat(preview.excludedOrContactedCount, 'Excluded / Contacted', [
          preview.breakdown?.previouslyContacted ? `${preview.breakdown.previouslyContacted} contacted` : '',
          preview.breakdown?.suppressedOrBounced ? `${preview.breakdown.suppressedOrBounced} suppressed/bounced` : '',
          preview.breakdown?.activeInvestigation ? String(preview.breakdown.activeInvestigation)+' already investigating' : '',
          preview.breakdown?.excludedByTerms ? `${preview.breakdown.excludedByTerms} term excluded` : ''
        ].filter(Boolean).join(' · ') || 'Skipped automatically', 'tone-skipped')
      );

      const cap = preview.capacityEstimate || {};
      const capBanner = create('div', '', 'folder-preview-capacity');
      const actionableTotal = preview.willQueueCount + preview.alreadyInResearchCount;
      const drainCopy = cap.unpausedActiveJobs > 0
        ? `Estimated drain: ~${cap.estimatedScheduledDays} scheduled day${cap.estimatedScheduledDays === 1 ? '' : 's'} at ${cap.dailyLimit}/day limit (${cap.runsToday}/${cap.dailyLimit} used today · up to ${cap.jobsPerCronTick || 4} jobs per processing check).`
        : `Daily capacity: ${cap.runsToday || 0}/${cap.dailyLimit || cfg.dailyLimit} used today.`;
      capBanner.append(
        iconEl('clock', 15),
        create('span', drainCopy)
      );

      previewHost.replaceChildren(statsGrid, capBanner);
      if (preview.duplicateInFolderCount > 0) {
        previewHost.append(create('p', `Deduplicated ${preview.duplicateInFolderCount} duplicate business entry/entries inside this folder.`, 'small'));
      }

      const samplesWrap = create('div', '', 'stack');
      if (preview.willQueueSample?.length) {
        const det = create('details', '', 'research-findings');
        det.append(create('summary', `Businesses to queue (${preview.willQueueCount})`));
        const ul = create('ul', '', 'preview-sample-list');
        for (const item of preview.willQueueSample) {
          ul.append(create('li', [item.name, item.city, item.website].filter(Boolean).join(' · ')));
        }
        if (preview.willQueueCount > preview.willQueueSample.length) {
          ul.append(create('li', `+ ${preview.willQueueCount - preview.willQueueSample.length} more…`));
        }
        det.append(ul);
        samplesWrap.append(det);
      }
      if (preview.alreadyInResearchSample?.length) {
        const det = create('details', '', 'research-findings');
        det.append(create('summary', `Existing jobs linked to batch (${preview.alreadyInResearchCount})`));
        const ul = create('ul', '', 'preview-sample-list');
        for (const item of preview.alreadyInResearchSample) {
          ul.append(create('li', `${item.name}${item.city ? ` (${item.city})` : ''} — currently ${item.stage}`));
        }
        det.append(ul);
        samplesWrap.append(det);
      }
      if (preview.excludedSample?.length) {
        const det = create('details', '', 'research-findings');
        det.append(create('summary', `Excluded or previously contacted (${preview.excludedOrContactedCount})`));
        const ul = create('ul', '', 'preview-sample-list');
        for (const item of preview.excludedSample) {
          ul.append(create('li', `${item.name}${item.city ? ` (${item.city})` : ''} — ${item.reason}`));
        }
        det.append(ul);
        samplesWrap.append(det);
      }
      if (samplesWrap.childNodes.length) previewHost.append(samplesWrap);

      if (actionableTotal === 0) {
        feedbackEl.textContent = 'All businesses in this folder were already contacted or excluded.';
        startBtn.disabled = true;
      } else {
        startBtn.disabled = false;
      }
    } catch (err) {
      if (seq !== previewReqSeq) return;
      previewHost.replaceChildren(create('p', err.message, 'small'));
      startBtn.disabled = true;
    }
  }

  folderPicker.lastChild.onchange = () => { chosenFolder = folderPicker.lastChild.value; loadPreview(); };
  modePicker.lastChild.onchange = () => { chosenMode = modePicker.lastChild.value; loadPreview(); };
  let excludeTimer = null;
  excludeField.lastChild.oninput = () => {
    excludeTerms = excludeField.lastChild.value;
    clearTimeout(excludeTimer);
    excludeTimer = setTimeout(loadPreview, 350);
  };

  wrap.append(introNote, controlsGrid, excludeField, previewHost, feedbackEl, footerActs);
  show('Schedule folder research', wrap);
  await loadPreview();
}

async function renderResearchQueue(page = $('#research-content')) {
  const endpoint = '/api/research/jobs';
  if (!page || !currentUser) return;
  const ownerId = currentUser.id;
  clearInterval(researchPollTimer);
  let snapshot = '';
  let searchValue = '';
  let submitting=false;

  const heading = create('header', '', 'research-header');
  const title = create('h2', 'Scheduled research');
  title.id = 'research-title';
  const intro = create('div', '', 'research-intro');
  intro.append(title, create('p', 'Schedule research for saved folders, track existing jobs, and review prepared drafts. Full investigations are available in Studio.', 'small'));
  const actions = create('div', '', 'actions');
  heading.append(intro, actions);

  const content = create('div', '', 'research-workspace');
  const feedback = loadingSkeleton('Loading scheduled research');
  page.replaceChildren(heading, feedback, content);

  actions.append(
    button('Recurring matches', openRecurringDiscovery, true),
    btnWithIcon('settings', 'Research settings', () => {
      settingsTab = 'research';
      location.hash = '#settings';
      renderSettings();
    }, 'btn-soft')
  );

  async function update(input, trigger, successMsg = '') {
    if(submitting)return null;submitting=true;
    if (trigger) trigger.disabled = true;
    try {
      const res = await api(endpoint, input);
      if (res?.config) {
        settings.researchConfig = { ...getResearchConfig(), ...res.config };
        if (currentUser?.id) localStorage.setItem(userSettingsKey(currentUser.id), JSON.stringify(settings));
      }
      await render();
      if (successMsg) { feedback.textContent = successMsg; feedback.hidden = false; }
      return res;
    } catch (error) {
      feedback.textContent = error.message;
      feedback.hidden = false;
      feedback.setAttribute('aria-label', 'Scheduled research action failed');
      report(error.message, true);
      return null;
    } finally {
      submitting=false;
      if (trigger) trigger.disabled = false;
    }
  }

  function canPoll() {
    return content.isConnected && currentUser?.id === ownerId && location.hash === '#agents' && selectedAgentTab === 'scheduled' &&
      !document.hidden && !dialog.open && !content.contains(document.activeElement) && !submitting;
  }

  async function render(poll = false) {
    const payload = await api(endpoint);
    if (!content.isConnected || currentUser?.id !== ownerId || selectedAgentTab!=='scheduled') return;
    const jobs = Array.isArray(payload.jobs) ? payload.jobs : [];
    const batches = Array.isArray(payload.batches) ? payload.batches : [];
    const config = { ...defaultResearchConfig, ...(payload.config || {}) };
    const schedule = payload.schedule || { run_time: config.runTime, time_zone: config.timeZone, last_run_on: null };
    const capacity = payload.capacity || {
      dailyLimit: config.dailyLimit,
      runsToday: 0,
      remainingToday: config.dailyLimit,
      paused: config.paused,
      jobsPerCronTick: 4,
      unpausedActiveJobs: jobs.filter(j => ['queued', 'evidence'].includes(j.stage)).length,
      pausedActiveJobs: 0,
      estimatedScheduledDays: 0,
      estimatedWorkerTicks: 0,
      nextWindowLabel: ''
    };
    settings.researchConfig = config;
    if (selectedResearchBatchId && !batches.some(b => b.id === selectedResearchBatchId)) {
      selectedResearchBatchId = '';
    }

    const nextSnapshot = JSON.stringify([jobs, batches, config, capacity, jobs.map(job => Date.parse(job.lease_until) > Date.now())]);
    if (poll && (!canPoll() || nextSnapshot === snapshot)) return;
    snapshot = nextSnapshot;
    feedback.textContent = '';

    const clock = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: config.timeZone || schedule.time_zone || 'UTC' });
    const formatTs = ts => {
      const ms = typeof ts === 'number' ? ts : Date.parse(ts || '');
      return Number.isFinite(ms) ? clock.format(ms) : '—';
    };

    const selectedBatch = selectedResearchBatchId ? batches.find(b => b.id === selectedResearchBatchId) : null;
    const selectedBatchFingerprints = selectedBatch
      ? new Set((selectedBatch.items || []).filter(i => i.intakeState !== 'skipped').map(i => i.fingerprint))
      : null;
    const scopedJobs = selectedBatchFingerprints
      ? jobs.filter(j => selectedBatchFingerprints.has(j.fingerprint))
      : jobs;

    // 1. Top 5 KPI Metrics — Explicitly keeping "Research complete" and "Emails sent" separate!
    const inQueueCount = scopedJobs.filter(j => ['queued', 'evidence'].includes(j.stage)).length;
    const readyCount = scopedJobs.filter(j => j.stage === 'ready').length;
    const sentCount = scopedJobs.filter(j => j.stage === 'sent').length;
    const researchCompleteCount = readyCount + sentCount;
    const attentionCount = scopedJobs.filter(j => ['review', 'failed'].includes(j.stage)).length;

    const metrics = create('div', '', 'research-metrics research-metrics-5');
    for (const [key, val, label, sub, icon, tone, onClick] of [
      ['active', inQueueCount, 'In queue', capacity.pausedActiveJobs ? `${capacity.pausedActiveJobs} paused` : 'Waiting or collecting sources', 'clock', 'active', () => { researchView = 'progress'; researchProgressStageFilter = 'active'; render(); }],
      ['complete', researchCompleteCount, 'Research complete', `${readyCount} unsent · ${sentCount} sent`, 'checkCircle', 'ready', () => { researchView = 'progress'; researchProgressStageFilter = 'complete'; render(); }],
      ['ready', readyCount, 'Drafts to review', 'Awaiting your review', 'mail', 'ready', () => { researchView = 'drafts'; render(); }],
      ['attention', attentionCount, 'Needs attention', 'Contact, angle, or retry needed', 'alertCircle', 'review', () => { researchView = 'attention'; render(); }],
      ['sent', sentCount, 'Emails sent', 'Confirmed Gmail threads', 'send', 'sent', () => { researchView = 'sent'; render(); }]
    ]) {
      const metric = create('button', '', `surface research-metric research-${tone} clickable-metric`);
      metric.type = 'button';
      metric.dataset.metric = key;
      const mark = create('span', '', 'research-metric-icon');
      mark.append(iconEl(icon, 17));
      metric.append(mark, create('strong', String(val)), create('span', label), create('small', sub, 'research-metric-sub'));
      metric.onclick = onClick;
      metrics.append(metric);
    }

    // 2. Daily Capacity, Worker Pace & Drain Estimate Banner
    const capBar = create('section', '', 'surface research-capacity-bar');
    const capLeft = create('div', '', 'research-capacity-info');
    const usedPct = Math.min(100, Math.round(((capacity.runsToday || 0) / Math.max(1, capacity.dailyLimit || 20)) * 100));
    const capTitleRow = create('div', '', 'research-capacity-head');
    capTitleRow.append(
      create('strong', `Today's research: ${capacity.runsToday} of ${capacity.dailyLimit} businesses researched`),
      create('span', config.paused ? 'Paused' : `${capacity.remainingToday} left today`, config.paused ? 'pill wait' : (capacity.remainingToday === 0 ? 'pill warn' : 'pill'))
    );
    const meterTrack = create('div', '', 'research-meter-track');
    const meterFill = create('div', '', 'research-meter-fill');
    meterFill.style.width = `${usedPct}%`;
    meterTrack.append(meterFill);

    const drainSummary = capacity.unpausedActiveJobs > 0
      ? `Drain estimate: ~${capacity.estimatedScheduledDays} scheduled day${capacity.estimatedScheduledDays === 1 ? '' : 's'} for ${capacity.unpausedActiveJobs} queued business${capacity.unpausedActiveJobs === 1 ? '' : 'es'} (~${capacity.estimatedWorkerTicks} processing check${capacity.estimatedWorkerTicks === 1 ? '' : 's'} at up to ${capacity.jobsPerCronTick || 4} businesses per check${capacity.deepActiveJobs ? ` · ${capacity.deepActiveJobs} Deep multi-run` : ''}).`
      : 'No active backlog waiting to drain.';
    capLeft.append(
      capTitleRow,
      meterTrack,
      create('p', `${drainSummary} ${capacity.nextWindowLabel || ''}`.trim(), 'small')
    );

    const capRight = create('div', '', 'actions research-capacity-actions');
    capRight.append(
      button(config.paused ? 'Resume research' : 'Pause research', ev =>
        update({ action: 'save_config', paused: !config.paused }, ev.currentTarget, config.paused ? 'Scheduled research resumed.' : 'Scheduled research paused.'),
        config.paused ? '' : 'btn-soft'),
      button('Schedule & limits', () => {
        settingsTab = 'research';
        location.hash = '#settings';
        renderSettings();
      }, true)
    );
    capBar.append(capLeft, capRight);

    // 3. Sidebar ("Add to queue" with BOTH Research this folder + Queue a single business + Schedule & Pacing summary)
    const addQueuePanel = create('div', '', 'surface research-settings stack');
    addQueuePanel.append(create('h2', 'Schedule a folder'));

    // 3a. Research this folder under Add to queue!
    const folderIntakeBox = create('div', '', 'research-intake-block stack');
    folderIntakeBox.append(
      create('strong', 'Research a Saved Leads folder'),
      create('p', 'Preview queued, linked, and excluded businesses and track folder-wide progress.', 'small')
    );
    const folderSummaries = getSavedLeadFoldersSummary();
    if (folderSummaries.length) {
      const fSelect = selectField('Folder', 'intake-folder', Object.fromEntries([
        ...folderSummaries.map(f => [f.name, `${f.name} (${f.count})`]),
        ...(folderSummaries.length > 1 ? [['__all__', `All Saved Leads (${leads.length})`]] : [])
      ]), folderSummaries[0].name);
      const previewFolderBtn = btnWithIcon('folder', 'Schedule folder research', () => {
        openFolderResearchModal(fSelect.lastChild.value, async (batch) => {
          if (batch?.id) {
            selectedResearchBatchId = batch.id;
            researchView = 'batches';
          }
          await render();
        });
      });
      folderIntakeBox.append(fSelect, previewFolderBtn);
    } else {
      folderIntakeBox.append(
        create('p', 'No saved folders yet. Discover and save businesses first.', 'small'),
        button('Find Businesses', () => { location.hash = '#discover'; }, 'btn-soft')
      );
    }
    addQueuePanel.append(folderIntakeBox);

    addQueuePanel.append(create('p','To investigate one business immediately, use the Studio tab. Existing individual scheduled jobs remain visible here.','small'));

    // 4. Main Multi-View Feed
    const feed = create('section', '', 'surface research-feed');

    // View Tabs Header
    const viewTabs = create('div', '', 'research-view-tabs');
    viewTabs.setAttribute('role', 'tablist');
    for (const [vKey, vLabel, vCount] of [
      ['batches', 'Folder batches', batches.length],
      ['progress', 'Business progress', scopedJobs.length],
      ['drafts', 'Drafts to review', readyCount],
      ['attention', 'Needs attention', attentionCount],
      ['sent', 'Sent mail', sentCount]
    ]) {
      const tabBtn = create('button', '', 'research-view-tab' + (researchView === vKey ? ' active' : ''));
      tabBtn.type = 'button';
      tabBtn.setAttribute('role', 'tab');
      tabBtn.setAttribute('aria-selected', String(researchView === vKey));
      tabBtn.append(document.createTextNode(vLabel), create('span', String(vCount), 'research-tab-badge'));
      tabBtn.onclick = () => {
        researchView = vKey;
        render();
      };
      viewTabs.append(tabBtn);
    }

    // Toolbar (Search + Folder Batch Filter)
    const toolbar = create('div', '', 'research-toolbar');
    const toolbarLeft = create('div', '', 'actions');
    if (batches.length > 0 && researchView !== 'batches') {
      const batchFilterSelect = create('select', '', 'inline-select');
      batchFilterSelect.setAttribute('aria-label', 'Filter by folder batch');
      batchFilterSelect.add(new Option('All folder batches & single jobs', ''));
      for (const b of batches) {
        batchFilterSelect.add(new Option(`Batch: ${b.folderName} (${b.counts?.businessesQueued || 0})`, b.id));
      }
      batchFilterSelect.value = selectedResearchBatchId;
      batchFilterSelect.onchange = () => {
        selectedResearchBatchId = batchFilterSelect.value;
        render();
      };
      toolbarLeft.append(batchFilterSelect);
      if (selectedBatch) {
        toolbarLeft.append(button('Clear batch filter', () => { selectedResearchBatchId = ''; render(); }, 'link-btn'));
      }
    } else {
      const viewHeadings = {
        batches: 'Folder batches',
        progress: 'Business progress',
        drafts: 'Drafts to review (Gmail approval)',
        attention: 'Needs attention',
        sent: 'Sent mail'
      };
      toolbarLeft.append(create('h2', viewHeadings[researchView] || 'Scheduled research'));
    }

    const search = create('input');
    search.type = 'search';
    search.value = searchValue;
    search.placeholder = researchView === 'batches' ? 'Search folders…' : 'Search businesses, city, email…';
    search.setAttribute('aria-label', 'Search research items');
    toolbar.append(toolbarLeft, search);

    const subBar = create('div', '', 'research-subbar');
    const list = create('div', '', 'research-list');

    function computeNextEligibleRunLabel(job, running) {
      if (running) return 'Running right now';
      if (['ready', 'sent', 'cancelled'].includes(job.stage)) return '—';
      if (['review', 'failed'].includes(job.stage)) return 'Waiting for your action or retry';
      if (job.pausedByBatch) return 'Paused (Folder batch is paused)';
      if (config.paused) return 'Paused (Worker paused in Settings)';
      const dueMs = Date.parse(job.next_run_at || '');
      if (Number.isFinite(dueMs) && dueMs > Date.now() + 30000) {
        return `Backoff until ${formatTs(dueMs)}`;
      }
      if (capacity.remainingToday <= 0) {
        return `Tomorrow at ${config.runTime} (${config.timeZone}) — daily limit reached`;
      }
      return capacity.windowOpenNow
        ? 'Next 5-min processing check'
        : `Scheduled ${config.runTime} (${config.timeZone})`;
    }

    function findOrPrepareLeadForJob(job, email) {
      if (email) upsertLeadIntoFolder({ ...job.business, email }, job.batches?.[0]?.folderName || 'Scheduled research');
      const lead = duplicate(job.business);
      if (lead && email && !lead.email) lead.email = email;
      return lead;
    }

    // VIEW 1: FOLDER BATCHES
    function renderBatchesView() {
      subBar.hidden = true;
      const q = norm(search.value);
      const filteredBatches = batches.filter(b => !q || norm(b.folderName).includes(q));
      if (!filteredBatches.length) {
        list.replaceChildren(empty(
          'folder',
          batches.length ? 'No matching folder batches' : 'No folder batches yet',
          batches.length
            ? 'Try clearing your search query.'
            : 'Click "Research this folder" above or inside any Saved Leads folder to research a whole folder and track batch progress.'
        ));
        return;
      }

      const cards = filteredBatches.map(b => {
        const c = b.counts || {};
        const card = create('article', '', 'research-batch-card');
        const head = create('div', '', 'research-job-head');
        const titleRow = create('div', '', 'actions');
        titleRow.append(
          iconEl('folder', 18),
          create('h3', b.folderName),
          create('span', b.mode === 'deep' ? 'Deep Research' : 'Standard', b.mode === 'deep' ? 'pill' : 'pill neutral'),
          create('span', b.status === 'paused' ? 'Batch Paused' : 'Active', b.status === 'paused' ? 'pill wait' : 'research-status research-ready')
        );
        const batchActs = create('div', '', 'actions');
        batchActs.append(
          button(b.status === 'paused' ? 'Resume batch' : 'Pause batch', ev =>
            update({ action: b.status === 'paused' ? 'resume_batch' : 'pause_batch', batchId: b.id }, ev.currentTarget,
              b.status === 'paused' ? `Resumed "${b.folderName}".` : `Paused "${b.folderName}". Completed dossiers remain available.`),
            b.status === 'paused' ? '' : 'btn-soft'),
          button('Remove record', ev => {
            update({ action: 'delete_batch', batchId: b.id }, ev.currentTarget, `Removed batch record "${b.folderName}".`);
          }, true)
        );
        head.append(titleRow, batchActs);

        const meta = create('p', `Snapshot started ${formatTs(b.createdAt)} · ${c.totalSnapshot || 0} total in folder snapshot · ${c.researchComplete || 0} research complete (${c.readyToReview || 0} unsent, ${c.sent || 0} sent)`, 'small');

        // Exact metrics requested: Folder name, businesses queued, in progress, ready to review, sent, skipped, and failed (+ needs attention)
        const grid = create('div', '', 'batch-stats-grid');
        for (const [lbl, val, targetView, stageFilt] of [
          ['Queued', c.businessesQueued || 0, 'progress', 'all'],
          ['In progress', c.activeRemaining || 0, 'progress', 'active'],
          ['Ready to review', c.readyToReview || 0, 'drafts', ''],
          ['Sent', c.sent || 0, 'sent', ''],
          ['Needs attention', c.needsAttention || 0, 'attention', ''],
          ['Skipped', c.skipped || 0, 'progress', 'history'],
          ['Failed', c.failed || 0, 'attention', '']
        ]) {
          const cell = create('button', '', 'batch-stat-cell');
          cell.type = 'button';
          cell.append(create('strong', String(val)), create('small', lbl));
          cell.onclick = () => {
            selectedResearchBatchId = b.id;
            researchView = targetView;
            if (stageFilt) researchProgressStageFilter = stageFilt;
            render();
          };
          grid.append(cell);
        }

        const progTrack = create('div', '', 'research-meter-track');
        const progFill = create('div', '', 'research-meter-fill');
        progFill.style.width = `${c.completionPct || 0}%`;
        progTrack.append(progFill);

        const quickLinks = create('div', '', 'actions');
        quickLinks.append(
          button(`View progress (${c.businessesQueued || 0})`, () => { selectedResearchBatchId = b.id; researchView = 'progress'; researchProgressStageFilter = 'all'; render(); }, 'btn-soft'),
          ...(c.readyToReview > 0 ? [button(`Review drafts (${c.readyToReview})`, () => { selectedResearchBatchId = b.id; researchView = 'drafts'; render(); })] : []),
          ...((c.needsAttention + c.failed) > 0 ? [button(`Tend to issues (${c.needsAttention + c.failed})`, () => { selectedResearchBatchId = b.id; researchView = 'attention'; render(); }, 'btn-soft')] : []),
          ...(c.sent > 0 ? [button(`View sent mail (${c.sent})`, () => { selectedResearchBatchId = b.id; researchView = 'sent'; render(); }, true)] : [])
        );

        card.append(head, meta, progTrack, grid, quickLinks);
        return card;
      });
      list.replaceChildren(...cards);
    }

    // VIEW 2: BUSINESS PROGRESS
    function renderProgressView(limit = 15) {
      subBar.hidden = false;
      subBar.replaceChildren();
      const stageGroups = {
        all: ['queued', 'evidence', 'ready', 'review', 'failed', 'sent', 'cancelled'],
        active: ['queued', 'evidence'],
        complete: ['ready', 'sent'],
        ready: ['ready'],
        attention: ['review', 'failed'],
        sent: ['sent'],
        history: ['cancelled']
      };
      for (const [grp, lbl] of [
        ['all', 'All jobs'],
        ['active', 'In queue / Running'],
        ['complete', 'Research complete'],
        ['ready', 'Unsent drafts'],
        ['attention', 'Needs attention'],
        ['sent', 'Emails sent'],
        ['history', 'Skipped / Cancelled']
      ]) {
        const pillBtn = button(lbl, () => {
          researchProgressStageFilter = grp;
          renderProgressView(15);
        }, 'secondary');
        pillBtn.setAttribute('aria-pressed', String(researchProgressStageFilter === grp));
        subBar.append(pillBtn);
      }

      const q = norm(search.value);
      const allowedStages = stageGroups[researchProgressStageFilter] || stageGroups.all;
      const filtered = scopedJobs.filter(job =>
        allowedStages.includes(job.stage) &&
        (!q || [job.business?.name, job.business?.city, job.business?.industry, job.dossier?.contact?.email].some(v => norm(v).includes(q)))
      );

      if (!filtered.length) {
        list.replaceChildren(empty('search', scopedJobs.length ? 'No matching businesses' : 'No scheduled research yet',
          scopedJobs.length ? 'Try another filter or search query.' : 'Select a saved folder to schedule research.'));
        return;
      }

      const stageNames = {
        queued: 'Queued',
        evidence: 'Sources collected',
        ready: 'Research complete · Draft ready',
        review: 'Needs attention',
        failed: 'Failed',
        cancelled: 'Skipped / Cancelled',
        sent: 'Email sent'
      };

      const cards = filtered.slice(0, limit).map(job => {
        const card = create('article', '', 'research-job');
        const running = Date.parse(job.lease_until) > Date.now();
        const isDeep = job.research_mode === 'deep';
        const evPass = job.evidenceMeta?.pass || (job.dossier?.diagnostics?.passesCompleted) || (job.stage === 'queued' ? 0 : 1);
        const targetPasses = isDeep ? 2 : 1;

        const stageLabel = job.pausedByBatch && ['queued', 'evidence'].includes(job.stage)
          ? 'Batch Paused'
          : running && job.stage === 'queued'
            ? (isDeep ? 'Collecting sources (Pass 1/2)' : 'Collecting sources')
            : running && job.stage === 'evidence'
              ? (job.evidenceMeta?.crawlIncomplete
                  ? `Crawling business pages (${job.evidenceMeta.pagesScanned || 0}/${job.evidenceMeta.crawlPageLimit || '…'})`
                  : isDeep && evPass < 2 ? 'Preparing external sources (Pass 2/2)' : 'Writing outreach draft')
              : running && job.stage === 'ready'
                ? 'Sending via Gmail'
                : (job.stage === 'evidence' && job.evidenceMeta?.crawlIncomplete
                    ? `Website crawl queued (${job.evidenceMeta.pagesScanned || 0}/${job.evidenceMeta.crawlPageLimit || '…'})`
                    : job.stage === 'evidence' && isDeep && evPass < 2
                    ? 'Pass 1/2 checkpointed'
                    : stageNames[job.stage]);

        const toneGroup = ['queued', 'evidence'].includes(job.stage) ? 'active'
          : job.stage === 'ready' ? 'ready'
          : job.stage === 'sent' ? 'sent'
          : ['review', 'failed'].includes(job.stage) ? 'review'
          : 'history';

        const head = create('div', '', 'research-job-head');
        const nameWrap = create('div', '', 'research-job-name');
        nameWrap.append(makeAvatar(job.business), create('h3', job.business.name));
        if (isDeep) nameWrap.append(create('span', 'Deep', 'pill'));
        for (const b of (job.batches || []).slice(0, 2)) {
          const bPill = create('span', b.folderName, 'pill neutral');
          nameWrap.append(bPill);
        }
        head.append(nameWrap, create('span', stageLabel, `research-status research-${toneGroup}`));
        card.append(head);

        const subLine = [job.business.industry, job.business.city].filter(Boolean).join(' · ');
        const siteLink = website(job.business.website, 'Website');
        if (subLine || siteLink) {
          const p = create('p', subLine + (subLine && siteLink ? ' · ' : ''), 'small');
          if (siteLink) p.append(siteLink);
          card.append(p);
        }

        // 4-Milestone Step Bar
        const progress = create('ol', '', 'research-progress');
        progress.setAttribute('aria-label', 'Research progress');
        const sourceCount = job.dossier?.sourceCount ?? job.evidenceMeta?.sourceCount ?? 0;
        for (const [step, label, complete] of [
          ['queued', 'Queued', true],
          ['evidence', job.evidenceMeta?.crawlIncomplete
            ? `Website pages (${job.evidenceMeta.pagesScanned || 0}/${job.evidenceMeta.crawlPageLimit || '…'})`
            : isDeep ? `Sources (${Math.min(evPass, targetPasses)}/${targetPasses} runs)` : 'Sources collected', job.stage === 'evidence' || sourceCount > 0 || ['ready', 'sent'].includes(job.stage)],
          ['ready', 'Research complete', ['ready', 'sent'].includes(job.stage)],
          ['sent', 'Email sent', job.stage === 'sent']
        ]) {
          const milestone = create('li', label, complete ? 'complete' : '');
          if (step === job.stage) milestone.setAttribute('aria-current', 'step');
          progress.append(milestone);
        }
        card.append(progress);

        // Structured Telemetry Strip: Current step, Source count, Last update, Next eligible run
        const metaStrip = create('div', '', 'research-telemetry-grid');
        const unavailableWebsitePages = job.evidenceMeta?.crawlFailedPageCount || job.evidenceMeta?.websiteUnavailablePages || 0;
        const srcDetail = job.evidenceMeta?.crawlIncomplete
          ? `${job.evidenceMeta.pagesScanned || 0} pages visited · ${job.evidenceMeta.crawlQueueRemaining || 0} queued${unavailableWebsitePages ? ` · ${unavailableWebsitePages} unavailable` : ''}`
          : sourceCount > 0
          ? `${sourceCount} source${sourceCount === 1 ? '' : 's'}${job.dossier?.diagnostics ? ` (${job.dossier.diagnostics.websiteSourcesCount || 0} site · ${job.dossier.diagnostics.externalSourcesCount || 0} web)` : ''}${unavailableWebsitePages ? ` · ${unavailableWebsitePages} website pages unavailable` : ''}`
          : (job.stage === 'queued' ? 'Pending crawl' : `0 readable sources${unavailableWebsitePages ? ` · ${unavailableWebsitePages} website pages unavailable` : ''}`);
        for (const [k, v] of [
          ['Current step', stageLabel],
          ['Sources reviewed', srcDetail],
          ['Last update', formatTs(job.updated_at || job.created_at)],
          ['Next eligible run', computeNextEligibleRunLabel(job, running)]
        ]) {
          const item = create('div', '', 'telemetry-cell');
          item.append(create('small', k), create('span', v));
          metaStrip.append(item);
        }
        card.append(metaStrip);

        // Attention / Error Callout with 1-click jump to "Needs attention"
        if (job.attention || job.last_error) {
          const alertBox = create('div', '', 'research-attention-callout');
          const txt = create('div');
          txt.append(
            create('strong', job.attention?.label || 'Needs attention'),
            create('p', job.attention?.headline || job.last_error, 'small')
          );
          alertBox.append(txt);
          if (['review', 'failed'].includes(job.stage)) {
            alertBox.append(button('Tend to this →', () => {
              researchView = 'attention';
              searchValue = job.business.name;
              render();
            }, 'btn-soft'));
          }
          card.append(alertBox);
        }

        if (job.dossier?.summary) card.append(create('p', job.dossier.summary));

        // Action row
        const actRow = create('div', '', 'actions');
        if (job.stage === 'ready' && !running) {
          actRow.append(button('Review & send draft →', () => {
            researchView = 'drafts';
            searchValue = job.business.name;
            render();
          }));
        }
        if (['queued', 'evidence'].includes(job.stage) && !running) {
          actRow.append(
            button('Run step now', ev => update({ action: 'run_now', fingerprint: job.fingerprint }, ev.currentTarget, `Queued ${job.business.name} for background research.`), 'btn-soft'),
            ...(!isDeep ? [button('Switch to Deep Research', ev => update({ action: 'upgrade_deep', fingerprint: job.fingerprint }, ev.currentTarget, `Upgraded ${job.business.name} to Deep Research.`), true)] : []),
            button('Cancel', ev => update({ action: 'cancel', fingerprint: job.fingerprint }, ev.currentTarget), true)
          );
        }
        if (['failed', 'review', 'cancelled'].includes(job.stage)) {
          actRow.append(
            button('Retry', ev => update({ action: 'retry', fingerprint: job.fingerprint }, ev.currentTarget, `Re-queued ${job.business.name}.`), 'btn-soft'),
            ...(!isDeep ? [button('Retry with Deep Research', ev => update({ action: 'upgrade_deep', fingerprint: job.fingerprint }, ev.currentTarget, `Queued ${job.business.name} for Deep Research.`), true)] : [])
          );
        }
        if (job.stage === 'sent' && job.receipt) {
          actRow.append(button('View sent receipt →', () => {
            researchView = 'sent';
            searchValue = job.business.name;
            render();
          }, 'btn-soft'));
        }
        if (actRow.childNodes.length) card.append(actRow);
        return card;
      });

      list.replaceChildren(...cards);
      if (filtered.length > limit) {
        list.append(button(`Show ${Math.min(15, filtered.length - limit)} more`, () => renderProgressView(limit + 15), true));
      }
    }

    // VIEW 3: DRAFTS TO REVIEW (Contact + Supporting Findings/Sources + Editable Email together, with Gmail approval)
    function renderDraftsView(limit = 10) {
      subBar.hidden = true;
      const q = norm(search.value);
      const drafts = scopedJobs.filter(job =>
        job.stage === 'ready' &&
        (!q || [job.business?.name, job.business?.city, job.dossier?.contact?.email, job.dossier?.outreach?.subject].some(v => norm(v).includes(q)))
      );

      if (!drafts.length) {
        list.replaceChildren(empty('mail', 'No drafts waiting for review',
          inQueueCount > 0
            ? `${inQueueCount} business${inQueueCount === 1 ? ' is' : 'es are'} currently in the queue. Completed drafts appear here for Gmail approval.`
            : 'Schedule a Saved Leads folder to prepare evidence-backed drafts.'));
        return;
      }

      const cards = drafts.slice(0, limit).map(job => {
        const dossier = job.dossier || {};
        const card = create('article', '', 'research-job research-draft-card');
        const head = create('div', '', 'research-job-head');
        const nameWrap = create('div', '', 'research-job-name');
        nameWrap.append(makeAvatar(job.business), create('h3', job.business.name));
        if (job.research_mode === 'deep') nameWrap.append(create('span', 'Deep Research', 'pill'));
        for (const b of (job.batches || []).slice(0, 2)) {
          nameWrap.append(create('span', b.folderName, 'pill neutral'));
        }
        head.append(nameWrap, create('span', 'Draft ready · Unsent', 'research-status research-ready'));
        card.append(head);

        // 1. Contact Block
        const contactBox = create('div', '', 'draft-review-section');
        const cHead = create('div', '', 'actions');
        cHead.append(create('strong', '1. Verified Contact'));
        if (dossier.contact?.mxValid) cHead.append(create('span', 'Mail domain valid', 'verify-pill verified'));
        if (dossier.contact?.url && dossier.contact.url.startsWith('http')) {
          const srcLink = website(dossier.contact.url, 'Contact source ↗');
          if (srcLink) cHead.append(srcLink);
        }
        contactBox.append(cHead);
        if (dossier.diagnostics?.contactExplanation) {
          contactBox.append(create('p', dossier.diagnostics.contactExplanation, 'small'));
        }

        const candidateList = Array.isArray(dossier.candidateContacts) ? dossier.candidateContacts : [];
        const toField = field('Recipient (To)', 'to', dossier.contact?.email || '', { type: 'email', required: true, maxLength: 254 });
        if (candidateList.length > 1) {
          const altRow = create('div', '', 'actions');
          altRow.append(create('small', 'Detected contacts:'));
          for (const cand of candidateList.slice(0, 5)) {
            const cBtn = button(`${cand.email}${cand.mxValid ? ' ✓' : ''}`, () => {
              toField.lastChild.value = cand.email;
            }, 'secondary');
            cBtn.style.padding = '3px 9px';
            cBtn.style.fontSize = '11.5px';
            altRow.append(cBtn);
          }
          contactBox.append(altRow);
        }
        contactBox.append(toField);

        // 2. Supporting Findings & Pitch Sources Block
        const findingsBox = create('div', '', 'draft-review-section');
        findingsBox.append(create('strong', `2. Evidence Supporting This Pitch (${dossier.findings?.length || 0} cited finding${(dossier.findings?.length || 0) === 1 ? '' : 's'})`));
        if (dossier.summary) findingsBox.append(create('p', dossier.summary));
        if (dossier.reason) findingsBox.append(create('p', `Why reach out: ${dossier.reason}`, 'small'));

        if (Array.isArray(dossier.findings) && dossier.findings.length) {
          const fStack = create('div', '', 'draft-findings-list');
          for (const f of dossier.findings) {
            const fItem = create('div', '', 'draft-finding-item');
            const fTop = create('div', '', 'actions');
            fTop.append(
              create('span', f.sourceKind && f.sourceKind !== 'website' ? `External ${f.sourceKind}` : 'Website', 'pill neutral'),
              create('strong', f.statement)
            );
            const src = website(f.url, f.sourceTitle ? `${f.sourceTitle.slice(0, 42)} ↗` : 'View source ↗');
            if (src) fTop.append(src);
            fItem.append(fTop, create('blockquote', `“${f.quote}”`));
            fStack.append(fItem);
          }
          findingsBox.append(fStack);
        }

        // 3. Inline Editable Email + Gmail Approval Controls
        const editorBox = create('form', '', 'draft-review-section stack');
        editorBox.append(create('strong', '3. Editable Outreach Email (Requires Your Approval to Send)'));
        const subjInput = field('Subject', 'subject', dossier.outreach?.subject || '', { required: true, maxLength: 160 });
        const bodyInput = field('Email message', 'body', dossier.outreach?.body || '', { type: 'textarea', required: true, maxLength: 16000 });
        bodyInput.lastChild.rows = 7;

        const inlineStatus = create('p', !account.mailbox ? 'Connect Gmail in Settings to approve and send directly.' : '', 'small');
        const btnRow = create('div', '', 'actions');
        const requestId = crypto.randomUUID();

        const approveSendBtn = btnWithIcon('send', 'Approve & Send via Gmail', null);
        approveSendBtn.type = 'submit';
        approveSendBtn.disabled = !account.mailbox;

        const saveEditsBtn = button('Save draft edits', async ev => {
          await update({
            action: 'save_draft',
            fingerprint: job.fingerprint,
            to: toField.lastChild.value.trim(),
            subject: subjInput.lastChild.value.trim(),
            body: bodyInput.lastChild.value.trim()
          }, ev.currentTarget, `Saved draft edits for ${job.business.name}.`);
        }, 'btn-soft');

        const fullComposerBtn = button('Full Composer (+ Attachments)', async () => {
          const email = toField.lastChild.value.trim();
          if (blocked(email)) return report('Outreach is stopped for this address.', true);
          const curSubj = subjInput.lastChild.value.trim();
          const curBody = bodyInput.lastChild.value.trim();
          if (email !== dossier.contact?.email || curSubj !== dossier.outreach?.subject || curBody !== dossier.outreach?.body) {
            await api(endpoint, { action: 'save_draft', fingerprint: job.fingerprint, to: email, subject: curSubj, body: curBody }).catch(() => {});
          }
          const lead = findOrPrepareLeadForJob(job, email);
          if (!lead || lead.threads?.length || ['unsubscribe', 'declined', 'bounced'].includes(lead.classification)) {
            return report('This business has already been contacted or excluded.', true);
          }
          persist();
          compose(lead, null, null, {
            subject: curSubj,
            body: curBody,
            to: email,
            researchFingerprint: job.fingerprint,
            onSent: () => render()
          });
        }, true);

        btnRow.append(approveSendBtn, saveEditsBtn, fullComposerBtn);
        editorBox.append(subjInput, bodyInput, inlineStatus, btnRow);

        editorBox.onsubmit = async ev => {
          ev.preventDefault();
          const toAddr = toField.lastChild.value.trim();
          const finalSubject = subjInput.lastChild.value.trim();
          const finalBody = bodyInput.lastChild.value.trim();
          if (!toAddr || !finalSubject || !finalBody) {
            inlineStatus.textContent = 'Recipient, subject, and message are required.';
            return;
          }
          if (blocked(toAddr)) {
            inlineStatus.textContent = 'Outreach is stopped for this email address.';
            return;
          }
          approveSendBtn.disabled = true;
          inlineStatus.textContent = 'Saving final edits & sending via Gmail…';
          try {
            if (toAddr !== dossier.contact?.email || finalSubject !== dossier.outreach?.subject || finalBody !== dossier.outreach?.body) {
              await api(endpoint, { action: 'save_draft', fingerprint: job.fingerprint, to: toAddr, subject: finalSubject, body: finalBody });
            }
            const lead = findOrPrepareLeadForJob(job, toAddr);
            if (!lead || lead.threads?.length || ['unsubscribe', 'declined', 'bounced'].includes(lead.classification)) {
              throw new Error('This business has already been contacted or excluded.');
            }
            persist();
            await workspaceWrite;
            const sent = await api('/api/send', {
              to: toAddr,
              subject: finalSubject,
              body: finalBody,
              leadId: lead.id,
              researchFingerprint: job.fingerprint,
              attachments: [],
              requestId
            });
            if (!lead.threads) lead.threads = [];
            if (!lead.threads.some(i => i.id === sent.threadId)) {
              lead.threads.push({ id: sent.threadId, mailbox: account.mailbox, subject: finalSubject, time: Date.now(), to: toAddr });
            }
            if (!lead.due && settings.defaultFollowUpDays > 0) lead.due = futureDateString(settings.defaultFollowUpDays);
            if (currentUser?.usage) currentUser.usage.emailsToday = (currentUser.usage.emailsToday || 0) + 1;
            persist();
            report(`Email sent to ${toAddr} (${job.business.name}).`);
            await render();
          } catch (err) {
            inlineStatus.textContent = err.message;
            approveSendBtn.disabled = !account.mailbox;
          }
        };

        card.append(contactBox, findingsBox, editorBox);
        return card;
      });

      list.replaceChildren(...cards);
      if (drafts.length > limit) {
        list.append(button(`Show ${Math.min(10, drafts.length - limit)} more drafts`, () => renderDraftsView(limit + 10), true));
      }
    }

    // VIEW 4: NEEDS ATTENTION (Interactive Triage & "Tend to It" Center)
    function renderAttentionView(limit = 15) {
      const attentionJobs = scopedJobs.filter(j => ['review', 'failed'].includes(j.stage));
      subBar.hidden = false;
      subBar.replaceChildren();

      const catDefs = [
        ['all', 'All'],
        ['contact', 'Missing / Unverified Contact'],
        ['angle', 'Thin Evidence / Weak Fit'],
        ['worker_failed', 'Worker Failed'],
        ['missing_offer', 'Missing Offer'],
        ['already_contacted', 'Contacted / Excluded']
      ];
      const matchesCat = (job, cat) => {
        if (cat === 'all') return true;
        const c = job.attention?.category || (job.stage === 'failed' ? 'worker_failed' : 'weak_fit');
        if (cat === 'contact') return c === 'missing_contact' || c === 'unverified_contact';
        if (cat === 'angle') return c === 'weak_fit' || c === 'no_sources';
        return c === cat;
      };

      for (const [cKey, cLbl] of catDefs) {
        const cnt = attentionJobs.filter(j => matchesCat(j, cKey)).length;
        if (cKey !== 'all' && cnt === 0 && researchAttentionCategoryFilter !== cKey) continue;
        const pBtn = button(`${cLbl} (${cnt})`, () => {
          researchAttentionCategoryFilter = cKey;
          renderAttentionView(15);
        }, 'secondary');
        pBtn.setAttribute('aria-pressed', String(researchAttentionCategoryFilter === cKey));
        subBar.append(pBtn);
      }

      // Bulk Triage Actions right in subBar!
      const failedInScope = attentionJobs.filter(j => j.stage === 'failed');
      const thinStandardInScope = attentionJobs.filter(j =>
        ['weak_fit', 'no_sources', 'missing_contact'].includes(j.attention?.category) && j.research_mode !== 'deep'
      );
      if (failedInScope.length > 0) {
        subBar.append(button(`Retry all failed (${failedInScope.length})`, ev =>
          update({ action: 'retry_all_failed', ...(selectedResearchBatchId ? { batchId: selectedResearchBatchId } : {}) }, ev.currentTarget, `Re-queued ${failedInScope.length} failed job(s).`),
          'btn-soft'));
      }
      if (thinStandardInScope.length > 0) {
        subBar.append(button(`Upgrade ${thinStandardInScope.length} to Deep Research`, ev =>
          update({ action: 'upgrade_deep', fingerprints: thinStandardInScope.map(j => j.fingerprint) }, ev.currentTarget, `Upgraded ${thinStandardInScope.length} job(s) to multi-run Deep Research.`),
          'btn-soft'));
      }

      const q = norm(search.value);
      const filtered = attentionJobs.filter(job =>
        matchesCat(job, researchAttentionCategoryFilter) &&
        (!q || [job.business?.name, job.business?.city, job.attention?.headline, job.last_error].some(v => norm(v).includes(q)))
      );

      if (!filtered.length) {
        list.replaceChildren(empty('checkCircle', attentionJobs.length ? 'No items in this category' : 'Nothing needs attention!',
          attentionJobs.length ? 'Switch category filters above to inspect other items.' : 'All researched businesses either produced ready drafts or were cleanly processed.'));
        return;
      }

      const cards = filtered.slice(0, limit).map(job => {
        const att = job.attention || {
          category: job.stage === 'failed' ? 'worker_failed' : 'weak_fit',
          label: job.stage === 'failed' ? 'Failed' : 'Needs review',
          headline: job.last_error || job.dossier?.reason || 'Manual review required.',
          detail: '',
          suggestedEmails: []
        };
        const dossier = job.dossier || {};
        const diag = dossier.diagnostics || {};
        const card = create('article', '', 'research-job research-attention-card');

        const head = create('div', '', 'research-job-head');
        const nameWrap = create('div', '', 'research-job-name');
        nameWrap.append(makeAvatar(job.business), create('h3', job.business.name));
        if (job.research_mode === 'deep') nameWrap.append(create('span', 'Deep Research', 'pill'));
        for (const b of (job.batches || []).slice(0, 2)) nameWrap.append(create('span', b.folderName, 'pill neutral'));
        head.append(nameWrap, create('span', att.label, 'research-status research-review'));
        card.append(head);

        const metaP = create('p', [job.business.industry, job.business.city].filter(Boolean).join(' · '), 'small');
        const siteLink = website(job.business.website, 'Open website ↗');
        if (siteLink) {
          if (metaP.textContent) metaP.append(document.createTextNode(' · '));
          metaP.append(siteLink);
        }
        if (metaP.childNodes.length) card.append(metaP);

        // Diagnostic explanation box
        const whyBox = create('div', '', 'research-attention-callout');
        const whyCopy = create('div', '', 'stack');
        whyCopy.style.gap = '4px';
        whyCopy.append(
          create('strong', `Why this needs attention: ${att.headline}`),
          ...(att.detail ? [create('p', att.detail, 'small')] : []),
          ...(diag.sourcesReviewed !== undefined
            ? [create('p', `Diagnostics: ${diag.passesCompleted || 1} worker pass(es) · ${diag.sourcesReviewed || 0} sources reviewed (${diag.websiteSourcesCount || 0} website, ${diag.externalSourcesCount || 0} external web).`, 'small')]
            : [])
        );
        whyBox.append(whyCopy);
        card.append(whyBox);

        if (dossier.summary) card.append(create('p', dossier.summary));
        if (Array.isArray(dossier.findings) && dossier.findings.length) {
          const det = create('details', '', 'research-findings');
          det.append(create('summary', `Collected findings (${dossier.findings.length})`));
          for (const f of dossier.findings) {
            const p = create('p', f.statement);
            const s = website(f.url, 'Source ↗');
            if (s) p.append(document.createTextNode(' '), s);
            det.append(p, create('blockquote', f.quote));
          }
          card.append(det);
        }

        // INTERACTIVE "TEND TO IT" RESOLUTION WORKFLOWS
        const tendBox = create('div', '', 'tend-resolution-box stack');
        tendBox.append(create('strong', 'How to tend to this lead:'));

        if (att.category === 'missing_offer') {
          const row = create('div', '', 'actions');
          row.append(
            btnWithIcon('settings', '1. Set Your Service / Offer in Settings', () => {
              settingsTab = 'outreach';
              location.hash = '#settings';
              renderSettings();
            }),
            button('2. Retry Research', ev => update({ action: 'retry', fingerprint: job.fingerprint }, ev.currentTarget, 'Re-queued research job.'), 'btn-soft')
          );
          tendBox.append(row);
        } else if (att.category === 'missing_contact' || att.category === 'unverified_contact') {
          const contactForm = create('form', '', 'tend-inline-form');
          const emailField = field('Verify or enter recipient email to unlock draft', 'email', att.suggestedEmails?.[0] || '', {
            type: 'email',
            required: true,
            placeholder: `e.g. hello@${(job.business.website || '').replace(/^https?:\/\/(www\.)?/i, '').split('/')[0] || 'company.com'}`
          });
          if (att.suggestedEmails?.length > 0) {
            const pills = create('div', '', 'actions');
            pills.append(create('small', 'Candidates found:'));
            for (const em of att.suggestedEmails) {
              const b = button(em, () => { emailField.lastChild.value = em; }, 'secondary');
              b.style.padding = '3px 9px';
              b.style.fontSize = '11.5px';
              pills.append(b);
            }
            tendBox.append(pills);
          }
          const verifyPromoteBtn = create('button', att.hasDraftText ? 'Verify Email & Move to Drafts to Review' : 'Verify Email & Prepare Draft');
          contactForm.append(emailField, verifyPromoteBtn);
          contactForm.onsubmit = async ev => {
            ev.preventDefault();
            const res = await update({
              action: 'resolve_contact',
              fingerprint: job.fingerprint,
              email: emailField.lastChild.value.trim(),
              forceAllowMx: att.category === 'unverified_contact'
            }, verifyPromoteBtn, `Contact verified for ${job.business.name} — ready in Drafts to Review!`);
            if (res?.ok) {
              // Sync onto local leads cache too
              findOrPrepareLeadForJob(job, emailField.lastChild.value.trim());
              persist();
            }
          };
          tendBox.append(contactForm);
        } else if (att.category === 'weak_fit' || att.category === 'no_sources') {
          const angleDetails = create('details', '', 'tend-angle-details');
          angleDetails.open = true;
          angleDetails.append(create('summary', 'Add your own spotted issue / research angle or write direct draft'));
          const angleForm = create('form', '', 'stack');
          angleForm.style.marginTop = '8px';
          const noteInput = field('What did you spot on their site / socials? (Guides AI re-research)', 'customNote', job.business?.userResearchNote || '', {
            placeholder: 'e.g. Slow Shopify product pages, no email capture popup, or outdated booking flow',
            maxLength: 500
          });
          const optEmail = field('Contact email (optional — fill Subject & Message below to create ready draft immediately)', 'email', dossier.contact?.email || att.suggestedEmails?.[0] || '', {
            type: 'email',
            placeholder: 'contact@business.com'
          });
          const optSubj = field('Direct draft subject (optional)', 'subject', dossier.suggestedDraft?.subject || '', {
            placeholder: `Quick idea for ${job.business.name}`
          });
          const optBody = field('Direct draft body (optional)', 'body', dossier.suggestedDraft?.body || '', {
            type: 'textarea',
            placeholder: 'Write or tweak the email directly to move straight to Drafts to Review…'
          });
          optBody.lastChild.rows = 4;
          const formBtns = create('div', '', 'actions');
          const requeueAngleBtn = create('button', 'Re-research with This Angle');
          requeueAngleBtn.type = 'submit';
          formBtns.append(requeueAngleBtn);
          angleForm.append(noteInput, optEmail, optSubj, optBody, formBtns);
          angleForm.onsubmit = async ev => {
            ev.preventDefault();
            const hasDirectDraft = optEmail.lastChild.value.trim() && optSubj.lastChild.value.trim() && optBody.lastChild.value.trim();
            await update({
              action: 'resolve_custom_angle',
              fingerprint: job.fingerprint,
              customNote: noteInput.lastChild.value.trim(),
              email: optEmail.lastChild.value.trim(),
              subject: optSubj.lastChild.value.trim(),
              body: optBody.lastChild.value.trim()
            }, requeueAngleBtn, hasDirectDraft ? `Moved ${job.business.name} to Drafts to Review.` : `Queued ${job.business.name} with your custom angle.`);
          };
          angleDetails.append(angleForm);
          tendBox.append(angleDetails);
        }

        // Common Resolution Action Bar
        const commonActs = create('div', '', 'actions');
        if (att.category !== 'already_contacted') {
          commonActs.append(
            button('Run step now', ev => update({ action: 'run_now', fingerprint: job.fingerprint }, ev.currentTarget, `Queued ${job.business.name} for background research.`), 'btn-soft'),
            ...(job.research_mode !== 'deep'
              ? [button('Upgrade to Deep Research', ev => update({ action: 'upgrade_deep', fingerprint: job.fingerprint }, ev.currentTarget, `Queued ${job.business.name} for multi-run Deep Research.`), 'btn-soft')]
              : []),
            button('Retry in queue', ev => update({ action: 'retry', fingerprint: job.fingerprint }, ev.currentTarget, `Re-queued ${job.business.name}.`), true)
          );
        } else if (att.suggestedEmails?.[0]) {
          commonActs.append(button('View in Inbox', () => {
            selectedInboxKey = norm(att.suggestedEmails[0]);
            mobileInboxView = 'thread';
            location.hash = '#inbox';
          }, 'btn-soft'));
        }

        commonActs.append(
          button('Open Business Dossier', () => {
            const lead = findOrPrepareLeadForJob(job, dossier.contact?.email || '');
            if (lead) { persist(); openBusinessPage(lead); }
            else {
              upsertLeadIntoFolder(job.business, 'Research Queue');
              const created = duplicate(job.business);
              persist();
              if (created) openBusinessPage(created);
            }
          }, true),
          button('Skip / Dismiss', ev => update({ action: 'dismiss_review', fingerprint: job.fingerprint, reason: 'Dismissed from Needs Attention' }, ev.currentTarget, `Dismissed ${job.business.name}.`), 'danger')
        );
        tendBox.append(commonActs);
        card.append(tendBox);
        return card;
      });

      list.replaceChildren(...cards);
      if (filtered.length > limit) {
        list.append(button(`Show ${Math.min(15, filtered.length - limit)} more`, () => renderAttentionView(limit + 15), true));
      }
    }

    // VIEW 5: SENT MAIL (Actual Gmail subject, recipient, send time, filterable by folder batch, with link to thread)
    function renderSentView(limit = 20) {
      subBar.hidden = true;
      const q = norm(search.value);
      const sentJobs = scopedJobs.filter(job =>
        job.stage === 'sent' &&
        (!q || [job.business?.name, job.receipt?.subject, job.receipt?.recipient, job.business?.city].some(v => norm(v).includes(q)))
      ).sort((a, b) => (Number(b.receipt?.time) || Date.parse(b.updated_at) || 0) - (Number(a.receipt?.time) || Date.parse(a.updated_at) || 0));

      if (!sentJobs.length) {
        list.replaceChildren(empty('send', selectedBatch ? `No sent emails in "${selectedBatch.folderName}" yet` : 'No sent research emails yet',
          readyCount > 0
            ? `You have ${readyCount} finished draft${readyCount === 1 ? '' : 's'} waiting in Drafts to Review.`
            : 'Approved drafts sent through Gmail appear here with actual subject, recipient, send time, and thread links.'));
        return;
      }

      const cards = sentJobs.slice(0, limit).map(job => {
        const card = create('article', '', 'research-job');
        const receipt = job.receipt;
        const head = create('div', '', 'research-job-head');
        const nameWrap = create('div', '', 'research-job-name');
        nameWrap.append(makeAvatar(job.business), create('h3', job.business.name));
        for (const b of (job.batches || []).slice(0, 2)) {
          nameWrap.append(create('span', b.folderName, 'pill neutral'));
        }
        head.append(nameWrap, create('span', 'Sent via Gmail', 'research-status research-sent'));
        card.append(head);

        const delivery = create('div', '', 'research-receipt');
        if (receipt) {
          delivery.append(
            create('strong', `Subject: ${receipt.subject || '(No subject)'}`),
            create('p', `To: ${receipt.recipient} · Sent ${formatTs(Number(receipt.time))}${receipt.mailbox ? ` · via ${receipt.mailbox}` : ''}`, 'small')
          );
          const linkActs = create('div', '', 'actions');
          linkActs.style.marginTop = '6px';
          if (!receipt.mailbox || receipt.mailbox === account.mailbox) {
            linkActs.append(button('Open Thread in Job Hunta Inbox', () => {
              selectedInboxKey = norm(receipt.recipient);
              mobileInboxView = 'thread';
              location.hash = '#inbox';
            }, 'btn-soft'));
          }
          if (receipt.threadId) {
            const gmailLink = create('a', 'Open Gmail Thread ↗', 'secondary gmail-thread-link');
            gmailLink.href = `https://mail.google.com/mail/u/0/#inbox/${encodeURIComponent(receipt.threadId)}`;
            gmailLink.target = '_blank';
            gmailLink.rel = 'noreferrer';
            linkActs.append(gmailLink);
          }
          delivery.append(linkActs);
        } else {
          delivery.append(create('p', 'Marked sent. Detailed Gmail message metadata is unavailable for this legacy entry.', 'small'));
        }
        card.append(delivery);
        return card;
      });

      list.replaceChildren(...cards);
      if (sentJobs.length > limit) {
        list.append(button(`Show ${Math.min(20, sentJobs.length - limit)} more sent emails`, () => renderSentView(limit + 20), true));
      }
    }

    function renderActiveView() {
      if (researchView === 'batches') renderBatchesView();
      else if (researchView === 'drafts') renderDraftsView();
      else if (researchView === 'attention') renderAttentionView();
      else if (researchView === 'sent') renderSentView();
      else renderProgressView();
    }

    search.oninput = () => {
      searchValue = search.value;
      renderActiveView();
    };
    renderActiveView();

    feed.append(viewTabs, toolbar, subBar, list);
    const tools = create('div', '', 'research-sidebar');
    tools.append(addQueuePanel);
    const columns = create('div', '', 'research-columns');
    columns.append(feed, tools);
    content.replaceChildren(metrics, capBar, columns);
  }

  async function load(trigger) {
    if (trigger) trigger.disabled = true;
    try {
      await render();
      feedback.replaceChildren();
      feedback.hidden = true;
    }
    catch (error) {
      feedback.hidden = false;
      feedback.setAttribute('aria-label', 'Scheduled research failed to load');
      feedback.replaceChildren(
        create('span', `Could not load research jobs: ${error.message || 'Request failed.'}`),
        button('Retry', event => load(event.currentTarget), 'btn-soft')
      );
    }
    finally { if (trigger) trigger.disabled = false; }
  }
  researchPollTimer = setInterval(() => {
    if (canPoll()) render(true).catch(() => {});
  }, 15000);
  await load();
}

async function renderAgentStudio() {
  const page = $('#agents-content');
  if (!page || !currentUser) return;
  clearInterval(agentPollTimer);
  const ownerId = currentUser.id;
  const shell = create('div', '', 'agent-studio');
  const header = create('header', '', 'agent-studio-header');
  const title = create('h1', 'Agent Studio');
  title.id = 'agents-title';
  const headingCopy = create('div', '', 'stack');
  headingCopy.append(title, create('p', 'Investigate individual businesses or saved folders, schedule research, and review evidence and outreach drafts in one workspace.', 'small'));
  const headerControls = create('div', '', 'agent-header-controls');
  const tabBar = create('div', '', 'agent-tab-bar');
  tabBar.setAttribute('role', 'tablist');
  tabBar.setAttribute('aria-label', 'Agent Studio views');
  const tabButtons = {};
  const isAdminViewer = Boolean(currentUser?.isAdmin);
  const tabDefs = isAdminViewer
    ? [
        ['studio', 'Studio'],
        ['scheduled', 'Scheduled research'],
        ['metrics', 'Metrics'],
        ['diagnostics', 'Diagnostics'],
        ['simulation', 'Simulation']
      ]
    : [
        ['studio', 'Studio'],
        ['scheduled', 'Scheduled research'],
        ['metrics', 'Metrics']
      ];
  if (!isAdminViewer && (selectedAgentTab === 'diagnostics' || selectedAgentTab === 'simulation')) {
    selectedAgentTab = 'studio';
  }
  for (const [id, label] of tabDefs) {
    const tabBtn = document.createElement('button');
    tabBtn.type = 'button';
    tabBtn.className = 'agent-tab-btn';
    tabBtn.textContent = label;
    tabBtn.setAttribute('role', 'tab');
    tabBtn.setAttribute('aria-selected', selectedAgentTab === id ? 'true' : 'false');
    tabBtn.onclick = () => switchTab(id);
    tabButtons[id] = tabBtn;
    tabBar.append(tabBtn);
  }
  const refreshTabBtn = btnWithIcon('refresh', 'Refresh', () => {
    if (selectedAgentTab === 'studio') load();
    else if (selectedAgentTab === 'scheduled') renderResearchQueue(scheduledPanel);
    else if (selectedAgentTab === 'simulation') loadSimulationScenarios(true);
    else loadMetrics(true);
  }, 'secondary');
  refreshTabBtn.type = 'button';
  headerControls.append(tabBar, refreshTabBtn);
  header.append(headingCopy, headerControls);
  const status = create('p', 'Loading investigations…', 'small');
  status.setAttribute('role', 'status');
  let latestMetrics = null;
  let funnelScope = 'pipeline';
  let activeFunnelStageKey = '';
  let logCategoryFilter = 'all';
  let logQueryText = '';

  let launchMode = 'single';
  const launchCard = create('section', '', 'surface card-pad stack agent-launch-card');
  const launchHead = create('div', '', 'agent-launch-head');
  const launchTitleCopy = create('div', '', 'stack-xs');
  launchTitleCopy.append(
    create('h2', 'Start an investigation'),
    create('p', 'Start a full investigation now. Use Scheduled research for a folder that should run at your configured time.', 'small')
  );
  const launchModeBar = create('div', '', 'agent-launch-mode');
  launchModeBar.setAttribute('role', 'tablist');
  launchModeBar.setAttribute('aria-label', 'Investigation launch mode');
  const singleModeBtn = create('button', 'Single business', 'is-active');
  singleModeBtn.type = 'button';
  singleModeBtn.setAttribute('role', 'tab');
  const bulkModeBtn = create('button', 'Saved folder (full investigation)');
  bulkModeBtn.type = 'button';
  bulkModeBtn.setAttribute('role', 'tab');
  launchModeBar.append(singleModeBtn, bulkModeBtn);
  launchHead.append(launchTitleCopy, launchModeBar);

  const singleWrap = create('div', '', 'stack');
  const leadOptions = { '': 'Enter a business below' };
  for (const lead of leads) leadOptions[lead.id] = [lead.name, lead.city].filter(Boolean).join(' · ');
  const leadSelect = selectField('Saved lead (optional)', 'leadId', leadOptions);
  const nameField = field('Business name', 'name', '', { placeholder: 'e.g. Northstar Dental Studio', maxLength: 180 });
  const urlField = field('Business website', 'website', '', { type: 'url', placeholder: 'https://business.example', maxLength: 2000 });
  const locGrid = create('div', '', 'grid-2');
  const cityField = field('City / region', 'city', '', { maxLength: 100 });
  const industryField = field('Industry', 'industry', '', { maxLength: 120 });
  locGrid.append(cityField, industryField);
  const customGrid = create('div', '', 'grid-2');
  customGrid.append(nameField, urlField);
  const launchButton = btnWithIcon('sparkles', 'Start full investigation', async () => {
    launchButton.disabled = true;
    status.textContent = 'Creating your saved run…';
    try {
      const payload = leadSelect.lastChild.value
        ? { action: 'start', leadId: leadSelect.lastChild.value }
        : { action: 'start', business: {
            name: nameField.lastChild.value.trim(), website: urlField.lastChild.value.trim(),
            city: cityField.lastChild.value.trim(), industry: industryField.lastChild.value.trim()
          } };
      const result = await api('/api/agents/runs', payload);
      selectedAgentRunId = result.run.id;
      studioViewMode = 'detail';
      studioDetailTab = 'process';
      await load();
      status.textContent = `${result.reused
        ? 'An active investigation already exists for this business—opened it below.'
        : 'Investigation queued.'} ${agentWorkerWakeNotice(result.workerWake)}`;
    } catch (error) {
      status.textContent = error.message;
      report(error.message, true);
    } finally {
      launchButton.disabled = false;
    }
  });
  launchButton.type = 'button';
  leadSelect.lastChild.onchange = () => {
    const selected = leads.find(lead => lead.id === leadSelect.lastChild.value);
    if (selected) {
      nameField.lastChild.value = selected.name || '';
      urlField.lastChild.value = selectAuditWebsite(selected);
      cityField.lastChild.value = selected.city || '';
      industryField.lastChild.value = selected.industry || '';
    }
  };
  singleWrap.append(leadSelect, customGrid, locGrid, launchButton);

  // Bulk Saved Folder Investigation controls
  const bulkWrap = create('div', '', 'stack');
  bulkWrap.hidden = true;
  const folderCounts = new Map();
  for (const l of leads) {
    const fn = (l.folder || '').trim() || 'General / Manual';
    const entry = folderCounts.get(fn) || { name: fn, total: 0, withWebsite: 0, latest: 0 };
    entry.total++;
    if (String(l.website || '').trim()) entry.withWebsite++;
    entry.latest = Math.max(entry.latest, Number(l.savedAt) || 0);
    folderCounts.set(fn, entry);
  }
  const bulkFolders = [...folderCounts.values()].sort((a, b) => b.latest - a.latest);
  const bulkFolderOpts = {};
  for (const f of bulkFolders) bulkFolderOpts[f.name] = `${f.name} (${f.total} leads · ${f.withWebsite} with website)`;
  if (!bulkFolders.length) bulkFolderOpts[''] = 'No saved folders yet — discover leads first';
  const bulkFolderSelect = selectField('Choose saved folder', 'bulkFolder', bulkFolderOpts, bulkFolders[0]?.name || '');
  const bulkCap = Math.max(1, Math.min(100, Number(settings.agentConfig?.bulkInvestigationLimit) || 100));
  const bulkSizes = [...new Set([5, 10, 20, 50, bulkCap].filter(size => size <= bulkCap))].sort((a, b) => a - b);
  const bulkLimitOptions = Object.fromEntries(bulkSizes.map(size => [String(size), `${size} business${size === 1 ? '' : 'es'}`]));
  const bulkLimitSelect = selectField(`Businesses to queue (cap ${bulkCap})`, 'bulkLimit', bulkLimitOptions, String(bulkCap));
  const bulkGrid = create('div', '', 'grid-2');
  const bulkConcurrency = selectField('Maximum active investigations', 'maxConcurrentRuns', {'1':'1 at a time','2':'2 at a time (recommended)','3':'3 at a time'}, String(settings.agentConfig?.maxConcurrentRuns || 2));
  const concurrencyHint = create('small', 'Applies to all Agent Studio investigations. Waiting businesses start as slots free up; already-running work finishes safely.');
  let savingConcurrency = false;
  bulkConcurrency.lastChild.onchange = async () => {
    const previous = Number(settings.agentConfig?.maxConcurrentRuns) || 2;
    savingConcurrency = true;
    bulkConcurrency.lastChild.disabled = true;
    refreshBulkStats();
    try {
      const res = await api('/api/agents/runs', {action:'set_concurrency', maxConcurrentRuns:Number(bulkConcurrency.lastChild.value)});
      settings.agentConfig = {...defaultAgentConfig, ...(settings.agentConfig || {}), maxConcurrentRuns:res.maxConcurrentRuns};
      if (currentUser?.id) localStorage.setItem(userSettingsKey(currentUser.id), JSON.stringify(settings));
      report('Investigation limit saved: '+res.maxConcurrentRuns+' active at a time.');
    } catch (error) {
      bulkConcurrency.lastChild.value=String(previous);
      report(error.message || 'Could not save investigation limit.', true);
    } finally { savingConcurrency=false; bulkConcurrency.lastChild.disabled=false; refreshBulkStats(); }
  };
  bulkGrid.append(bulkFolderSelect, bulkLimitSelect, bulkConcurrency);
  const bulkIncludeLabel = document.createElement('label');
  bulkIncludeLabel.className = 'agent-autosend-row';
  const bulkIncludeDone = document.createElement('input');
  bulkIncludeDone.type = 'checkbox';
  const bulkIncludeCopy = create('span', '', 'agent-autosend-copy');
  bulkIncludeCopy.append(
    create('strong', 'Re-investigate already completed leads'),
    create('small', 'Leave unchecked to automatically skip businesses that already finished an investigation.')
  );
  bulkIncludeLabel.append(bulkIncludeDone, bulkIncludeCopy);
  const bulkStatsBar = create('div', '', 'agent-bulk-stats');
  const bulkStartBtn = btnWithIcon('sparkles', 'Start bulk investigation', async () => {
    const folder = bulkFolderSelect.lastChild.value;
    if (!folder) {
      report('Save leads into a folder first before running a bulk investigation.', true);
      return;
    }
    bulkStartBtn.disabled = true;
    status.textContent = `Queueing bulk investigation for folder "${folder}"…`;
    try {
      const res = await api('/api/agents/runs', {
        action: 'start_bulk',
        folder,
        limit: Number(bulkLimitSelect.lastChild.value) || 10,
        includeCompleted: bulkIncludeDone.checked
      });
      const parts = [`Queued ${res.started} investigation${res.started === 1 ? '' : 's'} from "${res.folder}"`];
      if (res.deferred) parts.push(`${res.deferred} deferred by today's ${settings.agentConfig?.dailyRunLimit || 10}-business cap`);
      if (res.skippedDuplicate) parts.push(`${res.skippedDuplicate} already queued/done`);
      if(res.skippedScheduled)parts.push(String(res.skippedScheduled)+' already in scheduled research');
      if(res.skippedSuppressed)parts.push(String(res.skippedSuppressed)+' excluded');
      if (res.skippedNoWebsite) parts.push(`${res.skippedNoWebsite} missing website`);
      if (res.skippedLimit) parts.push(`${res.skippedLimit} beyond the ${bulkCap}-business bulk cap; run another batch later`);
      if (res.started) parts.push(agentWorkerWakeNotice(res.workerWake));
      const summary = parts.join(' · ') + '.';
      status.textContent = summary;
      report(summary, res.started === 0);
      studioViewMode = 'list';
      selectedAgentRunId = '';
      await load(false);
    } catch (error) {
      status.textContent = error.message;
      report(error.message, true);
    } finally {
      bulkStartBtn.disabled = false;
      refreshBulkStats();
    }
  });
  bulkStartBtn.type = 'button';

  function refreshBulkStats() {
    const folder = bulkFolderSelect.lastChild.value;
    if (!folder) {
      bulkStatsBar.replaceChildren(create('span', 'No saved folders available yet.'));
      bulkStartBtn.disabled = true;
      return;
    }
    const matching = leads.filter(l => ((l.folder || '').trim() || 'General / Manual') === folder);
    const blockedStatuses = bulkIncludeDone.checked ? new Set(['queued', 'running']) : new Set(['queued', 'running', 'complete']);
    const seenIds = new Set();
    for (const r of cachedRuns) {
      if (blockedStatuses.has(r.status) && r.business?.id) seenIds.add(String(r.business.id));
    }
    let noWeb = 0;
    let dup = 0;
    let eligible = 0;
    for (const l of matching) {
      if (!String(l.website || '').trim()) { noWeb++; continue; }
      if (seenIds.has(String(l.id))) { dup++; continue; }
      eligible++;
    }
    const batchMax = Math.min(bulkCap, Number(bulkLimitSelect.lastChild.value) || bulkCap);
    const willQueue = Math.min(eligible, batchMax);
    const beyondBatch = Math.max(0, eligible - willQueue);
    bulkStatsBar.replaceChildren(
      create('span', `${eligible} eligible`, 'stat-chip'),
      create('span', `${dup} already done/active`, 'stat-chip'),
      create('span', `${noWeb} no website`, 'stat-chip'),
      create('span', `Queue ${willQueue}${beyondBatch ? ` · ${beyondBatch} beyond this batch cap` : ''} · remaining daily capacity defers to the next day`)
    );
    bulkStartBtn.disabled = eligible === 0 || savingConcurrency;
  }
  const bulkFilterRow = create('div', '', 'agent-bulk-filter-row');
  const bulkFilterSummary = create('small', 'Filter queued, running, and completed jobs below:');
  const bulkFilterRight = create('div', '', 'agent-bulk-filter-right');
  const bulkFilterLabel = create('label', 'Job status:');
  bulkFilterLabel.htmlFor = 'agent-bulk-status-filter';
  const bulkStatusFilterSelect = document.createElement('select');
  bulkStatusFilterSelect.id = 'agent-bulk-status-filter';
  bulkStatusFilterSelect.className = 'agent-status-filter';
  bulkStatusFilterSelect.setAttribute('aria-label', 'Filter bulk agent jobs by status');
  bulkStatusFilterSelect.onchange = () => {
    historyStatusFilter = bulkStatusFilterSelect.value;
    studioViewMode = 'list';
    syncStudioViewMode();
    renderHistoryList(cachedRuns);
  };
  bulkFilterRight.append(bulkFilterLabel, bulkStatusFilterSelect);
  bulkFilterRow.append(bulkFilterSummary, bulkFilterRight);

  bulkFolderSelect.lastChild.onchange = refreshBulkStats;
  bulkLimitSelect.lastChild.onchange = refreshBulkStats;
  bulkIncludeDone.onchange = refreshBulkStats;
  bulkWrap.append(bulkGrid, concurrencyHint, bulkIncludeLabel, bulkStatsBar, bulkStartBtn, bulkFilterRow);

  const syncLaunchMode = () => {
    const isBulk = launchMode === 'bulk';
    singleModeBtn.classList.toggle('is-active', !isBulk);
    singleModeBtn.setAttribute('aria-selected', String(!isBulk));
    bulkModeBtn.classList.toggle('is-active', isBulk);
    bulkModeBtn.setAttribute('aria-selected', String(isBulk));
    singleWrap.hidden = isBulk;
    bulkWrap.hidden = !isBulk;
    if (isBulk) refreshBulkStats();
  };
  singleModeBtn.onclick = () => { launchMode = 'single'; syncLaunchMode(); };
  bulkModeBtn.onclick = () => { launchMode = 'bulk'; syncLaunchMode(); };

  const autoSendLabel = document.createElement('label');
  autoSendLabel.className = 'agent-autosend-row';
  const autoSendToggle = document.createElement('input');
  autoSendToggle.type = 'checkbox';
  autoSendToggle.checked = Boolean(settings.agentConfig?.autoSendAfterQa);
  const autoSendSubText = create('small', '');
  const updateAutoSendSubText = () => {
    const mins = getAutoSendDelayMinutes();
    const delayDesc = mins === 0 ? 'immediately' : `after a ${mins}-minute grace period`;
    autoSendSubText.textContent = `Sends ${delayDesc} once QA passes, Gmail is connected, recipient is valid, and lead has no prior outreach. Adjust delay in Settings.`;
  };
  updateAutoSendSubText();
  autoSendToggle.onchange = () => {
    settings.agentConfig = { ...defaultAgentConfig, ...(settings.agentConfig || {}), autoSendAfterQa: autoSendToggle.checked };
    autoSaveSettings();
    updateAutoSendSubText();
    report(autoSendToggle.checked
      ? `Auto-send enabled (${formatDelayLabel(getAutoSendDelayMinutes())}).`
      : 'Auto-send disabled: all drafts will wait for your manual approval.');
  };
  const autoSendCopy = create('span', '', 'agent-autosend-copy');
  autoSendCopy.append(create('strong', 'Auto-send when QA passes'), autoSendSubText);
  autoSendLabel.append(autoSendToggle, autoSendCopy);

  launchCard.append(launchHead, singleWrap, bulkWrap, autoSendLabel);
  syncLaunchMode();

  const searchCard = create('section', '', 'surface card-pad stack agent-search-card');
  searchCard.append(
    create('h2', 'Live Web Search Brief'),
    create('p', 'Run an up-to-date Google Search grounded brief using gemini-helium for the selected lead or business above, with clickable web citations.', 'small')
  );
  const searchQueryField = field('Research focus (optional)', 'searchQuery', '', {
    placeholder: 'e.g. Recent news, reviews, top local competitors, and growth signals',
    maxLength: 600
  });
  const searchStatus = create('p', '', 'small');
  searchStatus.setAttribute('role', 'status');
  const searchOutput = create('div', '', 'stack agent-brief-output');
  searchOutput.hidden = true;
  const searchBtn = btnWithIcon('search', 'Run Google Search Brief', async () => {
    searchBtn.disabled = true;
    searchStatus.textContent = 'Searching the live web with Google Search…';
    searchOutput.hidden = true;
    searchOutput.replaceChildren();
    try {
      const payload = {
        leadId: leadSelect.lastChild.value || '',
        business: {
          name: nameField.lastChild.value.trim(),
          website: urlField.lastChild.value.trim(),
          city: cityField.lastChild.value.trim(),
          industry: industryField.lastChild.value.trim()
        },
        query: searchQueryField.lastChild.value.trim()
      };
      const res = await api('/api/agents/search-brief', payload);
      const brief = res.brief || {};
      const bodyText = create('div', '', 'agent-brief-text');
      for (const para of String(brief.summary || '').split(/\n{2,}/)) {
        const clean = para.trim();
        if (clean) bodyText.append(create('p', clean));
      }
      searchOutput.append(bodyText);
      if (Array.isArray(brief.searchQueries) && brief.searchQueries.length) {
        const qWrap = create('div', '', 'agent-search-queries');
        qWrap.append(create('small', 'Search queries used: ', 'small'));
        for (const q of brief.searchQueries) {
          qWrap.append(create('span', q, 'pill neutral'));
        }
        searchOutput.append(qWrap);
      }
      if (Array.isArray(brief.sources) && brief.sources.length) {
        const sWrap = create('div', '', 'agent-search-sources stack');
        sWrap.append(create('h3', `Sources (${brief.sources.length})`));
        const list = create('div', '', 'agent-source-list');
        for (const src of brief.sources) {
          try {
            const parsed = new URL(src.url);
            if (!['http:', 'https:'].includes(parsed.protocol)) continue;
            const link = document.createElement('a');
            link.href = parsed.href;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.className = 'agent-source-link';
            link.textContent = src.title || parsed.hostname.replace(/^www\./i, '');
            list.append(link);
          } catch {}
        }
        sWrap.append(list);
        searchOutput.append(sWrap);
      }
      searchOutput.hidden = false;
      searchStatus.textContent = `Updated brief ready · ${brief.sources?.length || 0} cited web source${brief.sources?.length === 1 ? '' : 's'}.`;
    } catch (error) {
      searchStatus.textContent = error.message;
      report(error.message, true);
    } finally {
      searchBtn.disabled = false;
    }
  }, 'btn-soft');
  searchBtn.type = 'button';
  searchCard.append(searchQueryField, searchBtn, searchStatus, searchOutput);

  let studioViewMode = 'list';
  let studioDetailTab = 'process';
  let historySearchQuery = '';
  let historyStatusFilter = 'all';
  let cachedRuns = [];
  const expandedTasksByRun = new Map();
  const autoSeededRuns = new Set();
  const lastRunProgressPct = new Map();
  const lastTaskStatusByRun = new Map();
  const lastRunFetchAt = new Map();
  let refreshingRunTaskKey = '';
  let runRefreshInFlight = false;
  const AGENT_STATUS_FILTERS = [
    ['all', 'All statuses'],
    ['active', 'Active (Queued + Running)'],
    ['running', 'Running'],
    ['queued', 'Queued'],
    ['paused', 'Paused'],
    ['complete', 'Completed'],
    ['failed', 'Failed'],
    ['cancelled', 'Cancelled']
  ];
  function getStatusFilterCounts(runs = []) {
    const counts = { all: runs.length, active: 0, running: 0, queued: 0, paused: 0, complete: 0, failed: 0, cancelled: 0 };
    for (const r of runs) {
      const s = String(r?.status || '');
      if (s === 'running' || s === 'queued') counts.active++;
      if (Object.hasOwn(counts, s)) counts[s]++;
    }
    return counts;
  }
  function populateStatusSelect(sel, runs = []) {
    if (!sel) return;
    const counts = getStatusFilterCounts(runs);
    sel.replaceChildren();
    for (const [val, label] of AGENT_STATUS_FILTERS) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = `${label} (${counts[val] ?? 0})`;
      sel.append(opt);
    }
    sel.value = historyStatusFilter;
  }
  function syncStatusFilterSummary(runs = []) {
    const counts = getStatusFilterCounts(runs);
    populateStatusSelect(bulkStatusFilterSelect, runs);
    bulkFilterSummary.textContent = runs.length
      ? `${counts.running} running · ${counts.queued} queued${counts.paused ? ` · ${counts.paused} paused` : ''} · ${counts.complete} completed`
      : 'No bulk or single investigations yet.';
  }
  const body = create('div', '', 'agent-studio-view');
  const historyCard = create('section', '', 'surface card-pad stack agent-history');
  historyCard.append(create('h2', 'Investigation history'), loadingSkeleton('Loading investigation history', 3));
  const detailCard = create('section', '', 'surface card-pad stack agent-run-detail');
  detailCard.hidden = true;
  body.append(historyCard, detailCard);

  function syncStudioViewMode() {
    const showDetail = studioViewMode === 'detail' && Boolean(selectedAgentRunId);
    studioTopKpis.hidden = selectedAgentTab==='scheduled' || (selectedAgentTab === 'studio' && showDetail);
    launchCard.hidden = showDetail;
    searchCard.hidden = showDetail;
    studioFunnelStrip.hidden = showDetail;
    historyCard.hidden = showDetail;
    detailCard.hidden = !showDetail;
  }

  const studioTopKpis = create('div', '', 'agent-top-kpis-slot');
  const studioWorkerStrip = create('div', '', 'agent-worker-strip');
  studioWorkerStrip.setAttribute('aria-live', 'polite');
  const studioFunnelStrip = create('div', '', 'agent-funnel-strip-slot');
  const studioPanel = create('div', '', 'agent-panel-stack');
  studioPanel.append(studioWorkerStrip, launchCard, searchCard, studioFunnelStrip, status, body);

  const metricsPanel = create('section', '', 'agent-panel-stack');
  metricsPanel.setAttribute('role', 'tabpanel');
  metricsPanel.setAttribute('aria-label', 'Performance metrics dashboard');
  const metricsStatus = create('p', 'Loading metrics…', 'small');
  metricsStatus.setAttribute('role', 'status');
  const metricsBody = create('div', '', 'agent-panel-stack');
  metricsPanel.append(metricsStatus, metricsBody);

  const diagnosticsPanel = create('section', '', 'agent-panel-stack');
  diagnosticsPanel.setAttribute('role', 'tabpanel');
  diagnosticsPanel.setAttribute('aria-label', 'Diagnostics and execution logs');
  const diagnosticsStatus = create('p', 'Loading transition diagnostics…', 'small');
  diagnosticsStatus.setAttribute('role', 'status');
  const diagnosticsBody = create('div', '', 'agent-panel-stack');
  diagnosticsPanel.append(diagnosticsStatus, diagnosticsBody);

  const simulationPanel = create('section', '', 'agent-panel-stack');
  simulationPanel.setAttribute('role', 'tabpanel');
  simulationPanel.setAttribute('aria-label', 'Automated pipeline test simulation');
  const simulationStatus = create('p', 'Ready to run sandbox pipeline simulation.', 'small');
  simulationStatus.setAttribute('role', 'status');
  const simulationControlsCard = create('section', '', 'surface card-pad stack agent-sim-card');
  const simulationResultsWrap = create('div', '', 'agent-panel-stack');
  simulationPanel.append(simulationControlsCard, simulationStatus, simulationResultsWrap);

  const scheduledPanel=create('section','','agent-panel-stack scheduled-research-panel');
  scheduledPanel.id='research-content'; scheduledPanel.setAttribute('role','tabpanel');scheduledPanel.setAttribute('aria-label','Scheduled research');
  shell.append(header, studioTopKpis, studioPanel, scheduledPanel, metricsPanel, diagnosticsPanel, simulationPanel);
  page.replaceChildren(shell);

  function fmtDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  }

  function fmtDuration(ms) {
    if (ms === null || ms === undefined || !Number.isFinite(Number(ms))) return '—';
    const totalSec = Math.max(0, Math.round(Number(ms) / 1000));
    if (totalSec < 60) return `${totalSec}s`;
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    if (mins < 60) return secs ? `${mins}m ${secs}s` : `${mins}m`;
    const hours = Math.floor(mins / 60);
    return `${hours}h ${mins % 60}m`;
  }

  function fmtPct(value) {
    return value === null || value === undefined || !Number.isFinite(Number(value)) ? '—' : `${Number(value).toFixed(1).replace(/\.0$/, '')}%`;
  }

  function syncTabVisibility() {
    for (const [id, btn] of Object.entries(tabButtons)) {
      const active = selectedAgentTab === id;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    studioPanel.hidden = selectedAgentTab !== 'studio';
    scheduledPanel.hidden=selectedAgentTab!=='scheduled';
    if(selectedAgentTab!=='scheduled')clearInterval(researchPollTimer);
    metricsPanel.hidden = selectedAgentTab !== 'metrics';
    diagnosticsPanel.hidden = selectedAgentTab !== 'diagnostics';
    simulationPanel.hidden = selectedAgentTab !== 'simulation';
    studioTopKpis.hidden = selectedAgentTab==='scheduled' || (selectedAgentTab === 'studio' && studioViewMode === 'detail' && Boolean(selectedAgentRunId));
  }

  function switchTab(id) {
    selectedAgentTab = id;
    syncTabVisibility();
    if(id==='scheduled'){renderResearchQueue(scheduledPanel);return;}
    if (id === 'metrics' || id === 'diagnostics') {
      if (latestMetrics) {
        if (id === 'metrics') renderMetricsPanel(latestMetrics);
        else renderDiagnosticsPanel(latestMetrics);
      }
      loadMetrics(false);
    } else if (id === 'simulation') {
      if (!simScenarios.length) loadSimulationScenarios(false);
    }
  }

  function makeKpiCell(label, value, detail) {
    const cell = create('div', '', 'agent-kpi-cell');
    const lbl = create('span', label, 'agent-kpi-label');
    const val = create('strong', String(value), 'agent-kpi-value');
    const sub = create('span', detail, 'agent-kpi-detail');
    cell.append(lbl, val, sub);
    return cell;
  }

  function statusTextClass(state) {
    const s = String(state || '').toLowerCase();
    if (s === 'complete' || s === 'interested' || s === 'passed' || s === 'ready') return 'agent-state-ok';
    if (s === 'failed' || s === 'error' || s === 'bounced' || s === 'declined' || s === 'unsubscribe') return 'agent-state-bad';
    if (s === 'retrying' || s === 'running' || s === 'queued' || s === 'warn') return 'agent-state-active';
    return 'agent-state-muted';
  }

  const FUNNEL_COLORS = ['#072926', '#0c4d43', '#047857', '#059669', '#10b981', '#34d399'];

  function resolveFunnelScopeData(data) {
    const scopes = data?.funnel?.scopes || {};
    if (scopes[funnelScope]) return scopes[funnelScope];
    const fallbackKey = data?.funnel?.defaultScope || 'pipeline';
    funnelScope = scopes[fallbackKey] ? fallbackKey : 'pipeline';
    return scopes[funnelScope] || {
      label: 'Full pipeline',
      description: 'Unique businesses tracked from discovery through email delivery and replies.',
      sentCount: data?.summary?.sentCount || 0,
      bouncedCount: data?.summary?.bouncedCount || 0,
      deliveredCount: data?.summary?.deliveredCount ?? Math.max(0, (data?.summary?.sentCount || 0) - (data?.summary?.bouncedCount || 0)),
      deliveryRate: data?.summary?.deliveryRate ?? null,
      replyRate: data?.summary?.replyRate ?? null,
      replyRateOfSent: data?.summary?.replyRate ?? null,
      interestedRate: data?.summary?.interestedRate ?? null,
      positiveReplyShare: data?.summary?.positiveReplyShare ?? null,
      stages: data?.funnel?.stages || []
    };
  }

  function svgEl(tag, attrs = {}) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
  }

  function buildAgentTopKpis(data) {
    const s = data?.summary || {};
    const agents = Array.isArray(data?.agents) ? data.agents : [];
    const activeAgentsCount = agents.filter(a => (Number(a.running) || 0) > 0 || (Number(a.retrying) || 0) > 0).length;
    const sentCount = Number(s.sentCount) || 0;
    const bouncedCount = Number(s.bouncedCount) || 0;
    const deliveredCount = s.deliveredCount !== undefined && s.deliveredCount !== null
      ? Number(s.deliveredCount) || 0
      : Math.max(0, sentCount - bouncedCount);
    const deliveryRate = s.deliveryRate !== undefined && s.deliveryRate !== null
      ? s.deliveryRate
      : (sentCount > 0 ? Math.round((deliveredCount / sentCount) * 1000) / 10 : null);

    const grid = create('section', '', 'agent-top-kpis');
    grid.setAttribute('aria-label', 'Agent Studio summary metrics');
    const items = [
      {
        label: 'Total active agents',
        value: String(activeAgentsCount),
        sub: `${s.activeRuns || 0} active run${(s.activeRuns || 0) === 1 ? '' : 's'} · ${agents.length} total agents`,
        icon: 'zap',
        tone: ''
      },
      {
        label: 'Investigation success rate',
        value: fmtPct(s.successRate),
        sub: `${s.completedRuns || 0} completed · ${s.partialRuns || 0} partial · ${s.failedRuns || 0} failed`,
        icon: 'trendingUp',
        tone: 'slate'
      },
      {
        label: 'Total emails delivered',
        value: String(deliveredCount),
        sub: `${sentCount} sent · ${bouncedCount} bounced · ${fmtPct(deliveryRate)} delivery`,
        icon: 'mail',
        tone: ''
      }
    ];
    items.forEach((item, idx) => {
      const card = create('article', '', 'surface agent-top-kpi-card');
      card.style.setProperty('--kpi-idx', String(idx));
      const copy = create('div', '', 'agent-top-kpi-copy');
      copy.append(
        create('span', item.label, 'agent-top-kpi-label'),
        create('strong', item.value, 'agent-top-kpi-value'),
        create('span', item.sub, 'agent-top-kpi-sub')
      );
      const ico = create('div', '', `agent-top-kpi-ico${item.tone ? ` ${item.tone}` : ''}`);
      ico.append(iconEl(item.icon, 19));
      card.append(copy, ico);
      grid.append(card);
    });
    return grid;
  }

  function buildFunnelStrip(data) {
    const wrap = create('section', '', 'surface card-pad agent-funnel-compact');
    const scopeData = resolveFunnelScopeData(data);
    const stages = scopeData.stages || [];
    const head = create('div', '', 'agent-funnel-compact-head');
    const titleWrap = create('div', '', 'agent-funnel-title-wrap');
    titleWrap.append(
      create('h2', 'Live outreach funnel'),
      create('span', `Updated ${fmtDate(data?.generatedAt)} · 15s live`, 'agent-funnel-live-meta')
    );
    const rightActs = create('div', '', 'actions');
    const openFullBtn = button('Full chart', () => switchTab('metrics'), 'link-btn');
    openFullBtn.type = 'button';
    rightActs.append(openFullBtn);
    head.append(titleWrap, rightActs);

    const track = create('div', '', 'agent-funnel-ribbon');
    track.style.position = 'relative';
    const ribbonTooltip = create('div', '', 'agent-funnel-tooltip');
    ribbonTooltip.setAttribute('role', 'tooltip');
    const showRibbonTip = (node, stage, idx) => {
      const meta = create('div', '', 'agent-funnel-tooltip-meta');
      meta.append(
        create('span', idx === 0 ? 'Entry stage' : `Step: ${fmtPct(stage.conversionFromPrev)}`),
        create('span', idx === 0 ? 'Drop-off: —' : `Drop-off: −${stage.dropOffCount || 0}`)
      );
      ribbonTooltip.replaceChildren(
        create('strong', `${stage.label}: ${stage.count || 0}`),
        create('span', stage.detail || 'Outreach milestone'),
        meta
      );
      const trackRect = track.getBoundingClientRect();
      const nodeRect = node.getBoundingClientRect();
      const rawCenter = nodeRect.left - trackRect.left + nodeRect.width / 2;
      const clampedLeft = Math.max(104, Math.min(Math.max(104, trackRect.width - 104), rawCenter));
      ribbonTooltip.style.left = `${clampedLeft}px`;
      ribbonTooltip.style.top = `${Math.max(0, nodeRect.top - trackRect.top)}px`;
      ribbonTooltip.classList.add('is-visible');
    };
    const hideRibbonTip = () => ribbonTooltip.classList.remove('is-visible');

    const maxCount = Math.max(1, ...stages.map(st => Number(st.count) || 0));
    stages.forEach((stage, idx) => {
      const node = create('button', '', 'agent-funnel-ribbon-step');
      node.type = 'button';
      node.style.setProperty('--funnel-idx', String(idx));
      node.onclick = () => {
        activeFunnelStageKey = stage.key;
        switchTab('metrics');
      };
      node.addEventListener('mouseenter', () => showRibbonTip(node, stage, idx));
      node.addEventListener('focus', () => showRibbonTip(node, stage, idx));
      node.addEventListener('mouseleave', hideRibbonTip);
      node.addEventListener('blur', hideRibbonTip);
      const topLine = create('div', '', 'agent-funnel-ribbon-top');
      topLine.append(
        create('span', stage.label, 'agent-funnel-ribbon-label'),
        create('strong', String(stage.count || 0), 'agent-funnel-ribbon-count')
      );
      const barBg = create('div', '', 'agent-funnel-ribbon-track');
      const barFill = create('div', '', 'agent-funnel-ribbon-fill');
      barFill.style.setProperty('--funnel-idx', String(idx));
      const widthPct = stage.count > 0 ? Math.max(8, Math.round((stage.count / maxCount) * 100)) : 0;
      barFill.style.width = `${widthPct}%`;
      barFill.style.background = FUNNEL_COLORS[idx % FUNNEL_COLORS.length];
      barBg.append(barFill);
      const convText = idx === 0
        ? 'Top of funnel'
        : `${fmtPct(stage.conversionFromPrev)} of prev`;
      node.append(topLine, barBg, create('span', convText, 'agent-funnel-ribbon-rate'));
      track.append(node);
    });
    track.append(ribbonTooltip);
    track.addEventListener('mouseleave', hideRibbonTip);

    wrap.append(head, track);
    return wrap;
  }

  function buildConversionFunnelCard(data) {
    const scopeData = resolveFunnelScopeData(data);
    const stages = scopeData.stages || [];
    const maxCount = Math.max(1, ...stages.map(st => Number(st.count) || 0));
    if (!activeFunnelStageKey || !stages.some(st => st.key === activeFunnelStageKey)) {
      activeFunnelStageKey = stages[0]?.key || '';
    }

    const card = create('section', '', 'surface card-pad stack agent-funnel-card');
    const head = create('div', '', 'agent-funnel-head');
    const copy = create('div', '', 'stack-xs');
    copy.append(
      create('h2', 'Outreach conversion funnel'),
      create('p', scopeData.description || 'Real-time conversion milestones from discovery to email delivery and reply rates.', 'small')
    );

    const controls = create('div', '', 'agent-funnel-controls');
    const scopeBar = create('div', '', 'agent-scope-bar');
    scopeBar.setAttribute('role', 'tablist');
    scopeBar.setAttribute('aria-label', 'Conversion funnel scope');
    for (const key of ['pipeline', 'agentRuns']) {
      const sc = data?.funnel?.scopes?.[key];
      const label = sc?.label || (key === 'pipeline' ? 'Full pipeline' : 'Agent runs');
      const btn = button(label, () => {
        if (funnelScope === key) return;
        funnelScope = key;
        if (latestMetrics) renderMetricsPanel(latestMetrics);
      }, 'agent-scope-btn');
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      const isSelected = funnelScope === key;
      btn.classList.toggle('is-active', isSelected);
      btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
      scopeBar.append(btn);
    }
    const liveStamp = create('span', `Live · ${fmtDate(data?.generatedAt)}`, 'agent-funnel-live-meta');
    controls.append(scopeBar, liveStamp);
    head.append(copy, controls);

    const rateStrip = create('div', '', 'agent-funnel-rates');
    const deliveredCount = Number(scopeData.deliveredCount) || 0;
    const sentCount = Number(scopeData.sentCount) || 0;
    const bouncedCount = Number(scopeData.bouncedCount) || 0;
    const repliedCount = Number(stages.find(st => st.key === 'replied')?.count) || 0;
    const interestedCount = Number(stages.find(st => st.key === 'interested')?.count) || 0;
    rateStrip.append(
      makeKpiCell('Delivery rate', fmtPct(scopeData.deliveryRate), `${deliveredCount}/${sentCount} delivered · ${bouncedCount} bounced`),
      makeKpiCell('Reply rate', fmtPct(scopeData.replyRate), `${repliedCount} repl${repliedCount === 1 ? 'y' : 'ies'} of delivered (${fmtPct(scopeData.replyRateOfSent)} of sent)`),
      makeKpiCell('Interested rate', fmtPct(scopeData.interestedRate), `${interestedCount} positive · ${fmtPct(scopeData.positiveReplyShare)} of replies`)
    );

    const layout = create('div', '', 'agent-funnel-layout');
    const svgWrap = create('div', '', 'agent-funnel-svg-wrap');
    const tooltip = create('div', '', 'agent-funnel-tooltip');
    tooltip.setAttribute('role', 'tooltip');
    const svgW = 460;
    const rowH = 48;
    const gap = 5;
    const padY = 6;
    const svgH = stages.length * (rowH + gap) - gap + padY * 2;
    const svg = svgEl('svg', {
      viewBox: `0 0 ${svgW} ${svgH}`,
      class: 'agent-funnel-svg',
      role: 'img',
      'aria-label': `Conversion funnel chart showing ${stages.map(s => `${s.label}: ${s.count}`).join(', ')}`
    });

    const stageRowsWrap = create('div', '', 'agent-funnel-rows');
    const detailBar = create('div', '', 'agent-funnel-detail');
    const rowEls = new Map();
    const polyEls = new Map();

    function positionTooltip(stage, idx) {
      if (!stage) {
        tooltip.classList.remove('is-visible');
        return;
      }
      const y0 = padY + idx * (rowH + gap);
      const topPct = Math.max(8, Math.min(86, (y0 / svgH) * 100));
      const meta = create('div', '', 'agent-funnel-tooltip-meta');
      meta.append(
        create('span', idx === 0 ? 'Entry stage' : `Step: ${fmtPct(stage.conversionFromPrev)}`),
        create('span', idx === 0 ? 'Drop-off: —' : `Drop-off: −${stage.dropOffCount || 0}`)
      );
      tooltip.replaceChildren(
        create('strong', `${stage.label}: ${stage.count || 0}`),
        create('span', stage.detail || 'Outreach milestone'),
        meta
      );
      tooltip.style.left = '50%';
      tooltip.style.top = `${topPct}%`;
      tooltip.classList.add('is-visible');
    }

    function updateActiveStage(stageKey, showTip = false) {
      activeFunnelStageKey = stageKey;
      const stage = stages.find(st => st.key === stageKey) || stages[0];
      for (const [k, el] of rowEls.entries()) el.classList.toggle('is-active', k === stageKey);
      for (const [k, el] of polyEls.entries()) el.classList.toggle('is-active', k === stageKey);
      if (!stage) {
        detailBar.replaceChildren(create('span', 'Run an investigation or save discovered businesses to populate the funnel.', 'small'));
        tooltip.classList.remove('is-visible');
        return;
      }
      const idx = stages.findIndex(st => st.key === stage.key);
      if (showTip) positionTooltip(stage, idx);
      const swatch = create('span', '', 'agent-funnel-swatch');
      swatch.style.background = FUNNEL_COLORS[idx % FUNNEL_COLORS.length];
      const titleGroup = create('div', '', 'agent-funnel-detail-title');
      titleGroup.append(swatch, create('strong', `${stage.label}: ${stage.count}`), create('span', stage.detail || '', 'small'));
      const statsGroup = create('div', '', 'agent-funnel-detail-stats');
      statsGroup.append(
        create('span', idx === 0 ? 'Entry stage' : `Step: ${fmtPct(stage.conversionFromPrev)}`, 'agent-funnel-stat-chip'),
        create('span', `Overall: ${fmtPct(stage.conversionFromStart)}`, 'agent-funnel-stat-chip'),
        create('span', idx === 0 ? 'Drop-off: —' : `Drop-off: −${stage.dropOffCount || 0}`, 'agent-funnel-stat-chip')
      );
      detailBar.replaceChildren(titleGroup, statsGroup);
    }

    function widthForCount(count) {
      const n = Math.max(0, Number(count) || 0);
      if (n === 0) return 112;
      const minW = 148;
      const maxW = svgW - 12;
      return minW + (maxW - minW) * Math.sqrt(Math.min(1, n / maxCount));
    }

    const widths = stages.map(st => widthForCount(st.count));
    stages.forEach((stage, idx) => {
      const topW = widths[idx];
      const nextW = idx < stages.length - 1 ? widths[idx + 1] : Math.max(108, topW * 0.86);
      const y0 = padY + idx * (rowH + gap);
      const y1 = y0 + rowH;
      const cx = svgW / 2;
      const points = [
        `${(cx - topW / 2).toFixed(1)},${y0}`,
        `${(cx + topW / 2).toFixed(1)},${y0}`,
        `${(cx + nextW / 2).toFixed(1)},${y1}`,
        `${(cx - nextW / 2).toFixed(1)},${y1}`
      ].join(' ');
      const isEmpty = (Number(stage.count) || 0) === 0;
      const fill = isEmpty ? '#edf3f1' : FUNNEL_COLORS[idx % FUNNEL_COLORS.length];
      const useDarkText = isEmpty || idx >= 5;

      const g = svgEl('g', {
        class: 'agent-funnel-segment',
        tabindex: '0',
        role: 'button',
        'aria-label': `${stage.label}: ${stage.count}, ${idx === 0 ? 'start stage' : `${fmtPct(stage.conversionFromPrev)} from previous stage`}`
      });
      g.style.setProperty('--funnel-idx', String(idx));
      const poly = svgEl('polygon', {
        points,
        fill,
        stroke: isEmpty ? '#d5e2df' : 'rgba(255,255,255,0.22)',
        'stroke-width': '1',
        class: 'agent-funnel-poly'
      });
      const countText = svgEl('text', {
        x: cx,
        y: y0 + 21,
        'text-anchor': 'middle',
        fill: useDarkText ? '#0e2426' : '#ffffff',
        class: 'agent-funnel-svg-count'
      });
      countText.textContent = String(stage.count || 0);
      const labelText = svgEl('text', {
        x: cx,
        y: y0 + 36,
        'text-anchor': 'middle',
        fill: useDarkText ? '#334e53' : 'rgba(255,255,255,0.88)',
        class: 'agent-funnel-svg-label'
      });
      labelText.textContent = stage.label.toUpperCase();
      g.append(poly, countText, labelText);
      g.addEventListener('mouseenter', () => updateActiveStage(stage.key, true));
      g.addEventListener('focus', () => updateActiveStage(stage.key, true));
      g.addEventListener('click', () => updateActiveStage(stage.key, true));
      polyEls.set(stage.key, g);
      svg.append(g);

      const row = create('button', '', 'agent-funnel-row');
      row.type = 'button';
      row.style.setProperty('--funnel-idx', String(idx));
      row.addEventListener('mouseenter', () => updateActiveStage(stage.key, true));
      row.addEventListener('focus', () => updateActiveStage(stage.key, true));
      row.addEventListener('click', () => updateActiveStage(stage.key, true));
      row.addEventListener('mouseleave', () => tooltip.classList.remove('is-visible'));
      row.addEventListener('blur', () => tooltip.classList.remove('is-visible'));

      const left = create('div', '', 'agent-funnel-row-left');
      const sw = create('span', '', 'agent-funnel-swatch');
      sw.style.background = fill;
      const copyBox = create('div', '', 'agent-funnel-row-copy');
      copyBox.append(create('strong', stage.label), create('small', stage.detail || ''));
      left.append(sw, copyBox);

      const right = create('div', '', 'agent-funnel-row-metrics');
      right.append(
        create('strong', String(stage.count || 0), 'agent-funnel-row-count'),
        create('span', idx === 0 ? 'Start' : fmtPct(stage.conversionFromPrev), 'agent-funnel-row-pct'),
        create('small', idx === 0 ? '100% total' : `${fmtPct(stage.conversionFromStart)} total · −${stage.dropOffCount || 0}`, 'agent-funnel-row-sub')
      );
      row.append(left, right);
      rowEls.set(stage.key, row);
      stageRowsWrap.append(row);
    });

    svgWrap.addEventListener('mouseleave', () => tooltip.classList.remove('is-visible'));
    svgWrap.append(svg, tooltip);
    layout.append(svgWrap, stageRowsWrap);
    card.append(head, rateStrip, layout, detailBar);
    updateActiveStage(activeFunnelStageKey, false);
    return card;
  }

  function renderMetricsPanel(data) {
    const s = data?.summary || {};
    const kpiGrid = create('section', '', 'surface agent-kpi-strip');
    kpiGrid.append(
      makeKpiCell('Success rate', fmtPct(s.successRate), `${s.completedRuns || 0} completed · ${s.partialRuns || 0} partial · ${s.failedRuns || 0} failed`),
      makeKpiCell('Reply count', String(s.replyCount || 0), `${s.sentCount || 0} sent · ${fmtPct(s.replyRate)} reply rate`),
      makeKpiCell('Average duration', fmtDuration(s.avgDurationMs), `Median ${fmtDuration(s.medianDurationMs)} · Slowest ${fmtDuration(s.maxDurationMs)}`),
      makeKpiCell('Active runs', String(s.activeRuns || 0), `${s.totalRuns || 0} total runs · ${s.totalRetries || 0} retries`),
      makeKpiCell('Worker queue', String(s.pendingTasks || 0), `${s.runningTasks || 0} running · ${s.staleLeases || 0} expired leases`),
      makeKpiCell('Task latency', fmtDuration(s.avgTaskDurationMs), `P95 ${fmtDuration(s.p95TaskDurationMs)} · ${s.providerErrors || 0} provider errors`)
    );
    const funnelCard = buildConversionFunnelCard(data);

    const outcomesCard = create('section', '', 'surface card-pad stack');
    outcomesCard.append(
      create('h2', 'Outreach reply breakdown'),
      create('p', 'Counts are derived from Agent Studio runs matched to sent drafts and recorded lead responses.', 'small')
    );
    const outcomeRow = create('div', '', 'agent-outcome-grid');
    outcomeRow.append(
      makeKpiCell('Interested', String(s.interestedCount || 0), 'Positive replies'),
      makeKpiCell('Declined or opt-out', String(s.declinedCount || 0), 'Stopped outreach'),
      makeKpiCell('Other replies', String(s.otherRepliesCount || 0), 'Questions or follow-ups'),
      makeKpiCell('Bounced', String(s.bouncedCount || 0), 'Undeliverable addresses'),
      makeKpiCell('Saved drafts', String(s.draftsCount || 0), 'Awaiting review or sent')
    );
    outcomesCard.append(outcomeRow);

    const agentCard = create('section', '', 'surface card-pad stack');
    agentCard.append(
      create('h2', 'Specialist agent performance'),
      create('p', 'Per-agent completion rates, average retry depth, and average task execution duration.', 'small')
    );
    const agentWrap = create('div', '', 'agent-table-scroll');
    const agentTable = document.createElement('table');
    agentTable.className = 'agent-data-table';
    const aHead = document.createElement('thead');
    const aHeadRow = document.createElement('tr');
    for (const col of ['Agent', 'Runs', 'Success rate', 'Avg attempts', 'Avg duration', 'Active / Retrying', 'Failed']) {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = col;
      if (col !== 'Agent') th.className = 'num';
      aHeadRow.append(th);
    }
    aHead.append(aHeadRow);
    const aBody = document.createElement('tbody');
    for (const agent of data.agents || []) {
      const tr = document.createElement('tr');
      const nameTd = document.createElement('td');
      nameTd.append(create('strong', agent.label || agent.agentKey));
      if (agent.lastError) {
        const err = create('div', agent.lastError, 'agent-table-note');
        nameTd.append(err);
      }
      const totalTd = create('td', `${agent.complete}/${agent.total}`, 'num');
      const rateTd = document.createElement('td');
      rateTd.className = 'num';
      const meterWrap = create('div', '', 'agent-rate-cell');
      const bar = document.createElement('progress');
      bar.className = 'agent-rate-meter';
      bar.max = 100;
      bar.value = agent.successRate ?? 0;
      bar.setAttribute('aria-label', `${agent.label} success rate`);
      meterWrap.append(bar, create('span', fmtPct(agent.successRate)));
      rateTd.append(meterWrap);
      const attTd = create('td', agent.avgAttempts === null ? '—' : String(agent.avgAttempts), 'num');
      const durTd = create('td', fmtDuration(agent.avgDurationMs), 'num');
      const actTd = create('td', String((agent.running || 0) + (agent.retrying || 0)), 'num');
      const failTd = create('td', String(agent.failed || 0), agent.failed ? 'num agent-state-bad' : 'num');
      tr.append(nameTd, totalTd, rateTd, attTd, durTd, actTd, failTd);
      aBody.append(tr);
    }
    agentTable.append(aHead, aBody);
    agentWrap.append(agentTable);
    agentCard.append(agentWrap);

    const runsCard = create('section', '', 'surface card-pad stack');
    runsCard.append(create('h2', 'Recent investigation runs'));
    const summaries = data.runSummaries || [];
    if (!summaries.length) {
      runsCard.append(create('p', 'No investigations have been recorded yet. Start a run in the Studio tab to collect performance metrics.', 'small'));
    } else {
      const rWrap = create('div', '', 'agent-table-scroll');
      const rTable = document.createElement('table');
      rTable.className = 'agent-data-table';
      const rHead = document.createElement('thead');
      const rHeadRow = document.createElement('tr');
      for (const col of ['Business', 'Status', 'Steps', 'Duration', 'Retries', 'Outreach / Reply', 'Created', 'Action']) {
        const th = document.createElement('th');
        th.scope = 'col';
        th.textContent = col;
        if (['Steps', 'Duration', 'Retries'].includes(col)) th.className = 'num';
        rHeadRow.append(th);
      }
      rHead.append(rHeadRow);
      const rBody = document.createElement('tbody');
      for (const item of summaries) {
        const tr = document.createElement('tr');
        const bTd = create('td', item.businessName || 'Business');
        const stTd = create('td', item.status, statusTextClass(item.status));
        const stepTd = create('td', `${item.completedTasks}/${item.totalTasks}`, 'num');
        const durTd = create('td', fmtDuration(item.durationMs), 'num');
        const retTd = create('td', String(item.retryCount || 0), 'num');
        const outText = item.replyStatus
          ? item.replyStatus
          : item.sent
            ? 'Sent'
            : item.draftStatus
              ? `Draft (${item.draftStatus})`
              : '—';
        const outTd = create('td', outText, item.replyStatus ? statusTextClass(item.replyStatus) : '');
        const createdTd = create('td', fmtDate(item.createdAt), 'nowrap-cell');
        const actTd = document.createElement('td');
        const inspectBtn = button('Inspect', () => {
          selectedDiagnosticRunId = item.id;
          switchTab('diagnostics');
        }, 'link-btn');
        inspectBtn.type = 'button';
        actTd.append(inspectBtn);
        tr.append(bTd, stTd, stepTd, durTd, retTd, outTd, createdTd, actTd);
        rBody.append(tr);
      }
      rTable.append(rHead, rBody);
      rWrap.append(rTable);
      runsCard.append(rWrap);
    }

    metricsBody.replaceChildren(kpiGrid, funnelCard, outcomesCard, agentCard, runsCard);
    metricsStatus.textContent = `Updated ${fmtDate(data.generatedAt)} · ${s.totalRuns || 0} run${s.totalRuns === 1 ? '' : 's'} analyzed.`;
  }

  function renderLogRows(container, allLogs) {
    const q = logQueryText.trim().toLowerCase();
    const filtered = allLogs.filter(entry => {
      if (logCategoryFilter !== 'all') {
        if (logCategoryFilter === 'messages' && entry.source !== 'message') return false;
        if (logCategoryFilter !== 'messages' && entry.category !== logCategoryFilter) return false;
      }
      if (!q) return true;
      return `${entry.businessName} ${entry.taskKey} ${entry.eventType} ${entry.message}`.toLowerCase().includes(q);
    });
    if (!filtered.length) {
      container.replaceChildren(create('p', 'No execution logs match the current filter.', 'small'));
      return;
    }
    const wrap = create('div', '', 'agent-table-scroll');
    const table = document.createElement('table');
    table.className = 'agent-data-table agent-log-table';
    const thead = document.createElement('thead');
    const hrow = document.createElement('tr');
    for (const col of ['Time', 'Event', 'Business / Task', 'Message']) {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = col;
      hrow.append(th);
    }
    thead.append(hrow);
    const tbody = document.createElement('tbody');
    for (const entry of filtered) {
      const tr = document.createElement('tr');
      const timeTd = create('td', fmtDate(entry.timestamp), 'nowrap-cell mono-cell');
      const eventTd = create('td', entry.eventType, `mono-cell ${entry.category === 'error' ? 'agent-state-bad' : entry.category === 'retry' ? 'agent-state-active' : ''}`);
      const ctxParts = [entry.businessName, entry.taskKey].filter(Boolean).join(' · ') || '—';
      const ctxTd = create('td', ctxParts);
      const msgTd = create('td', entry.message || '—');
      tr.append(timeTd, eventTd, ctxTd, msgTd);
      tbody.append(tr);
    }
    table.append(thead, tbody);
    wrap.append(table);
    container.replaceChildren(wrap);
  }

  function renderDiagnosticsPanel(data) {
    const checks = data.runtimeChecks || {};
    const readinessCard = create('section', '', 'surface card-pad stack');
    readinessCard.append(
      create('h2', 'Runtime readiness'),
      create('p', 'Live server capability checks for automated outreach transitions. Secret values are never exposed.', 'small')
    );
    const checksGrid = create('div', '', 'agent-checks-grid');
    const workerInfo = data.workerStatus || null;
    const workerTickText = workerInfo?.lastCompletedAt
      ? fmtDate(workerInfo.lastCompletedAt)
      : (workerInfo?.lastStartedAt ? fmtDate(workerInfo.lastStartedAt) : 'Awaiting first tick');
    const workerHealthy = workerInfo?.status === 'complete' || workerInfo?.status === 'running' || (checks.cronConfigured && !workerInfo?.lastError);
    const checkItems = [
      ['Gemini API', checks.geminiConfigured ? 'Configured' : 'Missing', Boolean(checks.geminiConfigured)],
      ['Storage backend', checks.supabaseConfigured ? 'Supabase' : 'Local file', Boolean(checks.supabaseConfigured)],
      ['Cron worker', checks.cronConfigured ? 'CRON_SECRET ready' : 'Missing CRON_SECRET', Boolean(checks.cronConfigured)],
      ['QStash chaining', checks.qstashConfigured ? 'Enabled' : 'Optional (5m cron)', true],
      ['Last cron tick', workerTickText, workerHealthy],
      ['Tab Web Worker', agentBgWorkerState.mode === 'web-worker' && agentBgWorkerState.running ? 'Active (background-safe)' : 'Fallback polling', true],
      ['Tavily search', checks.tavilyConfigured ? 'Configured' : 'Bing RSS fallback', Boolean(checks.tavilyConfigured)],
      ['Service offer', checks.offerConfigured ? 'Set in Settings' : 'Missing offer', Boolean(checks.offerConfigured)],
      ['Gmail sender', checks.gmailConnected ? 'Connected' : 'Not connected', Boolean(checks.gmailConnected)],
      ['Queue gate', checks.pauseNewRuns ? 'Paused' : 'Active', !checks.pauseNewRuns],
      ['Daily quota', `${checks.runsToday || 0} / ${checks.dailyRunLimit || 0} used`, (checks.runsToday || 0) < (checks.dailyRunLimit || 1)]
    ];
    for (const [label, value, ok] of checkItems) {
      const row = create('div', '', 'agent-check-item');
      row.append(create('span', label, 'agent-check-label'), create('strong', value, ok ? 'agent-state-ok' : 'agent-state-bad'));
      checksGrid.append(row);
    }
    readinessCard.append(checksGrid);

    const anomalyCard = create('section', '', 'surface card-pad stack');
    const anomalies = data.anomalies || [];
    anomalyCard.append(create('h2', `Transition checks (${anomalies.length})`));
    if (!anomalies.length) {
      anomalyCard.append(create('p', 'No stalled runs, expired leases, blocked dependencies, or exhausted retries detected.', 'small'));
    } else {
      const list = create('div', '', 'agent-anomaly-list');
      for (const item of anomalies) {
        const row = create('div', '', 'agent-anomaly-row');
        const head = create('div', '', 'agent-anomaly-head');
        head.append(
          create('strong', `${item.severity.toUpperCase()} · ${item.businessName}${item.taskKey ? ` · ${item.taskKey}` : ''}`, statusTextClass(item.severity === 'error' ? 'failed' : item.severity === 'warn' ? 'retrying' : 'queued')),
          create('span', fmtDate(item.timestamp), 'small mono-cell')
        );
        row.append(head, create('p', item.message, 'small'));
        list.append(row);
      }
      anomalyCard.append(list);
    }

    const matrixCard = create('section', '', 'surface card-pad stack');
    const summaries = data.runSummaries || [];
    matrixCard.append(create('h2', 'Run state transition matrix'));
    if (!summaries.length) {
      matrixCard.append(create('p', 'No runs available to inspect yet. Start an investigation in the Studio tab.', 'small'));
    } else {
      const runOptions = {};
      for (const r of summaries.slice(0, 20)) {
        runOptions[r.id] = `${r.businessName} · ${r.status} · ${fmtDate(r.createdAt)}`;
      }
      if (!selectedDiagnosticRunId || !data.tasksByRunId?.[selectedDiagnosticRunId]) {
        selectedDiagnosticRunId = summaries.find(r => data.tasksByRunId?.[r.id])?.id || summaries[0].id;
      }
      const runPicker = selectField('Select investigation run', 'diagnosticRun', runOptions, selectedDiagnosticRunId);
      const matrixContainer = create('div', '', 'agent-table-scroll');
      const paintMatrix = runId => {
        const runTasks = data.tasksByRunId?.[runId] || [];
        if (!runTasks.length) {
          matrixContainer.replaceChildren(create('p', 'No task transition rows found for this run.', 'small'));
          return;
        }
        const statusByKey = new Map(runTasks.map(t => [t.task_key, t.status]));
        const mTable = document.createElement('table');
        mTable.className = 'agent-data-table';
        const mHead = document.createElement('thead');
        const mhRow = document.createElement('tr');
        for (const col of ['Step', 'State', 'Attempts', 'Dependencies', 'Next eligible', 'Lease', 'Last error']) {
          const th = document.createElement('th');
          th.scope = 'col';
          th.textContent = col;
          if (col === 'Attempts') th.className = 'num';
          mhRow.append(th);
        }
        mHead.append(mhRow);
        const mBody = document.createElement('tbody');
        for (const t of runTasks) {
          const tr = document.createElement('tr');
          const deps = (t.dependencies || []).map(d => `${d} (${statusByKey.get(d) || 'missing'})`).join(', ') || 'None';
          const availMs = t.available_at ? Date.parse(t.available_at) : null;
          const availText = !availMs || availMs <= Date.now() ? 'Ready' : `In ${Math.max(1, Math.round((availMs - Date.now()) / 1000))}s`;
          const leaseMs = t.lease_until ? Date.parse(t.lease_until) : null;
          const leaseText = !leaseMs ? '—' : leaseMs <= Date.now() ? 'Expired' : `Active until ${fmtDate(t.lease_until)}`;
          tr.append(
            create('td', t.task_key, 'mono-cell'),
            create('td', t.status, statusTextClass(t.status)),
            create('td', `${t.attempts || 0}/${t.max_attempts || 3}`, 'num'),
            create('td', deps, 'small'),
            create('td', t.status === 'complete' || t.status === 'cancelled' || t.status === 'skipped' ? '—' : availText, 'nowrap-cell'),
            create('td', leaseText, leaseMs && leaseMs <= Date.now() ? 'nowrap-cell agent-state-bad' : 'nowrap-cell small'),
            create('td', t.last_error || '—', t.last_error ? 'small agent-state-bad' : 'small')
          );
          mBody.append(tr);
        }
        mTable.append(mHead, mBody);
        matrixContainer.replaceChildren(mTable);
      };
      runPicker.lastChild.onchange = () => {
        selectedDiagnosticRunId = runPicker.lastChild.value;
        paintMatrix(selectedDiagnosticRunId);
      };
      paintMatrix(selectedDiagnosticRunId);
      matrixCard.append(runPicker, matrixContainer);
    }

    const logCard = create('section', '', 'surface card-pad stack');
    const logHeader = create('div', '', 'agent-log-header');
    logHeader.append(create('h2', `Execution logs (${(data.executionLogs || []).length})`));
    const copyLogBtn = btnWithIcon('copy', 'Copy JSON', async () => {
      try {
        await navigator.clipboard.writeText(JSON.stringify(data.executionLogs || [], null, 2));
        report('Copied execution logs JSON to clipboard.');
      } catch {
        report('Could not access clipboard.', true);
      }
    }, 'secondary');
    copyLogBtn.type = 'button';
    logHeader.append(copyLogBtn);

    const logControls = create('div', '', 'agent-log-controls');
    const filterGroup = create('div', '', 'agent-tab-bar');
    const filterButtons = {};
    const logTableWrap = create('div');
    const updateFilterUI = () => {
      for (const [k, btn] of Object.entries(filterButtons)) {
        btn.classList.toggle('is-active', logCategoryFilter === k);
        btn.setAttribute('aria-pressed', logCategoryFilter === k ? 'true' : 'false');
      }
      renderLogRows(logTableWrap, data.executionLogs || []);
    };
    for (const [k, label] of [['all', 'All'], ['transition', 'Transitions'], ['retry', 'Retries'], ['error', 'Errors'], ['messages', 'Messages']]) {
      const fBtn = document.createElement('button');
      fBtn.type = 'button';
      fBtn.className = 'agent-tab-btn';
      fBtn.textContent = label;
      fBtn.onclick = () => { logCategoryFilter = k; updateFilterUI(); };
      filterButtons[k] = fBtn;
      filterGroup.append(fBtn);
    }
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'agent-log-search';
    searchInput.placeholder = 'Filter by business, task, or error…';
    searchInput.value = logQueryText;
    searchInput.oninput = () => { logQueryText = searchInput.value; updateFilterUI(); };
    logControls.append(filterGroup, searchInput);
    updateFilterUI();
    logCard.append(logHeader, logControls, logTableWrap);

    diagnosticsBody.replaceChildren(readinessCard, anomalyCard, matrixCard, logCard);
    diagnosticsStatus.textContent = `Updated ${fmtDate(data.generatedAt)} · ${anomalies.length} transition alert${anomalies.length === 1 ? '' : 's'} · ${(data.executionLogs || []).length} log entries.`;
  }

  async function loadMetrics(showBusy = false) {
    if (showBusy) {
      metricsStatus.textContent = 'Refreshing metrics…';
      diagnosticsStatus.textContent = 'Refreshing diagnostics…';
    }
    try {
      const data = await api('/api/agents/metrics');
      if (!shell.isConnected || currentUser?.id !== ownerId) return { ok: false, skipped: true };
      latestMetrics = data;
      latestServerWorkerStatus = data.workerStatus || null;
      latestCronConfigured = Boolean(data.runtimeChecks?.cronConfigured);
      latestQstashConfigured = Boolean(data.runtimeChecks?.qstashConfigured);
      renderWorkerHeartbeatStrip();
      studioTopKpis.replaceChildren(buildAgentTopKpis(data));
      studioFunnelStrip.replaceChildren(buildFunnelStrip(data));
      renderMetricsPanel(data);
      renderDiagnosticsPanel(data);
      return { ok: true };
    } catch (error) {
      const safeMsg = sanitizeUserErrorMessage(error?.message, error?.status || 0);
      metricsStatus.textContent = safeMsg;
      if (isAdminViewer) diagnosticsStatus.textContent = error.message;
      const isRetryable = error?.status === 429 || (error?.status >= 500) || error?.name === 'TypeError' || /\b(503|502|504)\b/.test(error?.message || '');
      return { ok: false, retryable: isRetryable, retryAfterMs: error?.retryAfterMs || 0, status: error?.status || 0 };
    }
  }

  function formatRelativeAgo(isoOrMs) {
    const ms = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs || '');
    if (!Number.isFinite(ms) || ms <= 0) return '—';
    const diff = Math.max(0, Date.now() - ms);
    if (diff < 8000) return 'just now';
    if (diff < 60_000) return `${Math.round(diff / 1000)}s ago`;
    if (diff < 3_600_000) return `${Math.round(diff / 60_000)}m ago`;
    if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)}h ago`;
    return `${Math.round(diff / 86_400_000)}d ago`;
  }

  function renderWorkerHeartbeatStrip() {
    if (!studioWorkerStrip.isConnected) return;
    studioWorkerStrip.replaceChildren();
    const isWebWorker = agentBgWorkerState.mode === 'web-worker' && agentBgWorkerState.running;
    const runningCount = cachedRuns.filter(r => r?.status === 'running').length;
    const queuedCount = cachedRuns.filter(r => r?.status === 'queued').length;
    const activeCount = runningCount + queuedCount;
    const activeLabel = [runningCount ? runningCount + ' running' : '', queuedCount ? queuedCount + ' queued' : ''].filter(Boolean).join(' · ');
    const cooldownMs = Date.parse(latestServerWorkerStatus?.cooldownUntil || '') || 0;
    const inCooldown = cooldownMs > Date.now();
    const stripState = inCooldown || agentBgWorkerState.failures > 0
      ? 'warn'
      : (activeCount > 0 || agentBgWorkerState.ticking ? 'active' : 'idle');
    studioWorkerStrip.className = `agent-worker-strip is-${stripState}`;

    const infoWrap = create('div', '', 'agent-worker-info');
    const indicator = create('span', '', `agent-worker-indicator is-${stripState}`);
    indicator.setAttribute('aria-hidden', 'true');
    const primaryLabel = isAdminViewer
      ? (isWebWorker
          ? (activeCount > 0
              ? `Background Web Worker active · ${activeLabel}`
              : 'Background Web Worker monitoring queue')
          : (activeCount > 0
              ? `Standard polling active · ${activeLabel}`
              : 'Queue idle · Monitoring for new runs'))
      : (inCooldown || agentBgWorkerState.failures > 0
          ? 'Updates paused briefly'
          : (activeCount > 0
              ? activeLabel+' investigation'+(activeCount===1?'':'s')
              : 'Ready for new investigations'));
    const details = [];
    if (isAdminViewer) {
      if (agentBgWorkerState.lastTickAt) details.push(`Checked ${formatRelativeAgo(agentBgWorkerState.lastTickAt)}`);
      if (agentBgWorkerState.intervalMs) details.push(`Next ${Math.max(1, Math.round(agentBgWorkerState.intervalMs / 1000))}s`);
      if (inCooldown) {
        details.push(`Provider cooldown (${fmtDuration(cooldownMs - Date.now())})`);
      } else if (latestServerWorkerStatus?.lastCompletedAt) {
        details.push(`Server cron ${formatRelativeAgo(latestServerWorkerStatus.lastCompletedAt)}`);
      } else if (latestCronConfigured) {
        details.push('CRON_SECRET ready');
      }
      if (latestQstashConfigured) details.push('QStash on');
      if (agentBgWorkerState.failures > 0) details.push(`Backoff retry #${agentBgWorkerState.failures}`);
    } else {
      if (inCooldown || agentBgWorkerState.failures > 0) {
        details.push('Retrying automatically in a moment');
      } else if (agentBgWorkerState.lastTickAt) {
        details.push(`Updated ${formatRelativeAgo(agentBgWorkerState.lastTickAt)}`);
        details.push('Continues automatically in the background');
      } else {
        details.push('Continues automatically when you switch tabs');
      }
    }

    const textCol = create('div', '', 'agent-worker-text');
    textCol.append(
      create('strong', primaryLabel, 'agent-worker-title'),
      create('span', details.join(' · ') || 'Continues automatically when you switch tabs.', 'agent-worker-meta')
    );
    infoWrap.append(indicator, textCol);

    const syncBtn = btnWithIcon('rotateCcw', agentBgWorkerState.ticking ? 'Syncing…' : 'Sync now', () => {
      if (agentBgWorker) {
        agentBgWorker.postMessage({ type: 'tick_now' });
      } else {
        void load(false);
        void loadMetrics(false);
      }
    }, `btn-soft agent-worker-sync${agentBgWorkerState.ticking ? ' is-spinning' : ''}`, 12);
    syncBtn.type = 'button';
    syncBtn.disabled = agentBgWorkerState.ticking;
    studioWorkerStrip.append(infoWrap, syncBtn);
  }
  renderWorkerHeartbeatStrip();

  let simScenarios = [];
  let simSuiteResult = null;
  let selectedSimResultId = '';

  function renderSimulationControls() {
    simulationControlsCard.replaceChildren();
    simulationControlsCard.append(
      create('h2', 'Automated pipeline test simulation'),
      create('p', 'Verify discovered businesses transition cleanly from initial business research through all 7 agents, QA gates, and dry-run email dispatch. Runs strictly in memory — zero API credits used, zero emails sent, and no saved data modified.', 'small')
    );
    const leadOpts = { '': 'Synthetic sample (Northstar Dental Studio)' };
    for (const lead of leads.slice(0, 100)) {
      leadOpts[lead.id] = [lead.name, lead.city].filter(Boolean).join(' · ');
    }
    const simLeadSelect = selectField('Test business (read-only snapshot)', 'simLeadId', leadOpts);
    const scenarioOpts = {};
    for (const sc of simScenarios) scenarioOpts[sc.id] = sc.label;
    if (!Object.keys(scenarioOpts).length) scenarioOpts.happy_path = 'Discovered business → full dispatch';
    const simScenarioSelect = selectField('Single scenario to inspect', 'simScenarioId', scenarioOpts);
    const grid = create('div', '', 'grid-2');
    grid.append(simLeadSelect, simScenarioSelect);

    const togglesRow = create('div', '', 'agent-sim-toggles');
    const simAutoLabel = document.createElement('label');
    simAutoLabel.className = 'agent-autosend-row';
    const simAutoCheck = document.createElement('input');
    simAutoCheck.type = 'checkbox';
    simAutoCheck.checked = true;
    simAutoLabel.append(simAutoCheck, create('span', 'Simulate auto-send enabled'));

    const simGmailLabel = document.createElement('label');
    simGmailLabel.className = 'agent-autosend-row';
    const simGmailCheck = document.createElement('input');
    simGmailCheck.type = 'checkbox';
    simGmailCheck.checked = true;
    simGmailLabel.append(simGmailCheck, create('span', 'Simulate Gmail connected'));
    togglesRow.append(simAutoLabel, simGmailLabel);

    const actionsRow = create('div', '', 'actions agent-sim-actions');
    const runAllBtn = btnWithIcon('sparkles', 'Run full test suite', async () => {
      runAllBtn.disabled = true;
      runOneBtn.disabled = true;
      simulationStatus.textContent = 'Running all sandbox pipeline scenarios…';
      try {
        const res = await api('/api/agents/simulate', {
          mode: 'all',
          leadId: simLeadSelect.lastChild.value || '',
          autoSendAfterQa: simAutoCheck.checked,
          gmailConnected: simGmailCheck.checked
        });
        if (!shell.isConnected || currentUser?.id !== ownerId) return;
        simSuiteResult = res.suite;
        selectedSimResultId = simSuiteResult.results?.[0]?.id || '';
        renderSimulationResults();
        simulationStatus.textContent = simSuiteResult.allPassed
          ? `All ${simSuiteResult.passedCount}/${simSuiteResult.total} scenarios passed in ${simSuiteResult.durationMs}ms.`
          : `${simSuiteResult.passedCount}/${simSuiteResult.total} scenarios passed — inspect failures below.`;
      } catch (error) {
        simulationStatus.textContent = error.message;
        report(error.message, true);
      } finally {
        runAllBtn.disabled = false;
        runOneBtn.disabled = false;
      }
    });
    runAllBtn.type = 'button';

    const runOneBtn = btnWithIcon('search', 'Run selected scenario', async () => {
      runAllBtn.disabled = true;
      runOneBtn.disabled = true;
      simulationStatus.textContent = 'Running selected sandbox scenario…';
      try {
        const res = await api('/api/agents/simulate', {
          mode: 'single',
          scenarioId: simScenarioSelect.lastChild.value || 'happy_path',
          leadId: simLeadSelect.lastChild.value || '',
          autoSendAfterQa: simAutoCheck.checked,
          gmailConnected: simGmailCheck.checked
        });
        if (!shell.isConnected || currentUser?.id !== ownerId) return;
        const single = res.result;
        simSuiteResult = {
          sandbox: true,
          total: 1,
          passedCount: single.passed ? 1 : 0,
          failedCount: single.passed ? 0 : 1,
          allPassed: single.passed,
          durationMs: single.durationMs,
          results: [single],
          ranAt: single.ranAt
        };
        selectedSimResultId = single.id;
        renderSimulationResults();
        simulationStatus.textContent = single.passed
          ? `Scenario "${single.scenario.label}" passed in ${single.durationMs}ms.`
          : `Scenario "${single.scenario.label}" failed — inspect assertions below.`;
      } catch (error) {
        simulationStatus.textContent = error.message;
        report(error.message, true);
      } finally {
        runAllBtn.disabled = false;
        runOneBtn.disabled = false;
      }
    }, 'secondary');
    runOneBtn.type = 'button';

    actionsRow.append(runAllBtn, runOneBtn);
    simulationControlsCard.append(grid, togglesRow, actionsRow);
  }

  function renderSimulationDetail(detailCardTarget, item) {
    detailCardTarget.replaceChildren();
    if (!item) return;

    const head = create('div', '', 'agent-detail-title');
    const titleWrap = create('div', '', 'stack');
    titleWrap.append(
      create('h2', item.scenario.label),
      create('p', `${item.business.name} · ${item.business.industry} · ${item.scenario.description}`, 'small')
    );
    const badge = create('span', item.passed ? 'PASS' : 'FAIL', `pill ${item.passed ? 'agent-status-complete' : 'agent-status-failed'}`);
    head.append(titleWrap, badge);

    // Stage transition strip
    const flowStrip = create('div', '', 'agent-sim-flow');
    const stages = [
      ['Discovery intake', 'ok'],
      [`Queue (${item.researchJob?.stage || '—'})`, item.dispatchStatus === 'dispatched' ? 'ok' : 'warn'],
      [`Agents (${item.progress?.completed || 0}/${item.progress?.total || 0})`, item.runStatus === 'complete' ? 'ok' : 'bad'],
      [`QA (${item.qaStatus})`, item.qaStatus === 'passed' ? 'ok' : 'warn'],
      [`Dispatch (${item.dispatchStatus})`, item.dispatchStatus === 'dispatched' ? 'ok' : 'warn']
    ];
    for (const [label, tone] of stages) {
      flowStrip.append(create('span', label, `agent-sim-stage is-${tone}`));
    }

    // Assertions card
    const assertSection = create('div', '', 'agent-result-section stack');
    assertSection.append(create('h3', 'Assertions'));
    const assertList = create('div', '', 'agent-sim-list');
    for (const a of item.assertions || []) {
      const row = create('div', '', 'agent-sim-check-row');
      const left = create('div', '', 'stack');
      left.append(create('strong', a.label), create('small', a.detail, 'small'));
      row.append(left, create('span', a.passed ? 'PASS' : 'FAIL', a.passed ? 'agent-state-ok nowrap-cell' : 'agent-state-bad nowrap-cell'));
      assertList.append(row);
    }
    assertSection.append(assertList);

    // Safety gates table
    const gatesSection = create('div', '', 'agent-result-section stack');
    gatesSection.append(create('h3', 'Pre-dispatch safety gates'));
    const gWrap = create('div', '', 'agent-table-scroll');
    const gTable = document.createElement('table');
    gTable.className = 'agent-data-table';
    const gHead = document.createElement('thead');
    const ghRow = document.createElement('tr');
    for (const col of ['Gate', 'Result', 'Detail']) {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = col;
      ghRow.append(th);
    }
    gHead.append(ghRow);
    const gBody = document.createElement('tbody');
    for (const g of item.gateChecks || []) {
      const tr = document.createElement('tr');
      tr.append(
        create('td', g.label),
        create('td', g.passed ? 'PASS' : 'BLOCKED', g.passed ? 'agent-state-ok nowrap-cell' : 'agent-state-bad nowrap-cell'),
        create('td', g.detail, 'small')
      );
      gBody.append(tr);
    }
    gTable.append(gHead, gBody);
    gWrap.append(gTable);
    gatesSection.append(gWrap);

    // Timeline trace
    const traceSection = create('div', '', 'agent-result-section stack');
    const traceHead = create('div', '', 'agent-log-header');
    traceHead.append(create('h3', `Execution timeline (${(item.timeline || []).length} events)`));
    const copyTraceBtn = btnWithIcon('copy', 'Copy JSON', async () => {
      try {
        await navigator.clipboard.writeText(JSON.stringify(item, null, 2));
        report('Copied simulation report JSON to clipboard.');
      } catch {
        report('Could not access clipboard.', true);
      }
    }, 'secondary');
    copyTraceBtn.type = 'button';
    traceHead.append(copyTraceBtn);
    const traceList = create('div', '', 'agent-activity-list');
    for (const ev of item.timeline || []) {
      const line = create('div', '', `agent-activity-item agent-sim-trace-${ev.status || 'ok'}`);
      line.append(
        create('span', `[${ev.phase}] ${ev.detail}`),
        create('small', `#${ev.index}`, 'small mono-cell')
      );
      traceList.append(line);
    }
    traceSection.append(traceHead, traceList);

    const sections = [head, flowStrip, assertSection, gatesSection];
    if (item.draftPreview) {
      const mailSection = create('div', '', 'agent-result-section stack');
      mailSection.append(
        create('h3', item.dispatchPayload ? 'Dispatched email preview (dry-run)' : 'Held draft preview'),
        create('p', `To: ${item.draftPreview.to || '—'} · Subject: ${item.draftPreview.subject} · Cited claims: ${item.draftPreview.claimsCount}`, 'small'),
        create('pre', item.draftPreview.body, 'agent-sim-mail-body')
      );
      if (item.dispatchPayload) {
        mailSection.append(create('p', `Idempotency requestId: ${item.dispatchPayload.requestId} · Thread ID: ${item.dispatchPayload.threadId}`, 'small mono-cell'));
      }
      sections.push(mailSection);
    }
    sections.push(traceSection);
    detailCardTarget.replaceChildren(...sections);
  }

  function renderSimulationResults() {
    simulationResultsWrap.replaceChildren();
    if (!simSuiteResult) return;
    const results = simSuiteResult.results || [];
    const dispatchedCount = results.filter(r => r.dispatchStatus === 'dispatched').length;
    const blockedCount = results.filter(r => r.dispatchStatus === 'blocked').length;

    const kpiStrip = create('section', '', 'surface agent-kpi-strip');
    kpiStrip.append(
      makeKpiCell('Scenarios passed', `${simSuiteResult.passedCount}/${simSuiteResult.total}`, simSuiteResult.allPassed ? 'All assertions verified' : `${simSuiteResult.failedCount} failed`),
      makeKpiCell('Dispatched (dry-run)', String(dispatchedCount), 'Completed 7/7 + QA pass'),
      makeKpiCell('Safely blocked', String(blockedCount), 'Caught by QA or safety gate'),
      makeKpiCell('Simulation time', `${simSuiteResult.durationMs}ms`, 'In-memory sandbox')
    );

    const tableCard = create('section', '', 'surface card-pad stack');
    tableCard.append(create('h2', 'Scenario matrix'));
    const tWrap = create('div', '', 'agent-table-scroll');
    const sTable = document.createElement('table');
    sTable.className = 'agent-data-table';
    const sHead = document.createElement('thead');
    const shRow = document.createElement('tr');
    for (const col of ['Scenario', 'Queue stage', 'Run', 'QA', 'Dispatch', 'Verdict', 'Time']) {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = col;
      if (col === 'Time') th.className = 'num';
      shRow.append(th);
    }
    sHead.append(shRow);
    const sBody = document.createElement('tbody');
    const detailCardTarget = create('section', '', 'surface card-pad stack');

    for (const item of results) {
      const tr = document.createElement('tr');
      tr.className = `agent-sim-row${item.id === selectedSimResultId ? ' is-selected' : ''}`;
      tr.onclick = () => {
        selectedSimResultId = item.id;
        for (const r of sBody.querySelectorAll('tr')) r.classList.remove('is-selected');
        tr.classList.add('is-selected');
        renderSimulationDetail(detailCardTarget, item);
      };
      tr.append(
        create('td', item.scenario.label),
        create('td', item.researchJob?.stage || '—', 'mono-cell'),
        create('td', `${item.runStatus} (${item.progress?.completed || 0}/${item.progress?.total || 0})`, statusTextClass(item.runStatus)),
        create('td', item.qaStatus, statusTextClass(item.qaStatus)),
        create('td', item.dispatchStatus, item.dispatchStatus === 'dispatched' ? 'agent-state-ok nowrap-cell' : 'agent-state-active nowrap-cell'),
        create('td', item.passed ? 'PASS' : 'FAIL', item.passed ? 'agent-state-ok nowrap-cell' : 'agent-state-bad nowrap-cell'),
        create('td', `${item.durationMs}ms`, 'num')
      );
      sBody.append(tr);
    }
    sTable.append(sHead, sBody);
    tWrap.append(sTable);
    tableCard.append(tWrap);

    const activeItem = results.find(r => r.id === selectedSimResultId) || results[0];
    renderSimulationDetail(detailCardTarget, activeItem);

    simulationResultsWrap.append(kpiStrip, tableCard, detailCardTarget);
  }

  async function loadSimulationScenarios(showBusy = false) {
    if (showBusy) simulationStatus.textContent = 'Refreshing simulation scenarios…';
    try {
      const data = await api('/api/agents/simulate');
      if (!shell.isConnected || currentUser?.id !== ownerId) return;
      simScenarios = Array.isArray(data.scenarios) ? data.scenarios : [];
      renderSimulationControls();
      if (!simSuiteResult) {
        simulationStatus.textContent = `${simScenarios.length} sandbox scenarios ready. Click "Run full test suite" to verify end-to-end transitions.`;
      }
    } catch (error) {
      renderSimulationControls();
      simulationStatus.textContent = error.message;
    }
  }

  renderSimulationControls();
  syncTabVisibility();
  if(selectedAgentTab==='scheduled')void renderResearchQueue(scheduledPanel);

  function summarizeTaskOutput(task) {
    const out = task?.output;
    if (!out || typeof out !== 'object') return [];
    const lines = [];
    if (out.summary) lines.push(String(out.summary));
    if (out.auditReport?.overallScore !== undefined) {
      lines.push(`Website health score: ${out.auditReport.overallScore}/100 (${out.auditReport.findings?.length || 0} findings)`);
    }
    if (Array.isArray(out.sources) && out.sources.length) {
      lines.push(`${out.sources.length} public source${out.sources.length === 1 ? '' : 's'} analyzed`);
    }
    if (Array.isArray(out.gaps) && out.gaps.length) {
      lines.push(`Gaps spotted: ${out.gaps.slice(0, 4).join(' · ')}`);
    }
    if (Array.isArray(out.opportunities) && out.opportunities.length) {
      lines.push(`${out.opportunities.length} commercial opportunit${out.opportunities.length === 1 ? 'y' : 'ies'} identified`);
    }
    if (out.contact?.email) lines.push(`Contact email found: ${out.contact.email}`);
    if (out.subject) lines.push(`Draft subject: ${out.subject}`);
    if (out.status && task.task_key === 'quality_assurance') {
      lines.push(`QA verdict: ${out.status}${Array.isArray(out.issues) && out.issues.length ? ` (${out.issues.join('; ')})` : ''}`);
    }
    return lines;
  }

  function renderHistoryList(runs = []) {
    syncStatusFilterSummary(runs);
    historyCard.replaceChildren();
    const head = create('div', '', 'agent-history-head');
    head.append(create('h2', `Investigation history (${runs.length})`));
    const controls = create('div', '', 'agent-history-controls');
    const statusFilterSel = document.createElement('select');
    statusFilterSel.className = 'agent-status-filter';
    statusFilterSel.setAttribute('aria-label', 'Filter investigations by status');
    populateStatusSelect(statusFilterSel, runs);
    const searchWrap = create('div', '', 'agent-history-search');
    searchWrap.append(iconEl('search', 14));
    const searchIn = document.createElement('input');
    searchIn.type = 'search';
    searchIn.placeholder = 'Search businesses…';
    searchIn.setAttribute('aria-label', 'Search investigated businesses');
    searchIn.value = historySearchQuery;
    searchWrap.append(searchIn);
    controls.append(statusFilterSel, searchWrap);
    head.append(controls);

    const listEl = create('div', '', 'agent-history-list');
    const populate = () => {
      const q = historySearchQuery.trim().toLowerCase();
      const filtered = runs.filter(r => {
        if (historyStatusFilter === 'active') {
          if (!['queued', 'running'].includes(r.status)) return false;
        } else if (historyStatusFilter !== 'all' && r.status !== historyStatusFilter) {
          return false;
        }
        if (!q) return true;
        return [r.business?.name, r.business?.industry, r.business?.city, r.status].filter(Boolean).join(' ').toLowerCase().includes(q);
      });
      listEl.replaceChildren();
      if (!runs.length) {
        listEl.append(create('p', 'Your investigation history will appear here. Start an investigation above to run all 7 agents.', 'small'));
        return;
      }
      if (!filtered.length) {
        const reason = historyStatusFilter !== 'all' && q
          ? `No ${historyStatusFilter} investigations match "${historySearchQuery.trim()}".`
          : historyStatusFilter !== 'all'
            ? `No investigations with status "${historyStatusFilter}".`
            : `No investigations match "${historySearchQuery.trim()}".`;
        listEl.append(create('p', reason, 'small'));
        return;
      }
      for (const run of filtered) {
        const completed = Number(run.progress?.completed) || 0;
        const total = Number(run.progress?.total) || 7;
        const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
        const card = create('button', '', `agent-history-item${run.id === selectedAgentRunId ? ' is-active' : ''}`);
        card.type = 'button';
        card.onclick = () => {
          studioViewMode = 'detail';
          studioDetailTab = run.status === 'complete' && run.draftStatus && run.draftStatus !== 'sent' ? 'email' : 'process';
          selectedAgentRunId = run.id;
          syncStudioViewMode();
          showRun(run.id, true);
        };

        const main = create('div', '', 'agent-history-main');
        const titleLine = create('div', '', 'agent-history-title-line');
        titleLine.append(
          create('span', run.business?.name || 'Business investigation', 'agent-history-name'),
          create('span', run.status === 'complete' && run.progress?.partial ? 'Complete with limitations' : run.status, `pill agent-status-${run.status}`)
        );
        if (run.draftStatus === 'sent') {
          const sentBadge = create('span', '', 'agent-email-badge sent');
          sentBadge.append(iconEl('check', 11), document.createTextNode('Sent'));
          titleLine.append(sentBadge);
        } else if (run.status === 'complete' && (run.hasDraft || run.draftStatus)) {
          const readyBadge = create('span', '', 'agent-email-badge ready');
          readyBadge.append(iconEl('mail', 11), document.createTextNode('Email ready'));
          titleLine.append(readyBadge);
        }

        const metaParts = [run.business?.industry, run.business?.city, `Updated ${fmtDate(run.updated_at)}`].filter(Boolean);
        main.append(titleLine, create('span', metaParts.join(' · '), 'agent-history-meta'));

        const progWrap = create('div', '', 'agent-history-progress');
        const isRunActive = run.status === 'running' || run.status === 'queued';
        const track = create('div', '', `agent-progress-track${isRunActive ? ' is-active' : ''}${run.status === 'failed' ? ' is-failed' : ''}`);
        track.setAttribute('role', 'progressbar');
        track.setAttribute('aria-valuemin', '0');
        track.setAttribute('aria-valuemax', '100');
        track.setAttribute('aria-valuenow', String(pct));
        track.setAttribute('aria-label', `${run.business?.name || 'Investigation'} progress`);
        const fill = create('div', '', 'agent-progress-fill');
        fill.style.width = `${pct}%`;
        track.append(fill);
        const miniRail = create('div', '', 'agent-mini-rail');
        miniRail.setAttribute('aria-hidden', 'true');
        const segCount = Math.min(Math.max(total, 1), 10);
        for (let i = 0; i < segCount; i += 1) {
          let segState = 'pending';
          if (i < completed) segState = 'complete';
          else if (i === completed && run.status === 'running') segState = 'running';
          else if (i === completed && run.status === 'queued') segState = 'queued';
          else if (i === completed && run.status === 'paused') segState = 'paused';
          else if (i === completed && run.status === 'failed') segState = 'failed';
          miniRail.append(create('span', '', `agent-mini-seg is-${segState}`));
        }
        progWrap.append(track, miniRail, create('small', `${completed}/${total} steps (${pct}%)`));
        main.append(progWrap);

        const side = create('div', '', 'agent-history-side');
        const cta = create('span', '', 'agent-history-cta');
        cta.append(document.createTextNode('View process & results'), iconEl('chevronRight', 15));
        side.append(cta);

        card.append(main, side);
        listEl.append(card);
      }
    };
    statusFilterSel.onchange = () => {
      historyStatusFilter = statusFilterSel.value;
      bulkStatusFilterSelect.value = historyStatusFilter;
      populate();
    };
    searchIn.oninput = () => {
      historySearchQuery = searchIn.value;
      populate();
    };
    populate();
    historyCard.append(head, listEl);
  }

  async function refreshRunStep(runId, taskKey = '') {
    if (!runId || runRefreshInFlight) return;
    runRefreshInFlight = true;
    refreshingRunTaskKey = taskKey || '__all__';
    const currentDetail = detailCard.querySelector('.agent-live-refresh');
    if (currentDetail) currentDetail.classList.add('is-spinning');
    if (taskKey) {
      const safeKey = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(taskKey) : taskKey;
      const targetRow = detailCard.querySelector(`.agent-task[data-task-key="${safeKey}"]`);
      const liveHint = targetRow?.querySelector('.agent-task-live-hint');
      if (liveHint) {
        liveHint.hidden = false;
        liveHint.textContent = 'Checking live progress…';
        liveHint.classList.add('is-refreshing');
      }
      targetRow?.classList.add('is-refreshing');
    }
    try {
      await showRun(runId, false, { focusTaskKey: taskKey });
    } finally {
      runRefreshInFlight = false;
      refreshingRunTaskKey = '';
      const btnNow = detailCard.querySelector('.agent-live-refresh');
      if (btnNow) btnNow.classList.remove('is-spinning');
    }
  }

  async function showRun(runId, autoAdvance = true, opts = {}) {
    selectedAgentRunId = runId;
    syncStudioViewMode();
    try {
      const info = await api(`/api/agents/runs/${encodeURIComponent(runId)}`);
      if (!detailCard.isConnected || currentUser?.id !== ownerId) return;
      lastRunFetchAt.set(runId, Date.now());
      const { run, tasks = [], activity = [], messages = [], audit = null, evidence = [], dossier, opportunities = [], draft } = info;
      const partialAudit = tasks.find(task => task.task_key==='website_audit' && task.output?.partial)?.output;
      const completedSteps = tasks.filter(task => task.status === 'complete').length;
      const totalSteps = tasks.length || 7;
      const pct = totalSteps ? Math.round((completedSteps / totalSteps) * 100) : 0;
      const isRunActive = run.status === 'running' || run.status === 'queued';

      // Track previous percentage & task transitions for smooth progress animation
      const prevPct = lastRunProgressPct.has(runId) ? lastRunProgressPct.get(runId) : 0;
      lastRunProgressPct.set(runId, pct);
      const prevStatusMap = lastTaskStatusByRun.get(runId) || new Map();
      const changedTaskKeys = new Set();
      const nextStatusMap = new Map();
      for (const task of tasks) {
        const key = task.task_key || task.agent_key;
        nextStatusMap.set(key, task.status);
        if (prevStatusMap.size && prevStatusMap.get(key) !== task.status) {
          changedTaskKeys.add(key);
        }
      }
      lastTaskStatusByRun.set(runId, nextStatusMap);

      // Persist expanded step drawers across polling updates
      if (!expandedTasksByRun.has(runId)) expandedTasksByRun.set(runId, new Set());
      const expandedSet = expandedTasksByRun.get(runId);
      if (!autoSeededRuns.has(runId)) {
        autoSeededRuns.add(runId);
        const autoOpenTask = tasks.find(t => t.last_error || t.status === 'failed' || t.status === 'retrying')
          || tasks.find(t => t.status === 'running')
          || null;
        if (autoOpenTask) expandedSet.add(autoOpenTask.task_key || autoOpenTask.agent_key);
      } else {
        for (const task of tasks) {
          if (task.last_error && changedTaskKeys.has(task.task_key || task.agent_key)) {
            expandedSet.add(task.task_key || task.agent_key);
          }
        }
      }
      if (opts.focusTaskKey) expandedSet.add(opts.focusTaskKey);

      // Build human-readable short labels and live activity lookup per task
      const formatStepState = st => {
        if (st === 'complete') return 'Complete';
        if (st === 'running') return 'Running';
        if (st === 'retrying') return 'Retrying';
        if (st === 'queued') return 'Queued';
        if (st === 'paused') return 'Paused';
        if (st === 'failed') return 'Failed';
        if (st === 'cancelled') return 'Cancelled';
        if (st === 'skipped') return 'Skipped';
        return 'Waiting';
      };
      const buildStepFeed = task => {
        const key = task.task_key || task.agent_key;
        const events = [];
        for (const item of activity) {
          if (item.task_key && item.task_key === key) {
            events.push({
              kind: item.event_type || 'activity',
              text: item.message || String(item.event_type || 'Updated').replaceAll('_', ' '),
              at: item.created_at || ''
            });
          }
        }
        for (const msg of messages) {
          if (msg.task_key === key || (msg.task_id && msg.task_id === task.id)) {
            const raw = msg.content && typeof msg.content === 'object'
              ? (msg.content.message || msg.content.summary || '')
              : String(msg.content || '');
            if (!raw) continue;
            // Avoid exact duplicates with activity lines
            if (events.some(ev => ev.text === raw && ev.at === msg.created_at)) continue;
            events.push({
              kind: msg.message_type || 'message',
              text: raw,
              at: msg.created_at || ''
            });
          }
        }
        return events.sort((a, b) => Date.parse(b.at || 0) - Date.parse(a.at || 0));
      };

      // Top nav bar with Back button
      const topNav = create('div', '', 'agent-detail-nav');
      const backBtn = create('button', '', 'agent-back-btn');
      backBtn.type = 'button';
      backBtn.append(iconEl('chevronLeft', 14), document.createTextNode('Back to all investigations'));
      backBtn.onclick = () => {
        studioViewMode = 'list';
        syncStudioViewMode();
        renderHistoryList(cachedRuns);
      };
      const navRight = create('div', '', 'agent-detail-nav-right');
      const exportCsvBtn = btnWithIcon('download', 'Export CSV', () => {
        try {
          const senderIdNow = resolveSenderIdentity({ settings, account: currentUser });
          const exportDraft = draft ? (draft.outreach_drafts
            ? {
                ...draft,
                outreach_drafts: {
                  ...draft.outreach_drafts,
                  recipient: draft.outreach_drafts.recipient || autoRecipient,
                  subject: applySenderIdentityToText(draft.outreach_drafts.subject || '', senderIdNow, { appendSignOffCompany: false }).replace(/[\r\n]+/g, ' '),
                  body: applySenderIdentityToText(draft.outreach_drafts.body || '', senderIdNow, { appendSignOffCompany: true })
                }
              }
            : {
                ...draft,
                recipient: draft.recipient || autoRecipient,
                subject: applySenderIdentityToText(draft.subject || '', senderIdNow, { appendSignOffCompany: false }).replace(/[\r\n]+/g, ' '),
                body: applySenderIdentityToText(draft.body || '', senderIdNow, { appendSignOffCompany: true })
              }) : null;
          const csvText = writeAgentRunCsv({ ...info, draft: exportDraft, resolvedRecipient: autoRecipient });
          const slug = String(run.business?.name || 'investigation').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'investigation';
          const stamp = new Date().toISOString().slice(0, 10);
          const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = `${slug}-agent-log-${stamp}.csv`;
          document.body.append(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          report(`Exported investigation log & email CSV for ${run.business?.name || 'business'}.`);
        } catch (err) {
          report(err.message || 'Could not export CSV.', true);
        }
      }, 'agent-export-btn', 14);
      exportCsvBtn.type = 'button';
      const statusBadge = create('span', run.status === 'complete' && run.progress?.partial ? 'Complete with limitations' : run.status, `pill agent-status-${run.status}`);
      navRight.append(exportCsvBtn, statusBadge);
      topNav.append(backBtn, navRight);

      const titleRow = create('div', '', 'agent-detail-title');
      const detailTitle = create('div', '', 'stack-xs');
      detailTitle.append(
        create('h2', run.business?.name || 'Business investigation'),
        create('p', `${run.business?.industry || 'Business'}${run.business?.city ? ` · ${run.business.city}` : ''} · Started ${fmtDate(run.created_at)} · ${completedSteps}/${totalSteps} steps complete (${pct}%)`, 'small agent-detail-subtitle')
      );
      titleRow.append(detailTitle);

      const progress = create('div', '', `agent-progress-track agent-progress-lg${isRunActive ? ' is-active' : ''}${run.status === 'failed' ? ' is-failed' : ''}`);
      progress.setAttribute('role', 'progressbar');
      progress.setAttribute('aria-valuemin', '0');
      progress.setAttribute('aria-valuemax', '100');
      progress.setAttribute('aria-valuenow', String(pct));
      progress.setAttribute('aria-label', 'Investigation overall progress');
      const progressFill = create('div', '', 'agent-progress-fill');
      progressFill.style.width = `${prevPct}%`;
      progress.append(progressFill);
      if (prevPct !== pct) {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            if (progressFill.isConnected) progressFill.style.width = `${pct}%`;
          });
        });
      }

      // Resolve recipient & draft info early so we can show Ready-to-Send banner & action button clearly
      const draftRow = draft ? (draft.outreach_drafts || draft) : null;
      const matchedLead = leads.find(item => item.id === run.business?.id);
      const autoRecipient = String(info.resolvedRecipient || '').trim().toLowerCase();

      // Tab bar inside Business Process & Results view
      const validTabs = ['process', 'results', ...(draftRow ? ['email'] : []), 'activity'];
      if (!validTabs.includes(studioDetailTab)) studioDetailTab = 'process';

      const detailTabBar = create('div', '', 'agent-detail-tabs');
      detailTabBar.setAttribute('role', 'tablist');
      const tabPanels = {};
      const tabBtns = {};
      const syncDetailTabs = () => {
        for (const [k, btn] of Object.entries(tabBtns)) {
          const active = studioDetailTab === k;
          btn.classList.toggle('is-active', active);
          btn.setAttribute('aria-selected', active ? 'true' : 'false');
        }
        for (const [k, panel] of Object.entries(tabPanels)) {
          panel.hidden = studioDetailTab !== k;
        }
      };
      const addDetailTab = (key, label) => {
        const b = create('button', label, 'agent-detail-tab');
        b.type = 'button';
        b.setAttribute('role', 'tab');
        b.onclick = () => {
          studioDetailTab = key;
          syncDetailTabs();
        };
        tabBtns[key] = b;
        detailTabBar.append(b);
      };
      addDetailTab('process', `Process (${completedSteps}/${totalSteps})`);
      addDetailTab('results', `Results & Dossier${opportunities.length ? ` (${opportunities.length})` : ''}`);
      if (draftRow) addDetailTab('email', draftRow.status === 'sent' ? 'Email (Sent)' : 'Email & Send');
      addDetailTab('activity', `Activity (${activity.length})`);

      // Process Panel (live summary strip + interactive 7-stage rail + animated expandable step rows)
      const processPanel = create('div', '', 'agent-detail-panel');
      tabPanels.process = processPanel;
      const formatTaskError = msg => {
        const clean = String(msg || '').trim();
        if (!clean) return '';
        if (/httpMeta/i.test(clean)) {
          return 'Gemini API returned HTTP 400. Check GEMINI_API_KEY in Settings > Secrets, then click "Retry now".';
        }
        return clean;
      };

      const runningTask = tasks.find(t => t.status === 'running');
      const retryingTask = tasks.find(t => t.status === 'retrying');
      const failedTask = tasks.find(t => t.status === 'failed');
      const nextPendingTask = tasks.find(t => t.status === 'pending' || t.status === 'queued');
      const focusTask = runningTask || retryingTask || failedTask || nextPendingTask || tasks[tasks.length - 1] || null;
      const focusLabel = focusTask ? (info.agents?.[focusTask.agent_key]?.label || focusTask.agent_key.replaceAll('_', ' ')) : '';
      const focusDesc = focusTask ? (info.agents?.[focusTask.agent_key]?.description || '') : '';

      // Live summary strip showing what is being done right now
      const isRunPaused = run.status === 'paused';
      const isRunCancelled = run.status === 'cancelled';
      const liveStrip = create('div', '', `agent-live-strip is-${isRunPaused ? 'paused' : runningTask ? 'running' : retryingTask ? 'retrying' : failedTask ? 'failed' : run.status === 'complete' ? 'complete' : isRunActive ? 'queued' : 'idle'}`);
      const liveCopy = create('div', '', 'agent-live-copy');
      const liveTitleText = isRunPaused
        ? `Paused — ${focusLabel ? `next step: ${focusLabel}` : 'saved progress preserved'}`
        : isRunCancelled
          ? 'Stopped — investigation cancelled'
          : runningTask
            ? `Running step ${tasks.indexOf(runningTask) + 1} of ${totalSteps}: ${focusLabel}`
            : retryingTask
              ? `Retry scheduled: ${focusLabel}`
              : failedTask
                ? `Stopped at step ${tasks.indexOf(failedTask) + 1}: ${focusLabel}`
                : run.status === 'complete'
                  ? (partialAudit ? 'Investigation finished with limitations' : `All ${totalSteps} investigation steps completed`)
                  : run.status === 'queued' && focusTask
                    ? `Queued — next up: ${focusLabel}`
                    : focusTask
                      ? `Waiting before ${focusLabel}`
                      : 'Waiting to start';
      const liveSubText = isRunPaused
        ? 'Click Resume below to continue from saved checkpoints, or Stop to cancel this run.'
        : isRunCancelled
          ? 'Run stopped. Click Retry below if you want to restart from unfinished steps.'
          : runningTask
            ? (buildStepFeed(runningTask)[0]?.text || focusDesc || 'Working through this stage now.')
            : retryingTask
              ? (retryingTask.available_at && Date.parse(retryingTask.available_at) > Date.now()
                  ? `Next attempt in ${fmtDuration(Date.parse(retryingTask.available_at) - Date.now())}. Click any step below to inspect details.`
                  : 'Ready to retry. Click "Retry" below to run immediately.')
              : failedTask
                ? (formatTaskError(failedTask.last_error) || 'Click the failed step to inspect error details and retry.')
                : run.status === 'complete'
                  ? (partialAudit ? partialAudit.summary+' Collected evidence is ready for review; no audited findings or sendable draft.' : 'Click any stage below to review collected findings, sources, and step logs.')
                  : 'Click any stage below to inspect what it does and check live progress.';
      liveCopy.append(
        create('strong', liveTitleText, 'agent-live-title'),
        create('span', liveSubText, 'agent-live-sub')
      );
      const liveRight = create('div', '', 'agent-live-actions');
      liveRight.append(create('span', `${completedSteps}/${totalSteps} · ${pct}%`, 'agent-live-count'));
      const refreshBtn = btnWithIcon('rotateCcw', 'Refresh', async () => {
        refreshBtn.disabled = true;
        try { await refreshRunStep(run.id); }
        finally { refreshBtn.disabled = false; }
      }, `btn-soft agent-live-refresh${runRefreshInFlight ? ' is-spinning' : ''}`, 13);
      refreshBtn.type = 'button';
      refreshBtn.setAttribute('aria-label', 'Refresh investigation progress');
      liveRight.append(refreshBtn);
      liveStrip.append(liveCopy, liveRight);
      if ((runningTask || run.status === 'queued' || retryingTask) && !isRunPaused && !isRunCancelled) {
        const scanTrack = create('div', '', 'agent-live-scan');
        scanTrack.setAttribute('aria-hidden', 'true');
        scanTrack.append(create('span', '', 'agent-live-scan-bar'));
        liveStrip.append(scanTrack);
      }
      processPanel.append(liveStrip);

      // Interactive 7-stage progress rail (click a stage to jump to & expand it)
      const stageRail = create('div', '', 'agent-stage-rail');
      stageRail.setAttribute('role', 'group');
      stageRail.setAttribute('aria-label', 'Investigation stages');
      const taskRowRefs = new Map();

      const taskList = create('ol', '', 'agent-task-list');
      tasks.forEach((task, idx) => {
        const taskKey = task.task_key || task.agent_key;
        const label = info.agents?.[task.agent_key]?.label || task.agent_key.replaceAll('_', ' ');
        const desc = info.agents?.[task.agent_key]?.description || '';
        const stepFeed = buildStepFeed(task);
        const isExpanded = expandedSet.has(taskKey);
        const isJustUpdated = changedTaskKeys.has(taskKey);
        const isRefreshingThis = refreshingRunTaskKey === taskKey;
        const summaryLines = summarizeTaskOutput(task);
        const checkpointEntries = task.checkpoint && typeof task.checkpoint === 'object'
          ? Object.entries(task.checkpoint).filter(([, v]) => v !== null && v !== undefined && v !== '')
          : [];

        // Interactive rail segment
        const railBtn = create('button', '', `agent-stage-seg is-${task.status}${isExpanded ? ' is-selected' : ''}`);
        railBtn.type = 'button';
        railBtn.title = `${idx + 1}. ${label} — ${(task.output?.partial ? 'Unavailable' : formatStepState(task.status))}`;
        railBtn.setAttribute('aria-label', `Inspect step ${idx + 1}: ${label} (${(task.output?.partial ? 'Unavailable' : formatStepState(task.status))})`);
        if (task.status === 'running') railBtn.setAttribute('aria-current', 'step');
        const railBar = create('span', '', 'agent-stage-bar');
        railBar.append(create('span', '', 'agent-stage-bar-fill'));
        const railMeta = create('span', '', 'agent-stage-meta');
        railMeta.append(
          create('span', String(idx + 1), 'agent-stage-idx'),
          create('span', label.split(' ')[0], 'agent-stage-name')
        );
        railBtn.append(railMeta, railBar);
        stageRail.append(railBtn);

        // Expandable step row
        const row = create('li', '', `agent-task agent-task-${task.status}${isExpanded ? ' is-expanded' : ''}${isJustUpdated ? ' is-just-updated' : ''}${isRefreshingThis ? ' is-refreshing' : ''}`);
        row.dataset.taskKey = taskKey;
        if (task.status === 'running') row.setAttribute('aria-current', 'step');

        const headBtn = create('button', '', 'agent-task-head');
        headBtn.type = 'button';
        headBtn.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');

        const nodeEl = create('span', '', 'agent-task-num');
        nodeEl.setAttribute('aria-hidden', 'true');
        if (task.status === 'complete') {
          nodeEl.append(iconEl('check', 13));
        } else if (task.status === 'running') {
          nodeEl.append(create('span', '', 'agent-task-spinner'));
        } else if (task.status === 'retrying') {
          nodeEl.append(iconEl('clock', 12));
        } else if (task.status === 'failed' || task.status === 'cancelled') {
          nodeEl.append(iconEl('x', 13));
        } else {
          nodeEl.textContent = String(idx + 1);
        }

        const titleCol = create('span', '', 'agent-task-title-col');
        titleCol.append(create('span', label, 'agent-task-label'));
        const previewText = task.last_error && (task.status === 'failed' || task.status === 'retrying')
          ? formatTaskError(task.last_error)
          : task.status === 'running'
            ? (stepFeed[0]?.text || desc || 'Actively processing this step…')
            : task.status === 'complete'
              ? (summaryLines[0] || stepFeed[0]?.text || 'Completed successfully.')
              : task.status === 'retrying'
                ? (task.available_at && Date.parse(task.available_at) > Date.now()
                    ? `Retry scheduled in ${fmtDuration(Date.parse(task.available_at) - Date.now())}`
                    : 'Ready to retry now.')
                : (desc || 'Waiting for previous steps to finish.');
        const subEl = create('span', previewText, 'agent-task-sub');
        titleCol.append(subEl);

        const stateCol = create('span', '', 'agent-task-state-col');
        stateCol.append(create('span', (task.output?.partial ? 'Unavailable' : formatStepState(task.status)), 'agent-task-state'));
        const attempts = Number(task.attempts) || 0;
        const maxAttempts = Number(task.max_attempts) || 3;
        if (attempts > 1 || task.status === 'retrying' || task.status === 'failed') {
          stateCol.append(create('span', `Try ${attempts}/${maxAttempts}`, 'agent-task-attempts'));
        }

        const caret = create('span', '▾', 'agent-task-caret');
        caret.setAttribute('aria-hidden', 'true');
        headBtn.append(nodeEl, titleCol, stateCol, caret);

        // Per-row bottom animated progress hairline
        const rowBar = create('div', '', `agent-task-bar is-${task.status}`);
        rowBar.setAttribute('aria-hidden', 'true');
        rowBar.append(create('span', '', 'agent-task-bar-fill'));

        // Smooth grid-template-rows animated accordion drawer
        const collapseWrap = create('div', '', 'agent-task-collapse');
        collapseWrap.setAttribute('aria-hidden', isExpanded ? 'false' : 'true');
        if (!isExpanded) collapseWrap.inert = true;
        const collapseInner = create('div', '', 'agent-task-collapse-inner');
        const bodyBox = create('div', '', 'agent-task-body');

        if (task.status === 'running' || task.status === 'retrying' || isRefreshingThis) {
          const activeBox = create('div', '', `agent-task-live-box is-${task.status}`);
          const liveHint = create(
            'span',
            isRefreshingThis
              ? 'Checking live progress…'
              : task.status === 'running'
                ? 'In progress — updating automatically as this agent finishes work.'
                : task.available_at && Date.parse(task.available_at) > Date.now()
                  ? `Scheduled retry in ${fmtDuration(Date.parse(task.available_at) - Date.now())} — click "Retry" to run immediately.`
                  : 'Ready to retry now.',
            'agent-task-live-hint'
          );
          const miniTrack = create('div', '', 'agent-task-live-track');
          miniTrack.setAttribute('aria-hidden', 'true');
          miniTrack.append(create('span', '', 'agent-task-live-bar'));
          activeBox.append(liveHint, miniTrack);
          bodyBox.append(activeBox);
        } else {
          const hintHidden = create('span', '', 'agent-task-live-hint');
          hintHidden.hidden = true;
          bodyBox.append(hintHidden);
        }

        if (desc) {
          bodyBox.append(create('p', desc, 'agent-task-desc'));
        }
        if (task.last_error) {
          bodyBox.append(create('p', formatTaskError(task.last_error), 'agent-task-error'));
        }
        if (checkpointEntries.length) {
          const cpText = checkpointEntries.slice(0, 4).map(([k, v]) => `${k.replaceAll('_', ' ')}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join(' · ');
          bodyBox.append(create('p', `Saved checkpoint — ${cpText}`, 'agent-task-meta'));
        }

        if (summaryLines.length) {
          const findings = create('ul', '', 'agent-task-findings');
          for (const line of summaryLines) {
            findings.append(create('li', line));
          }
          bodyBox.append(findings);
        } else if (!task.last_error && task.status !== 'running' && task.status !== 'retrying') {
          bodyBox.append(create('p', task.status === 'complete' ? 'Step completed successfully.' : 'Waiting for this step to execute.', 'agent-task-empty'));
        }

        if (stepFeed.length) {
          const feedWrap = create('div', '', 'agent-task-feed-wrap');
          feedWrap.append(create('div', `Step log (${stepFeed.length})`, 'agent-task-feed-title'));
          const feedList = create('ol', '', 'agent-task-feed');
          for (const ev of stepFeed.slice(0, 8)) {
            const evRow = create('li', '', `agent-task-feed-item is-${ev.kind}`);
            evRow.append(
              create('span', ev.text, 'agent-task-feed-text'),
              create('time', ev.at ? fmtDate(ev.at) : '', 'agent-task-feed-time')
            );
            feedList.append(evRow);
          }
          feedWrap.append(feedList);
          bodyBox.append(feedWrap);
        }

        const foot = create('div', '', 'agent-task-foot');
        const metaParts = [];
        if (task.updated_at) metaParts.push(`Updated ${fmtDate(task.updated_at)}`);
        if (attempts > 0) metaParts.push(`Attempt ${attempts}/${maxAttempts}`);
        foot.append(create('span', metaParts.join(' · ') || 'Not started yet', 'agent-task-meta'));
        const updateStepBtn = button('Update status', async ev => {
          ev.stopPropagation();
          const b = ev.currentTarget;
          if (b) b.disabled = true;
          try { await refreshRunStep(run.id, taskKey); }
          finally { if (b) b.disabled = false; }
        }, 'agent-task-update-btn');
        updateStepBtn.type = 'button';
        foot.append(updateStepBtn);
        bodyBox.append(foot);

        collapseInner.append(bodyBox);
        collapseWrap.append(collapseInner);

        const toggleStep = (forceOpen = null, shouldScroll = false) => {
          const willOpen = forceOpen === null ? !row.classList.contains('is-expanded') : forceOpen;
          if (willOpen) expandedSet.add(taskKey);
          else expandedSet.delete(taskKey);
          row.classList.toggle('is-expanded', willOpen);
          railBtn.classList.toggle('is-selected', willOpen);
          headBtn.setAttribute('aria-expanded', String(willOpen));
          collapseWrap.setAttribute('aria-hidden', willOpen ? 'false' : 'true');
          collapseWrap.inert = !willOpen;
          if (shouldScroll) {
            row.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
          if (willOpen) {
            const lastAt = lastRunFetchAt.get(run.id) || 0;
            const stale = (Date.now() - lastAt) > 1500;
            if (isRunActive || task.status === 'retrying' || stale) {
              refreshRunStep(run.id, taskKey);
            }
          }
        };

        headBtn.onclick = () => toggleStep(null, false);
        railBtn.onclick = () => {
          studioDetailTab = 'process';
          syncDetailTabs();
          toggleStep(true, true);
        };

        row.append(headBtn, rowBar, collapseWrap);
        taskList.append(row);
        taskRowRefs.set(taskKey, { row, railBtn });
      });
      processPanel.append(stageRail);

      // Animated step-by-step investigation timeline derived strictly from real run artifacts
      const buildInvestigationCrawlTimeline = () => {
        const byKey = new Map(tasks.map(t => [t.task_key || t.agent_key, t]));
        const researchTask = byKey.get('business_research');
        const auditTask = byKey.get('website_audit');
        const marketingTask = byKey.get('marketing_intelligence');
        const compTask = byKey.get('competitor_intelligence');
        const strategyTask = byKey.get('business_strategy');
        const outreachTask = byKey.get('outreach');
        const qaTask = byKey.get('quality_assurance');

        const rOut = researchTask?.output || {};
        const aOut = auditTask?.output || {};
        const aLead = aOut.lead || audit || dossier?.audit || {};
        const crawlPages = Array.isArray(aOut.report?.auditReport?.deepCrawl?.pages)
          ? aOut.report.auditReport.deepCrawl.pages
          : Array.isArray(audit?.auditReport?.deepCrawl?.pages)
            ? audit.auditReport.deepCrawl.pages
            : [];
        const evidenceUrls = Array.isArray(evidence)
          ? evidence.map(e => e?.source_url || e?.url || e?.evidence?.url || '').filter(Boolean)
          : [];
        const crawledUrlSet = new Set([
          ...crawlPages.map(p => String(p?.url || '').trim()).filter(Boolean),
          ...evidenceUrls.map(u => String(u).trim()).filter(Boolean),
          ...(Array.isArray(rOut.sources) ? rOut.sources.map(s => String(s?.url || '').trim()).filter(Boolean) : [])
        ]);
        const crawledUrls = [...crawledUrlSet];
        const pathOf = u => {
          try { return new URL(u).pathname || '/'; } catch { return String(u || ''); }
        };
        const contactUrls = crawledUrls.filter(u => /(?:contact|get-in-touch|reach-us|customer-service|support)/i.test(pathOf(u)));
        if (aLead?.contactPage && !contactUrls.includes(aLead.contactPage)) contactUrls.unshift(aLead.contactPage);
        const aboutUrls = crawledUrls.filter(u => /(?:about|our-story|who-we-are|team|leadership|impressum)/i.test(pathOf(u)));

        const emailsSet = new Set();
        const addEmail = val => {
          const clean = String(val || '').trim().toLowerCase();
          if (clean && clean.includes('@')) emailsSet.add(clean);
        };
        addEmail(autoRecipient);
        addEmail(rOut.contact?.email);
        addEmail(aLead?.email);
        addEmail(dossier?.research?.contact?.email);
        addEmail(dossier?.audit?.email);
        if (Array.isArray(rOut.candidateContacts)) rOut.candidateContacts.forEach(c => addEmail(c?.email));
        if (Array.isArray(aLead?.emails)) aLead.emails.forEach(addEmail);
        if (Array.isArray(dossier?.audit?.emails)) dossier.audit.emails.forEach(addEmail);
        const emailCount = emailsSet.size;
        const emailPreview = [...emailsSet].slice(0, 2).join(', ');

        const pagesCount = Math.max(
          Number(aOut.report?.auditReport?.deepCrawl?.pagesVisited) || 0,
          Number(audit?.auditReport?.deepCrawl?.pagesVisited) || 0,
          crawlPages.length
        );
        const crawlProgressEvents = activity.filter(ev => ev.event_type === 'website_crawl_progress' || /footer|page|crawl/i.test(ev.message || ''));
        const latestCrawlMsg = crawlProgressEvents[crawlProgressEvents.length - 1]?.message || '';

        const stageStateFromTask = (task, doneCondition = false) => {
          if (task?.output?.partial) return 'unavailable';
          if (doneCondition) return 'complete';
          if (!task) return 'pending';
          if (task.status === 'complete') return 'complete';
          if (task.status === 'running') return 'running';
          if (task.status === 'retrying') return 'retrying';
          if (task.status === 'failed' || task.status === 'cancelled') return 'failed';
          if (task.status === 'queued') return 'queued';
          return 'pending';
        };

        const stages = [
          {
            stageId: 'footer',
            activeVerb: 'Crawling',
            key: 'website_audit',
            title: 'Homepage & footer crawling',
            state: stageStateFromTask(auditTask, pagesCount > 0 || auditTask?.status === 'complete'),
            metric: pagesCount > 0 ? `${pagesCount} page${pagesCount === 1 ? '' : 's'}` : '',
            detail: pagesCount > 0
              ? `Scanned homepage, navigation, and footer links across ${pagesCount} page${pagesCount === 1 ? '' : 's'}.`
              : latestCrawlMsg || (auditTask?.status === 'running' ? 'Fetching root page and extracting footer contact links.' : 'Inspects homepage structure and queues footer contact links.')
          },
          {
            stageId: 'contact',
            activeVerb: 'Inspecting',
            key: 'website_audit',
            title: 'Contact page inspection',
            state: stageStateFromTask(auditTask, contactUrls.length > 0 || Boolean(aLead?.contactFormSource)),
            metric: contactUrls.length > 0 ? `${contactUrls.length} checked` : (aLead?.contactFormSource ? 'Form found' : ''),
            detail: contactUrls.length > 0
              ? `Inspected ${contactUrls.slice(0, 2).map(pathOf).join(', ')}${aLead?.contactFormSource ? ' · contact form detected' : ''}.`
              : aLead?.contactFormSource
                ? 'Detected contact form submission path on the site.'
                : auditTask?.status === 'complete'
                  ? 'No dedicated /contact page found; checked homepage footer & links.'
                  : 'Checks /contact, /contact-us, /get-in-touch, and /support pages.'
          },
          {
            stageId: 'about',
            activeVerb: 'Reviewing',
            key: 'business_research',
            title: 'About & team inspection',
            state: stageStateFromTask(researchTask, aboutUrls.length > 0 || Boolean(aLead?.aboutSummary) || researchTask?.status === 'complete'),
            metric: aboutUrls.length > 0 ? `${aboutUrls.length} page${aboutUrls.length === 1 ? '' : 's'}` : (aLead?.aboutSummary ? 'Summary ready' : ''),
            detail: aboutUrls.length > 0
              ? `Reviewed ${aboutUrls.slice(0, 2).map(pathOf).join(', ')} for background & team details.`
              : aLead?.aboutSummary
                ? 'Extracted business overview from public site metadata.'
                : researchTask?.status === 'complete'
                  ? `Reviewed ${rOut.sources?.length || 0} public source${rOut.sources?.length === 1 ? '' : 's'} for business context.`
                  : 'Checks /about, /about-us, /team, and public business records.'
          },
          {
            stageId: 'email',
            activeVerb: 'Extracting',
            key: 'business_research',
            title: 'Email & contact extraction',
            state: stageStateFromTask(researchTask, emailCount > 0 || (researchTask?.status === 'complete' && auditTask?.status === 'complete')),
            metric: emailCount > 0 ? `${emailCount} email${emailCount === 1 ? '' : 's'}` : (aLead?.phone ? 'Phone found' : ''),
            detail: emailCount > 0
              ? `Extracted ${emailPreview}${emailCount > 2 ? ` (+${emailCount - 2} more)` : ''}${aLead?.mxValid ? ' · MX verified' : ''}.`
              : aLead?.phone
                ? `Public phone found (${aLead.phone}); no verified email listed.`
                : researchTask?.status === 'complete' && auditTask?.status === 'complete'
                  ? 'No public email address found across crawled pages.'
                  : 'Extracts emails from footer, mailto links, contact pages, and public sources.'
          },
          {
            stageId: 'audit',
            activeVerb: 'Scoring',
            key: 'marketing_intelligence',
            title: 'Website health & marketing signals',
            state: stageStateFromTask(marketingTask, dossier?.audit?.auditReport?.overallScore !== undefined && marketingTask?.status === 'complete'),
            metric: (aOut.report?.auditReport?.overallScore ?? dossier?.audit?.auditReport?.overallScore) !== undefined
              ? `${aOut.report?.auditReport?.overallScore ?? dossier?.audit?.auditReport?.overallScore}/100`
              : '',
            detail: marketingTask?.status === 'complete'
              ? `${(marketingTask.output?.gaps || dossier?.marketing?.gaps || []).length} marketing signal${(marketingTask.output?.gaps || dossier?.marketing?.gaps || []).length === 1 ? '' : 's'} evaluated.`
              : marketingTask?.status === 'running'
                ? 'Scoring website health, conversion paths, and observable signals.'
                : 'Scores website health and summarizes conversion & SEO signals.'
          },
          {
            stageId: 'strategy',
            activeVerb: 'Mapping',
            key: 'business_strategy',
            title: 'Competitors & opportunity mapping',
            state: stageStateFromTask(strategyTask, opportunities.length > 0),
            metric: opportunities.length > 0 ? `${opportunities.length} opportunit${opportunities.length === 1 ? 'y' : 'ies'}` : '',
            detail: opportunities.length > 0
              ? `Mapped ${opportunities.length} ranked commercial opportunit${opportunities.length === 1 ? 'y' : 'ies'}${compTask?.output?.competitors?.length ? ` across ${compTask.output.competitors.length} competitors` : ''}.`
              : (compTask?.status === 'running' || strategyTask?.status === 'running')
                ? 'Analyzing competitors and prioritizing actionable opportunities.'
                : 'Finds relevant competitors and ranks commercial opportunities.'
          },
          {
            stageId: 'qa',
            activeVerb: 'Verifying',
            key: 'quality_assurance',
            title: 'Outreach draft & QA verification',
            state: stageStateFromTask(qaTask, Boolean(draftRow && qaTask?.status === 'complete')),
            metric: draftRow?.status === 'sent'
              ? 'Sent'
              : (qaTask?.output?.status ? String(qaTask.output.status).replaceAll('_', ' ') : (draftRow ? 'Draft ready' : '')),
            detail: draftRow?.status === 'sent'
              ? 'Outreach email passed checks and was delivered via Gmail.'
              : qaTask?.status === 'complete'
                ? `QA verdict: ${qaTask.output?.status || 'checked'}${draftRow?.subject ? ` · "${draftRow.subject}"` : ''}.`
                : outreachTask?.status === 'running'
                  ? 'Drafting evidence-linked outreach email.'
                  : qaTask?.status === 'running'
                    ? 'Verifying citations, recipient address, and draft safety.'
                    : 'Prepares a personalized outreach draft and runs QA checks.'
          }
        ];

        const stageStatusLabel = st => {
          if (st.state === 'unavailable') return 'Unavailable';
          if (st.state === 'complete') return 'Complete';
          if (st.state === 'running') return `${st.activeVerb || 'Running'}…`;
          if (st.state === 'retrying') return 'Retrying';
          if (st.state === 'failed') return 'Failed';
          if (st.state === 'queued') return 'Queued';
          return 'Pending';
        };

        const wrap = create('section', '', 'agent-crawl-timeline');
        const head = create('div', '', 'agent-crawl-head');
        const doneCount = stages.filter(s => s.state === 'complete').length;
        head.append(
          create('h3', 'Live investigation timeline'),
          create('span', `${doneCount}/${stages.length} stages verified`, 'agent-crawl-count')
        );
        const list = create('ol', '', 'agent-crawl-list');
        stages.forEach((st, idx) => {
          const item = create('li', '', `agent-crawl-item is-${st.state}`);
          item.dataset.stage = st.stageId;
          item.style.setProperty('--stage-i', String(idx));
          const btn = create('button', '', 'agent-crawl-btn');
          btn.type = 'button';
          btn.setAttribute('aria-label', `${st.title} — ${stageStatusLabel(st)}`);
          btn.onclick = () => {
            const targetRef = taskRowRefs.get(st.key);
            if (targetRef?.row) {
              studioDetailTab = 'process';
              syncDetailTabs();
              if (!targetRef.row.classList.contains('is-expanded')) {
                targetRef.row.querySelector('.agent-task-head')?.click();
              }
              targetRef.row.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
          };

          const rail = create('span', '', 'agent-crawl-rail');
          rail.setAttribute('aria-hidden', 'true');
          const node = create('span', '', 'agent-crawl-node');
          if (st.state === 'complete') node.append(iconEl('check', 11));
          else if (st.state === 'running') node.append(create('span', '', 'agent-task-spinner'));
          else if (st.state === 'retrying') node.append(iconEl('clock', 11));
          else if (st.state === 'failed') node.append(iconEl('x', 11));
          else node.textContent = String(idx + 1);
          rail.append(node);
          if (idx < stages.length - 1) {
            const line = create('span', '', 'agent-crawl-line');
            line.append(create('span', '', 'agent-crawl-line-fill'));
            rail.append(line);
          }

          const content = create('span', '', 'agent-crawl-content');
          const topLine = create('span', '', 'agent-crawl-top');
          topLine.append(create('span', st.title, 'agent-crawl-title'));
          const metaRight = create('span', '', 'agent-crawl-meta-right');
          if (st.metric) metaRight.append(create('span', st.metric, 'agent-crawl-metric'));
          metaRight.append(create('span', stageStatusLabel(st), `agent-crawl-status is-${st.state}`));
          topLine.append(metaRight);
          content.append(topLine, create('span', st.detail, 'agent-crawl-detail'));

          btn.append(rail, content);
          item.append(btn);
          list.append(item);
        });
        wrap.append(head, list);
        return wrap;
      };
      processPanel.append(buildInvestigationCrawlTimeline());

      const acts = create('div', '', 'actions agent-run-actions');
      const hasRetryingTask = tasks.some(task => task.status === 'retrying');
      const hasFailedTask = tasks.some(task => task.status === 'failed' || task.status === 'cancelled' || task.status === 'skipped');
      let performSendEmail = null;
      const isDraftSent = draftRow?.status === 'sent';
      if (run.status==='failed' && tasks.some(t=>t.task_key==='website_audit' && t.status==='failed' && /Could not reach the business website/i.test(t.last_error||'')) &&
          tasks.some(t=>t.task_key==='business_research' && t.status==='complete') && tasks.some(t=>t.task_key==='competitor_intelligence' && t.status==='complete')) {
        acts.append(button('Finish with limitations',async ev=>{
          const btn=ev.currentTarget;btn.disabled=true;
          try {await api('/api/agents/runs/'+encodeURIComponent(run.id),{action:'finish_partial'});report('Queued existing evidence for partial completion without retrying the website.');await load();}
          catch(error){report(error.message,true);}finally{btn.disabled=false;}
        },'btn-soft'));
      }
      if (run.status !== 'complete' && run.status !== 'cancelled') {
        const continueLabel = run.status === 'paused' ? 'Resume' : (completedSteps > 0 ? 'Continue' : 'Start / Continue');
        const continueBtn = btnWithIcon('play', continueLabel, async ev => {
          const btn = ev.currentTarget;
          if (btn) btn.disabled = true;
          try {
            const res = await api(`/api/agents/runs/${encodeURIComponent(run.id)}`, { action: 'continue', runNow: true });
            status.textContent = res.outcome === 'completed'
              ? `${res.task?.task_key || 'Step'} completed.`
              : res.outcome === 'complete'
                ? 'Investigation marked complete.'
                : res.outcome === 'deferred_daily_cap'
                  ? `Daily run cap (${res.dailyRunLimit}) reached — queued to resume automatically.`
                  : res.outcome === 'deferred_concurrency'
                    ? `Investigation queued: ${res.concurrencyLimit} active slots are occupied.`
                    : res.outcome === 'retrying'
                    ? `${res.task?.task_key || 'Step'} failed and is scheduled to retry.`
                    : res.outcome === 'queued'
                      ? 'Investigation resumed and queued to continue from where it stopped.'
                      : res.outcome === 'continued'
                        ? 'Investigation queued from its saved progress.'
                        : `Resumed · outcome: ${res.outcome}.`;
            await load();
          } catch (error) {
            status.textContent = error.message;
            report(error.message || 'Could not continue investigation.', true);
          } finally {
            if (btn) btn.disabled = false;
          }
        }, 'agent-continue-btn', 14);
        continueBtn.type = 'button';
        acts.append(continueBtn);
      }
      if (run.status === 'queued' || run.status === 'running') {
        const pauseBtn = button('Pause', async ev => {
          const btn = ev.currentTarget;
          if (btn) btn.disabled = true;
          try {
            await api(`/api/agents/runs/${encodeURIComponent(run.id)}`, { action: 'pause' });
            status.textContent = 'Investigation paused — saved progress preserved.';
            report('Investigation paused.');
            await load();
          } catch (error) {
            status.textContent = error.message;
            report(error.message || 'Could not pause investigation.', true);
            if (btn) btn.disabled = false;
          }
        }, 'btn-soft agent-pause-btn');
        pauseBtn.type = 'button';
        acts.append(pauseBtn);
      }
      if (hasRetryingTask || hasFailedTask || run.status === 'failed' || run.status === 'cancelled' || run.status === 'paused') {
        const canRetry = hasRetryingTask || hasFailedTask || run.status === 'failed' || run.status === 'cancelled';
        if (canRetry) {
          const retryBtn = btnWithIcon('rotateCcw', 'Retry', async ev => {
            const btn = ev.currentTarget;
            if (btn) btn.disabled = true;
            try {
              const retryPayload = (hasFailedTask || run.status === 'failed' || run.status === 'cancelled')
                ? { action: 'retry_failed', runNow: true }
                : { action: 'retry_now', forceRetry: true };
              const res = await api(`/api/agents/runs/${encodeURIComponent(run.id)}`, retryPayload);
              status.textContent = res.outcome === 'completed'
                ? `${res.task?.task_key || 'Step'} completed on retry.`
                : res.outcome === 'complete'
                  ? 'Investigation marked complete.'
                  : res.outcome === 'deferred_concurrency'
                    ? `Investigation queued: ${res.concurrencyLimit} active slots are occupied.`
                    : res.outcome === 'retrying'
                    ? `${res.task?.task_key || 'Step'} failed again and is scheduled to retry.`
                    : res.outcome === 'queued'
                      ? 'Failed step reset and queued for retry.'
                      : `Retry outcome: ${res.outcome}.`;
              if (res.workerWake && !res.workerWake.enqueued) status.textContent += ` ${agentWorkerWakeNotice(res.workerWake)}`;
              await load();
            } catch (error) {
              status.textContent = error.message;
              report(error.message || 'Could not retry investigation step.', true);
            } finally {
              if (btn) btn.disabled = false;
            }
          }, 'btn-soft agent-retry-btn', 14);
          retryBtn.type = 'button';
          acts.append(retryBtn);
        }
      }
      if (!isDraftSent && (draftRow || matchedLead)) {
        const manualSendBtn = btnWithIcon('send', 'Send email manually', async ev => {
          if (draftRow && typeof performSendEmail === 'function') {
            studioDetailTab = 'email';
            syncDetailTabs();
            await performSendEmail(ev.currentTarget);
          } else if (matchedLead) {
            compose(matchedLead);
          } else {
            report('No draft or recipient available to send manually.', true);
          }
        }, 'agent-send-primary', 14);
        manualSendBtn.type = 'button';
        acts.append(manualSendBtn);
      }
      if (run.status === 'queued' || run.status === 'running' || run.status === 'paused') {
        const stopBtn = button('Stop', async ev => {
          const btn = ev.currentTarget;
          if (btn) btn.disabled = true;
          try {
            await api(`/api/agents/runs/${encodeURIComponent(run.id)}`, { action: 'stop' });
            status.textContent = 'Investigation stopped.';
            report('Investigation stopped.');
            await load();
          } catch (error) {
            status.textContent = error.message;
            report(error.message || 'Could not stop investigation.', true);
            if (btn) btn.disabled = false;
          }
        }, 'danger agent-stop-btn');
        stopBtn.type = 'button';
        acts.append(stopBtn);
      }
      processPanel.append(taskList);
      if (acts.childNodes.length) processPanel.append(acts);

      // Results & Dossier Panel
      const resultsPanel = create('div', '', 'agent-detail-panel');
      tabPanels.results = resultsPanel;
      if (dossier) {
        const summary = create('section', '', 'agent-result-section stack');
        summary.append(create('h3', 'Business intelligence dossier'), create('p', dossier.research?.summary || 'Research completed.'));
        if (dossier.audit?.websiteAuditStatus==='unavailable') summary.append(create('p', 'Website audit unavailable. No website health score was calculated; review collected evidence.', 'small'));
        if (dossier.audit?.auditReport?.overallScore !== undefined) summary.append(create('p', `Website health ${dossier.audit.auditReport.overallScore}/100 · ${dossier.audit.auditReport.findings?.length || 0} findings`, 'small'));
        if (dossier.marketing?.gaps?.length) summary.append(create('p', `Marketing signals: ${dossier.marketing.gaps.slice(0, 4).join(' · ')}`, 'small'));
        resultsPanel.append(summary);
      }
      if (opportunities.length) {
        const opportunityBox = create('section', '', 'agent-result-section stack');
        opportunityBox.append(create('h3', 'Commercial opportunities'));
        for (const item of opportunities.slice(0, 12)) {
          const opportunity = item.opportunity || item;
          const row = create('article', '', 'agent-opportunity');
          row.append(create('strong', opportunity.title || 'Opportunity'), create('p', opportunity.problem || opportunity.evidence || '', 'small'), create('p', opportunity.solution || '', 'small'));
          opportunityBox.append(row);
        }
        resultsPanel.append(opportunityBox);
      }
      if (!dossier && !opportunities.length) {
        resultsPanel.append(create('p', 'Results and commercial opportunities will appear here as the investigation finishes.', 'small'));
      }

      // Email & Send Panel (always displays Send action clearly!)
      let readyBanner = null;
      if (draftRow) {
        const emailPanel = create('div', '', 'agent-detail-panel');
        tabPanels.email = emailPanel;
        const isSent = draftRow.status === 'sent';
        const outreachBox = create('section', '', 'agent-result-section stack');
        outreachBox.append(create('h3', isSent ? 'Personalized email · Sent' : 'Personalized email · Ready to send'));
        const activeSenderIdentity = resolveSenderIdentity({ settings, account: currentUser });
        const personalizedSubject = applySenderIdentityToText(draftRow.subject || '', activeSenderIdentity, { appendSignOffCompany: false }).replace(/[\r\n]+/g, ' ').slice(0, 150);
        const personalizedBody = applySenderIdentityToText(draftRow.body || '', activeSenderIdentity, { appendSignOffCompany: true }).slice(0, 6000);
        const toField = field('Recipient email', 'to', autoRecipient, { type: 'email', required: true });
        if (!draftRow.recipient && autoRecipient) draftRow.recipient = autoRecipient;
        const subjectInput = field('Subject', 'subject', personalizedSubject, { required: true, maxLength: 150 });
        const bodyInput = field('Message', 'body', personalizedBody, { type: 'textarea', required: true });
        bodyInput.lastChild.rows = 8;
        const sendStatus = create('p', '', 'small');
        sendStatus.setAttribute('role', 'status');

        performSendEmail = async btn => {
          const targetTo = toField.lastChild.value.trim();
          const targetSubj = subjectInput.lastChild.value.trim();
          const targetBody = bodyInput.lastChild.value.trim();
          if (!isValidOutreachEmail(targetTo)) {
            sendStatus.textContent = 'Enter a valid recipient email address before sending.';
            toField.lastChild.focus();
            return;
          }
          if (!targetSubj || !targetBody) {
            sendStatus.textContent = 'Both subject and message body are required.';
            return;
          }
          if (btn) btn.disabled = true;
          try {
            if (!account.mailbox) {
              sendStatus.textContent = 'Opening Google sign-in to connect your Gmail account…';
              await connectGmailPopup();
              const verified = await api('/api/gmail/verify', {});
              account.mailbox = verified.mailbox;
              renderAccount();
              renderDashboard();
            }
            sendStatus.textContent = `Sending email to ${targetTo}…`;
            await api(`/api/agents/runs/${encodeURIComponent(run.id)}`, {
              action: 'save_draft', to: targetTo, subject: targetSubj, body: targetBody, manualReview: true
            });
            await workspaceWrite;
            const researchFingerprint = info.tasks.find(task => task.task_key === 'business_research')?.output?.fingerprint;
            if (!researchFingerprint) throw new Error('This investigation has no sendable draft yet.');
            const sent = await api('/api/send', {
              to: targetTo, subject: targetSubj, body: targetBody,
              leadId: run.business.id, researchFingerprint,
              attachments: [], requestId: `agent-${run.id}`
            });
            const lead = leads.find(item => item.id === run.business.id);
            if (lead) {
              lead.threads ||= [];
              if (!lead.threads.some(thread => thread.id === sent.threadId)) {
                lead.threads.push({ id: sent.threadId, mailbox: account.mailbox, subject: targetSubj, time: Date.now(), to: targetTo });
              }
              persist();
            }
            autoSendErrorByRunId.delete(run.id);
            sendStatus.textContent = `Sent to ${targetTo}.`;
            report(`Email sent to ${targetTo}!`);
            await load(false);
          } catch (error) {
            const msg = /popup-blocked|popup-closed-by-user/i.test(error?.code || error?.message || '')
              ? 'Google sign-in was cancelled or blocked. Allow pop-ups and try again.'
              : (error.message || 'Could not send email.');
            sendStatus.textContent = msg;
            report(msg, true);
          } finally {
            if (btn) btn.disabled = false;
          }
        };

        if (!isSent && !account.mailbox) {
          const hint = create('div', '', 'agent-gmail-hint');
          hint.append(create('span', 'Connect Gmail to send this draft directly from Agent Studio.'));
          const openSet = button('Open Settings', () => { location.hash = '#settings'; }, 'btn-soft');
          openSet.type = 'button';
          hint.append(openSet);
          outreachBox.append(hint);
        }

        const sendActs = create('div', '', 'actions');
        const saveDraftBtn = button('Save draft edits', async ev => {
          const btn = ev.currentTarget;
          if (btn) btn.disabled = true;
          try {
            await api(`/api/agents/runs/${encodeURIComponent(run.id)}`, {
              action: 'save_draft', to: toField.lastChild.value, subject: subjectInput.lastChild.value, body: bodyInput.lastChild.value
            });
            sendStatus.textContent = 'Draft saved and available in Scheduled research → Drafts to review.';
            await load(false);
          } catch (error) { sendStatus.textContent = error.message; }
          finally { if (btn) btn.disabled = false; }
        }, 'btn-soft');
        saveDraftBtn.type = 'button';
        sendActs.append(saveDraftBtn);

        if (!isSent) {
          const sendBtn = btnWithIcon('send', account.mailbox ? 'Send via Gmail' : 'Connect Gmail & Send', ev => performSendEmail(ev.currentTarget), 'agent-send-primary', 14);
          sendBtn.type = 'button';
          sendActs.append(sendBtn);
        }

        outreachBox.append(toField, subjectInput, bodyInput, sendActs, sendStatus);
        if (isSent) outreachBox.append(create('p', 'Gmail confirmed this message was sent.', 'small'));
        emailPanel.append(outreachBox);

        // Top Ready-to-Send shortcut banner visible on every tab of the detail view
        const pendingDueAt = !isSent && settings.agentConfig?.autoSendAfterQa && account?.mailbox && !autoSendCancelledIds.has(run.id)
          ? (autoSendDueByRunId.get(run.id) || 0)
          : 0;
        const pendingRemaining = pendingDueAt > Date.now() ? pendingDueAt - Date.now() : 0;
        const autoSendErr = !isSent ? (autoSendErrorByRunId.get(run.id) || '') : '';
        readyBanner = create('div', '', `agent-ready-banner${isSent ? ' is-sent' : autoSendErr ? ' is-warn' : ''}`);
        const bannerCopy = create('div', '', 'agent-ready-copy');
        bannerCopy.append(
          create('strong', isSent
            ? 'Email sent via Gmail'
            : autoSendErr
              ? 'Email not sent automatically'
              : pendingRemaining > 0
                ? `Auto-send scheduled in ${fmtDuration(pendingRemaining)} → ${autoRecipient || 'recipient'}`
                : (autoRecipient ? `Ready to send to ${autoRecipient}` : 'Draft ready — add recipient email to send')),
          create('small', isSent
            ? (draftRow.subject || 'Delivered outreach email.')
            : autoSendErr
              ? `${autoSendErr} Click "Send email manually" to send it now.`
              : pendingRemaining > 0
                ? 'Grace period active — cancel to hold this email for manual review, or send now.'
                : (draftRow.subject ? `Subject: ${draftRow.subject}` : 'Review and send directly from Agent Studio.'))
        );
        const bannerActs = create('div', '', 'actions');
        if (pendingRemaining > 0) {
          const cancelAutoBtn = button('Cancel auto-send', () => {
            autoSendCancelledIds.add(run.id);
            autoSendDueByRunId.delete(run.id);
            if (autoSendTimerByRunId.has(run.id)) {
              clearTimeout(autoSendTimerByRunId.get(run.id));
              autoSendTimerByRunId.delete(run.id);
            }
            status.textContent = 'Auto-send cancelled — this draft is held for manual review.';
            report('Auto-send cancelled for this business.');
            showRun(run.id, false);
          }, 'danger');
          cancelAutoBtn.type = 'button';
          bannerActs.append(cancelAutoBtn);
        }
        const viewEmailBtn = button(isSent ? 'View sent email' : 'Review draft', () => {
          studioDetailTab = 'email';
          syncDetailTabs();
        }, 'btn-soft');
        viewEmailBtn.type = 'button';
        bannerActs.append(viewEmailBtn);
        if (!isSent) {
          const quickSendBtn = btnWithIcon('send', account.mailbox ? 'Send email manually' : 'Connect Gmail & Send', ev => {
            studioDetailTab = 'email';
            syncDetailTabs();
            performSendEmail(ev.currentTarget);
          }, 'agent-send-primary', 14);
          quickSendBtn.type = 'button';
          bannerActs.append(quickSendBtn);
        }
        readyBanner.append(bannerCopy, bannerActs);
      }

      // Activity Panel
      const activityPanel = create('div', '', 'agent-detail-panel');
      tabPanels.activity = activityPanel;
      const activityBox = create('div', '', 'agent-activity-list');
      if (!activity.length) {
        activityBox.append(create('p', 'No activity events logged yet.', 'small'));
      } else {
        for (const item of activity.slice(-30).reverse()) {
          const line = create('div', '', 'agent-activity-item');
          line.append(create('span', item.message || item.event_type), create('small', fmtDate(item.created_at), 'small'));
          activityBox.append(line);
        }
      }
      activityPanel.append(activityBox);

      const children = [topNav, titleRow, progress];
      if (readyBanner) children.push(readyBanner);
      children.push(detailTabBar, processPanel, resultsPanel);
      if (tabPanels.email) children.push(tabPanels.email);
      children.push(activityPanel);
      detailCard.replaceChildren(...children);
      syncDetailTabs();

      await maybeAutoSendRun({ run, tasks, dossier, draftRow, matchedLead });
    } catch (error) {
      status.textContent = error.message;
      report(error.message || 'Could not load investigation details.', true);
    }
  }

  async function maybeAutoSendRun({ run, tasks, dossier, draftRow, matchedLead }) {
    if (!run || !draftRow || run.status !== 'complete') return;
    if (!settings.agentConfig?.autoSendAfterQa || !account?.mailbox || autoSentAttemptedRunIds.has(run.id) || autoSendCancelledIds.has(run.id)) return;
    const completedRecently = !run.completed_at || (Date.now() - Date.parse(run.completed_at) < 24 * 60 * 60_000);
    if (!completedRecently || draftRow.status === 'sent') return;
    const qa = tasks.find(t => t.task_key === 'quality_assurance')?.output || dossier?.quality || {};
    const researchFingerprint = tasks.find(t => t.task_key === 'business_research')?.output?.fingerprint || '';
    const senderIdentity = resolveSenderIdentity({ settings, account: currentUser });
    const recipient = String(draftRow.recipient || '').trim().toLowerCase();
    const subject = applySenderIdentityToText(draftRow.subject || '', senderIdentity, { appendSignOffCompany: false }).replace(/[\r\n]+/g, ' ').trim();
    const bodyText = applySenderIdentityToText(draftRow.body || '', senderIdentity, { appendSignOffCompany: true }).trim();
    const alreadyContacted = Boolean(
      matchedLead && (
        matchedLead.threads?.length ||
        ['unsubscribe', 'declined', 'bounced'].includes(matchedLead.classification) ||
        (Array.isArray(matchedLead.suppressed) && matchedLead.suppressed.some(addr => norm(addr) === recipient))
      )
    );
    const blockedByGate = qa.status !== 'passed' || qa.recipientValid !== true
      ? 'QA did not pass — draft held for manual review.'
      : !isValidOutreachEmail(recipient)
        ? 'Valid recipient email is missing — draft held for manual review.'
        : !researchFingerprint
          ? 'Missing research draft link — draft held for manual review.'
          : !subject || !bodyText
            ? 'Draft is incomplete — held for manual review.'
            : alreadyContacted
              ? 'Lead already contacted or suppressed — auto-send skipped.'
              : '';
    if (blockedByGate) {
      autoSentAttemptedRunIds.add(run.id);
      autoSendErrorByRunId.set(run.id, blockedByGate);
      status.textContent = blockedByGate;
      return;
    }

    // Honor configured grace period delay before auto-sending
    const delayMins = getAutoSendDelayMinutes();
    if (delayMins > 0) {
      const completedAtMs = run.completed_at ? Date.parse(run.completed_at) : Date.now();
      const baseMs = Number.isFinite(completedAtMs) ? completedAtMs : Date.now();
      const dueAt = autoSendDueByRunId.get(run.id) || (baseMs + delayMins * 60_000);
      autoSendDueByRunId.set(run.id, dueAt);
      const remainingMs = dueAt - Date.now();
      if (remainingMs > 1000) {
        status.textContent = `Auto-send scheduled for ${recipient} in ${fmtDuration(remainingMs)} (${delayMins}m grace period). Click "Cancel auto-send" to hold it.`;
        if (!autoSendTimerByRunId.has(run.id)) {
          const timerId = setTimeout(() => {
            autoSendTimerByRunId.delete(run.id);
            if (currentUser?.id === ownerId && settings.agentConfig?.autoSendAfterQa && !autoSendCancelledIds.has(run.id)) {
              maybeAutoSendRun({ run, tasks, dossier, draftRow, matchedLead });
            }
          }, Math.min(remainingMs + 250, 11 * 60_000));
          autoSendTimerByRunId.set(run.id, timerId);
        }
        return;
      }
    }

    autoSendDueByRunId.delete(run.id);
    if (autoSendTimerByRunId.has(run.id)) {
      clearTimeout(autoSendTimerByRunId.get(run.id));
      autoSendTimerByRunId.delete(run.id);
    }
    autoSentAttemptedRunIds.add(run.id);
    status.textContent = `Auto-sending approved outreach to ${recipient}…`;
    try {
      await api(`/api/agents/runs/${encodeURIComponent(run.id)}`, {
        action: 'save_draft', to: recipient, subject, body: bodyText
      });
      await workspaceWrite;
      const sent = await api('/api/send', {
        to: recipient, subject, body: bodyText,
        leadId: run.business.id, researchFingerprint,
        attachments: [], requestId: `agent-${run.id}`
      });
      if (matchedLead) {
        matchedLead.threads ||= [];
        if (!matchedLead.threads.some(thread => thread.id === sent.threadId)) {
          matchedLead.threads.push({ id: sent.threadId, mailbox: account.mailbox, subject, time: Date.now(), to: recipient });
        }
        persist();
      }
      autoSendErrorByRunId.delete(run.id);
      status.textContent = `Auto-sent outreach email to ${recipient}.`;
      report(`Agent Studio auto-sent outreach to ${recipient}.`);
      await load(false);
    } catch (error) {
      autoSendErrorByRunId.set(run.id, error.message || 'Auto-send failed.');
      status.textContent = `Auto-send blocked: ${error.message}`;
      report(`Auto-send failed: ${error.message}`, true);
    }
  }

  async function load(autoAdvance = true) {
    try {
      const payload = await api('/api/agents/runs');
      if (!shell.isConnected || currentUser?.id !== ownerId) return;
      cachedRuns = payload.runs || [];
      status.replaceChildren();
      if (launchMode === 'bulk') refreshBulkStats();
      renderHistoryList(cachedRuns);
      syncStudioViewMode();
      if (studioViewMode === 'detail' && selectedAgentRunId && cachedRuns.some(run => run.id === selectedAgentRunId)) {
        await showRun(selectedAgentRunId, autoAdvance);
      } else {
        if (studioViewMode === 'detail') {
          studioViewMode = 'list';
          syncStudioViewMode();
        }
        if (settings.agentConfig?.autoSendAfterQa && account?.mailbox) {
          const candidate = cachedRuns.find(r =>
            r.status === 'complete' &&
            r.hasDraft &&
            r.draftStatus !== 'sent' &&
            !autoSentAttemptedRunIds.has(r.id) &&
            (!r.completed_at || (Date.now() - Date.parse(r.completed_at) < 24 * 60 * 60_000))
          );
          if (candidate) {
            const info = await api(`/api/agents/runs/${encodeURIComponent(candidate.id)}`);
            const draftRow = info?.draft ? (info.draft.outreach_drafts || info.draft) : null;
            const matchedLead = leads.find(item => item.id === candidate.business?.id);
            await maybeAutoSendRun({
              run: info.run || candidate,
              tasks: info.tasks || [],
              dossier: info.dossier,
              draftRow,
              matchedLead
            });
          }
        }
      }
      return { ok: true };
    } catch (error) {
      const message = sanitizeUserErrorMessage(error?.message, error?.status || 0);
      status.replaceChildren(create('span', `Could not load investigations: ${message}`));
      const failed = empty('alertCircle', 'Investigation history unavailable', message);
      failed.append(button('Retry', () => load(false), 'btn-soft'));
      historyCard.replaceChildren(create('h2', 'Investigation history'), failed);
      const isRetryable = error?.status === 429 || (error?.status >= 500) || error?.name === 'TypeError' || /\b(503|502|504)\b/.test(error?.message || '');
      return { ok: false, retryable: isRetryable, retryAfterMs: error?.retryAfterMs || 0, status: error?.status || 0 };
    }
  }

  let agentPollFailures = 0;
  let agentPollInterval = 5000;
  let agentPollInFlight = false;
  const computeNextPollDelay = (isVisible, hasActiveRuns, retryAfterMs = 0) => {
    const baseDelay = isVisible ? (hasActiveRuns ? 3000 : 30000) : 15000;
    if (agentPollFailures > 0) {
      const backoff = Math.min(Math.max(5000, baseDelay) * Math.pow(2, agentPollFailures - 1), 60000);
      return Math.max(backoff, retryAfterMs || 0);
    }
    return baseDelay;
  };
  const recordPollOutcome = outcome => {
    if (!outcome || outcome.skipped) return 0;
    if (outcome.ok) {
      agentPollFailures = 0;
      return 0;
    }
    if (outcome.retryable) {
      agentPollFailures = Math.min(agentPollFailures + 1, 6);
      return outcome.retryAfterMs || 0;
    }
    // Non-retryable 4xx (e.g. 401/403) should also ease off polling frequency
    agentPollFailures = Math.max(agentPollFailures, 3);
    return 0;
  };

  const scheduleAgentPoll = (retryAfterMs = 0) => {
    clearTimeout(agentPollTimer);
    if (!shell.isConnected || currentUser?.id !== ownerId) return;
    const hasActiveRuns = cachedRuns.some(run => ['queued', 'running'].includes(run.status));
    agentBgWorkerState.hasActiveRuns = hasActiveRuns;

    // Prefer dedicated Web Worker so polling stays alive across tab switches & route changes
    const worker = ensureAgentBackgroundWorker({ hasActiveRuns });
    if (worker) {
      agentBgWorkerSubscriber = async evt => {
        if (!shell.isConnected || currentUser?.id !== ownerId) {
          agentBgWorkerSubscriber = null;
          return;
        }
        renderWorkerHeartbeatStrip();
        if (evt.type === 'tick' && evt.runsPayload) {
          cachedRuns = evt.runsPayload.runs || [];
          if (launchMode === 'bulk') refreshBulkStats();
          if (selectedAgentTab === 'studio') {
            renderHistoryList(cachedRuns);
            syncStudioViewMode();
            if (studioViewMode === 'detail' && selectedAgentRunId && cachedRuns.some(r => r.id === selectedAgentRunId)) {
              await showRun(selectedAgentRunId, false);
            }
          }
          if (evt.metricsPayload) {
            latestMetrics = evt.metricsPayload;
            studioTopKpis.replaceChildren(buildAgentTopKpis(evt.metricsPayload));
            studioFunnelStrip.replaceChildren(buildFunnelStrip(evt.metricsPayload));
            renderMetricsPanel(evt.metricsPayload);
            renderDiagnosticsPanel(evt.metricsPayload);
            renderWorkerHeartbeatStrip();
          }
        }
      };
      renderWorkerHeartbeatStrip();
      return;
    }

    // Fallback main-thread timer if Web Workers are unavailable
    const isVisible = location.hash === '#agents' && !document.hidden && !dialog.open;
    agentPollInterval = computeNextPollDelay(isVisible, hasActiveRuns, retryAfterMs);
    agentBgWorkerState.intervalMs = agentPollInterval;
    agentPollTimer = setTimeout(async () => {
      if (!shell.isConnected || currentUser?.id !== ownerId) return;
      const visibleNow = location.hash === '#agents' && !document.hidden && !dialog.open;
      let nextRetryAfterMs = 0;
      if (visibleNow && !agentPollInFlight) {
        agentPollInFlight = true;
        try {
          if (selectedAgentTab === 'studio') {
            const loadRes = await load(false);
            const metricsRes = await loadMetrics(false);
            nextRetryAfterMs = Math.max(recordPollOutcome(loadRes), recordPollOutcome(metricsRes));
          } else if (['metrics', 'diagnostics'].includes(selectedAgentTab)) {
            const metricsRes = await loadMetrics(false);
            nextRetryAfterMs = recordPollOutcome(metricsRes);
          }
        } finally {
          agentPollInFlight = false;
        }
      }
      scheduleAgentPoll(nextRetryAfterMs);
    }, agentPollInterval);
  };
  const initialLoadRes = await load(false);
  let initialRetryAfterMs = recordPollOutcome(initialLoadRes);
  if (selectedAgentTab === 'simulation') {
    await loadSimulationScenarios(false);
  } else {
    const initialMetricsRes = await loadMetrics(false);
    initialRetryAfterMs = Math.max(initialRetryAfterMs, recordPollOutcome(initialMetricsRes));
  }
  scheduleAgentPoll(initialRetryAfterMs);
}

async function openRecurringDiscovery() {
  const endpoint = '/api/discovery/recurring';
  const content = create('div', '', 'stack recurring-discovery');
  show('New Matches', content);
  async function update(action, trigger) {
    trigger.disabled = true;
    try {
      await api(endpoint, action);
      await render();
    } catch (error) {
      report(error.message, true);
    } finally {
      trigger.disabled = false;
    }
  }
  async function render() {
    const { schedules, matches } = await api(endpoint);
    if (!content.isConnected) return;
    const form = create('form', '', 'stack');
    const add = create('button', 'Schedule search');
    form.append(create('h3', 'Recurring searches'),
      field('Industry', 'industry', $('#industry-input')?.value || '', { required: true, maxLength: 50 }),
      field('City', 'city', $('#city-input')?.value || '', { required: true, maxLength: 75 }),
      field('Target platform', 'platform', '', { placeholder: 'Optional', maxLength: 80 }),
      field('Exclude terms', 'exclude', '', { placeholder: 'Optional, comma-separated', maxLength: 240 }),
      selectField('Run cadence', 'cadence', { weekly: 'Weekly', daily: 'Daily' }, 'weekly'),
      selectField('Research new matches', 'prepareMatches', { no: 'Off', yes: 'Prepare dossiers and drafts' }, 'no'), add);
    form.onsubmit = event => {
      event.preventDefault();
      const { industry, city, platform, exclude, cadence, prepareMatches } = Object.fromEntries(new FormData(form));
      update({ action: 'create', industry, city, cadence, prepareMatches: prepareMatches === 'yes',
        profile: { industry, platform, exclude } }, add);
    };
    const schedulesList = create('div', '', 'stack');
    for (const schedule of schedules) {
      const row = create('div', '', 'outreach-queue-row');
      const name = create('div');
      const status = { quota: 'Daily quota reached', retry: 'Will retry', complete: 'Last run completed' }[schedule.last_status];
      name.append(create('strong', `${schedule.industry} · ${schedule.city}`),
        create('p', schedule.enabled ? [`Due from ${new Date(schedule.next_run_at).toLocaleDateString()}`, status].filter(Boolean).join(' · ') : 'Paused', 'small'));
      const cadence = selectField('Cadence', 'cadence', { weekly: 'Weekly', daily: 'Daily' }, schedule.cadence);
      cadence.lastChild.onchange = event => update({ action: 'cadence', id: schedule.id, cadence: event.target.value }, event.target);
      row.append(name, cadence, button(schedule.enabled ? 'Pause' : 'Resume', event =>
        update({ action: 'toggle', id: schedule.id, enabled: !schedule.enabled }, event.currentTarget), true),
        button(schedule.prepare_matches ? 'Stop queuing research' : 'Auto-queue research', event =>
          update({ action: 'prepare', id: schedule.id, enabled: !schedule.prepare_matches }, event.currentTarget), true));
      schedulesList.append(row);
    }
    const saved = matches.filter(match => match.state === 'saved');
    const contacted = saved.filter(match => duplicate(match.business)?.threads?.length).length;
    const fresh = matches.filter(match => match.state === 'new');
    const digest = create('div', '', 'stack');
    digest.append(create('h3', `New Matches (${fresh.length})`),
      create('p', `${saved.length} saved · ${contacted} contacted`, 'small'));
    if (!fresh.length) digest.append(create('p', 'New results will appear here after your scheduled search runs.', 'small'));
    for (const match of fresh) {
      const business = match.business;
      const row = create('article', '', 'outreach-queue-row');
      const info = create('div');
      info.append(create('strong', business.name), create('p', match.reasons.join(' · '), 'small'));
      const source = website(business.source, 'View source') || website(business.website, 'View website');
      if (source) info.append(source);
      const save = button('Save', async () => {
        save.disabled = true;
        try {
          upsertLeadIntoFolder(business, 'Recurring discovery');
          const lead = duplicate(business);
          persist();
          await workspaceWrite;
          await update({ action: 'save', fingerprint: match.fingerprint, leadId: lead?.id }, save);
        } catch (error) {
          report(error.message, true);
        } finally { save.disabled = false; }
      }, true);
      const research = button('Research', async () => {
        research.disabled = true;
        try {
          await api('/api/research/jobs', { action: 'enqueue', fingerprint: match.fingerprint });
          dialog.close();
          openResearchQueue();
        } catch (error) { report(error.message, true); }
        finally { research.disabled = false; }
      }, true);
      row.append(info, save, research, button('Dismiss', event =>
        update({ action: 'dismiss', fingerprint: match.fingerprint }, event.currentTarget), true));
      digest.append(row);
    }
    content.replaceChildren(digest, form, schedulesList);
  }
  content.append(loadingSkeleton('Loading recurring matches'));
  const showLoadError = error => {
    const failed = empty('alertCircle', 'Could not load recurring matches', error.message || 'The match list could not be loaded. Try again.');
    failed.append(button('Try again', async event => {
      event.currentTarget.disabled = true;
      content.replaceChildren(loadingSkeleton('Loading recurring matches'));
      try { await render(); }
      catch (retryError) { showLoadError(retryError); }
    }, 'btn-soft'));
    content.replaceChildren(failed);
  };
  try { await render(); }
  catch (error) { showLoadError(error); }
}

let discoverTelemetry = null;
function renderDiscoverTelemetryStrip() {
  const el = $('#discover-telemetry-strip');
  if (!el) return;
  // Keep telemetry in discovery state for persistence and diagnostics, not customer UI.
  el.hidden = true;
  el.replaceChildren();
}

/* ---------------- FIND BUSINESSES (Figma Table + Pagination) ---------------- */
function getVisibleSearchResults() {
  let list = results;
  const mode = $('#results-filter')?.value || '';
  if (mode === 'shopify') list = list.filter(item => item.platform === 'Shopify' || (item.detectedPlatforms || []).some(p => p.id === 'shopify'));
  else if (mode === 'ecommerce') list = list.filter(item => (item.platform && item.platform !== 'Custom / Website' && item.platform !== 'Reddit Lead') || item.targetPlatform || (item.detectedPlatforms || []).length > 0);
  else if (mode === 'rented_platform') {
    list = list.filter(item => ['link_in_bio', 'directory', 'social_only'].includes(item.channelMeta?.channel) || classifyRentedOrIntermediaryUrl(item.website).isIntermediary);
  } else if (mode === 'new_domains') {
    list = list.filter(item => ['new_domain', 'launch'].includes(item.channelMeta?.channel));
  } else if (mode === 'reddit') {
    list = list.filter(item => Boolean(item.redditMeta) || item.platform === 'Reddit Lead' || ['job_board', 'ad_funnel'].includes(item.channelMeta?.channel));
  } else if (mode === 'low') list = list.filter(item => (item.searchRank || 0) >= 21 || (item.searchPage || 0) >= 3);
  else if (mode === 'ultra_low') list = list.filter(item => (item.searchRank || 0) >= 81 || (item.searchPage || 0) >= 9);

  const industryFilter = ($('#results-industry-filter')?.value || '').trim().toLowerCase();
  const locationFilter = ($('#results-location-filter')?.value || '').trim().toLowerCase();
  if (industryFilter) list = list.filter(item => String(item.industry || '').toLowerCase().includes(industryFilter));
  if (locationFilter) {
    list = list.filter(item => [item.city, item.state, item.country, item.address, item.registeredLocation]
      .some(location => typeof location === 'string' && location.toLowerCase().includes(locationFilter)));
  }
  const platFilter = ($('#results-platform-filter')?.value || '').trim().toLowerCase();
  if (platFilter) {
    list = list.filter(item =>
      (Array.isArray(item.detectedPlatforms) && item.detectedPlatforms.some(p => p.id === platFilter)) ||
      String(item.platform || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').includes(platFilter) ||
      (Array.isArray(item.techStack) && item.techStack.some(t => String(t).toLowerCase().replace(/[^a-z0-9]+/g, '_').includes(platFilter)))
    );
  }

  const minConf = Number($('#results-confidence-filter')?.value || 0);
  if (minConf > 0) {
    list = list.filter(item => {
      const top = Math.max(
        Number(item.platformConfidenceScore) || 0,
        ...(Array.isArray(item.detectedPlatforms) ? item.detectedPlatforms.map(p => Number(p.confidence) || 0) : [])
      );
      return top >= minConf;
    });
  }

  const contactFilter = $('#results-contact-filter')?.value || '';
  if (contactFilter === 'has_email') list = list.filter(item => Boolean(item.email));
  else if (contactFilter === 'has_phone') list = list.filter(item => Boolean(item.phone));
  else if (contactFilter === 'has_pages') {
    list = list.filter(item => ((item.detectedLandingPages?.length || 0) + (item.detectedNewsletterPages?.length || 0)) > 0);
  }

  if (resultsQuickTagFilter) {
    const customTags = getCustomTags();
    list = list.filter(item => {
      const saved = duplicate(item);
      if (!saved) return resultsQuickTagFilter === '__untagged__';
      return matchesTagFilter(saved, resultsQuickTagFilter, customTags);
    });
  }

  if (resultsQuickStatusFilter) {
    list = list.filter(item => getSearchResultOutreachStatus(item) === resultsQuickStatusFilter);
  }

  return list;
}

function getSearchResultOutreachStatus(item) {
  const saved = duplicate(item);
  if (!saved) return 'Not saved';
  return leadStatus(saved);
}

function renderResultsQuickFilters() {
  const bar = $('#results-quick-filters');
  if (!bar) return;
  if (!results.length) {
    bar.hidden = true;
    bar.replaceChildren();
    return;
  }
  bar.hidden = false;
  bar.replaceChildren();

  const allTags = getCustomTags();
  const validTagIds = new Set(allTags.map(t => t.id));
  const tagCounts = new Map();
  const statusCounts = new Map();
  let untaggedCount = 0;

  for (const item of results) {
    const st = getSearchResultOutreachStatus(item);
    statusCounts.set(st, (statusCounts.get(st) || 0) + 1);
    const saved = duplicate(item);
    const tagIds = saved ? normalizeLeadTagIds(saved.tags, validTagIds) : [];
    if (!tagIds.length) untaggedCount++;
    for (const id of tagIds) tagCounts.set(id, (tagCounts.get(id) || 0) + 1);
  }

  // Show all priority tags plus any other custom tag present in the current results
  const visibleTags = allTags.filter(t => t.category === 'priority' || (tagCounts.get(t.id) || 0) > 0 || resultsQuickTagFilter === t.id);

  const tagGroup = create('div', '', 'quick-filter-group');
  tagGroup.append(create('span', 'Priority tag:', 'quick-filter-label'));
  const makePill = (label, count, active, onClick, palette = null) => {
    const b = create('button', '', `quick-filter-pill${active ? ' is-active' : ''}`);
    b.type = 'button';
    b.setAttribute('aria-pressed', active ? 'true' : 'false');
    if (palette) {
      b.style.setProperty('--qf-dot', palette.dot);
      b.style.setProperty('--qf-bg', palette.bg);
      b.style.setProperty('--qf-text', palette.text);
      const dot = create('span', '', 'quick-filter-dot');
      dot.setAttribute('aria-hidden', 'true');
      b.append(dot);
    }
    b.append(document.createTextNode(label));
    if (count !== null && count !== undefined) {
      b.append(create('span', String(count), 'quick-filter-count'));
    }
    b.onclick = onClick;
    return b;
  };

  tagGroup.append(makePill('All', results.length, !resultsQuickTagFilter, () => {
    resultsQuickTagFilter = '';
    resultsPage = 1;
    renderResults();
    scheduleDiscoveryPersist(true);
  }));
  for (const tag of visibleTags) {
    tagGroup.append(makePill(tag.name, tagCounts.get(tag.id) || 0, resultsQuickTagFilter === tag.id, () => {
      resultsQuickTagFilter = resultsQuickTagFilter === tag.id ? '' : tag.id;
      resultsPage = 1;
      renderResults();
      scheduleDiscoveryPersist(true);
    }, getTagPalette(tag.color)));
  }
  if (untaggedCount > 0 || resultsQuickTagFilter === '__untagged__') {
    tagGroup.append(makePill('Untagged', untaggedCount, resultsQuickTagFilter === '__untagged__', () => {
      resultsQuickTagFilter = resultsQuickTagFilter === '__untagged__' ? '' : '__untagged__';
      resultsPage = 1;
      renderResults();
      scheduleDiscoveryPersist(true);
    }));
  }

  const statusOrder = ['Not saved', 'New', 'Needs email', 'Contacted', 'Replied', 'Interested', 'Follow-up due', 'Out of office', 'Declined', 'Unsubscribed', 'Bounced'];
  const coreStatuses = new Set(['Not saved', 'New', 'Needs email', 'Contacted', 'Replied', 'Interested']);
  const visibleStatuses = statusOrder.filter(st => coreStatuses.has(st) || (statusCounts.get(st) || 0) > 0 || resultsQuickStatusFilter === st);

  const statusGroup = create('div', '', 'quick-filter-group');
  statusGroup.append(create('span', 'Outreach status:', 'quick-filter-label'));
  statusGroup.append(makePill('All', results.length, !resultsQuickStatusFilter, () => {
    resultsQuickStatusFilter = '';
    resultsPage = 1;
    renderResults();
    scheduleDiscoveryPersist(true);
  }));
  for (const st of visibleStatuses) {
    statusGroup.append(makePill(st, statusCounts.get(st) || 0, resultsQuickStatusFilter === st, () => {
      resultsQuickStatusFilter = resultsQuickStatusFilter === st ? '' : st;
      resultsPage = 1;
      renderResults();
      scheduleDiscoveryPersist(true);
    }));
  }

  bar.append(tagGroup, statusGroup);

  if (resultsQuickTagFilter || resultsQuickStatusFilter) {
    const clearPillsBtn = button('Reset quick filters', () => {
      resultsQuickTagFilter = '';
      resultsQuickStatusFilter = '';
      resultsPage = 1;
      renderResults();
      scheduleDiscoveryPersist(true);
    }, 'quick-filter-reset');
    clearPillsBtn.type = 'button';
    bar.append(clearPillsBtn);
  }
}

function saveDiscoverySession() {
  if (!currentUser?.id) return;
  const key = userDiscoveryKey(currentUser.id);
  if (!results.length) {
    try { localStorage.removeItem(key); } catch {}
    return;
  }
  const cleanItems = results.slice(0, 1000).map(item => {
    const copy = { ...item };
    delete copy.scanning;
    return copy;
  });
  const payload = {
    results: cleanItems,
    resultsPage,
    resultsFilter: $('#results-filter')?.value || '',
    industryFilter: $('#results-industry-filter')?.value || '',
    locationFilter: $('#results-location-filter')?.value || '',
    resultsQuickTagFilter,
    resultsQuickStatusFilter,
    activeSearchFolder: activeSearchFolder || '',
    formState: {
      industry: $('#industry-input')?.value || '',
      city: $('#city-input')?.value || '',
      country: $('#country-input')?.value || '',
      rankMode: $('#rank-mode')?.value || 'all',
      ecommerceRootMode: $('#ecommerce-root-mode')?.value || 'root_only'
    },
    updatedAt: Date.now()
  };
  try {
    localStorage.setItem(key, JSON.stringify(payload));
  } catch {
    try {
      payload.results = cleanItems.slice(0, 350).map(item => {
        const slim = { ...item };
        delete slim.siteImages;
        delete slim.keyLinks;
        return slim;
      });
      localStorage.setItem(key, JSON.stringify(payload));
    } catch {}
  }
}

function scheduleDiscoveryPersist(immediate = false) {
  if (discoveryPersistTimer) {
    clearTimeout(discoveryPersistTimer);
    discoveryPersistTimer = null;
  }
  if (immediate) {
    saveDiscoverySession();
    return;
  }
  discoveryPersistTimer = setTimeout(() => {
    discoveryPersistTimer = null;
    saveDiscoverySession();
  }, 650);
}

function renderEmptyDiscoverState() {
  if ($('#results')) {
    $('#results').replaceChildren(empty('search', 'Start a search', 'Choose or enter an industry and enter the city you want to explore.'));
  }
  if ($('#save-all')) $('#save-all').hidden = true;
  if ($('#export-results-csv')) $('#export-results-csv').hidden = true;
  if ($('#clear-results')) $('#clear-results').hidden = true;
  if ($('#results-pagination')) $('#results-pagination').hidden = true;
  if ($('#results-count')) $('#results-count').textContent = '';
  if ($('#scrape-banner')) $('#scrape-banner').hidden = true;
}

function restoreDiscoverySession(userId) {
  for (const id of ['#results-industry-filter', '#results-location-filter']) {
    const field = $(id);
    if (field) field.value = '';
  }
  if (!userId) {
    results = [];
    resultsPage = 1;
    renderEmptyDiscoverState();
    return false;
  }
  try {
    const raw = localStorage.getItem(userDiscoveryKey(userId));
    if (!raw) {
      results = [];
      resultsPage = 1;
      renderEmptyDiscoverState();
      return false;
    }
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.results) || !parsed.results.length) {
      results = [];
      resultsPage = 1;
      renderEmptyDiscoverState();
      return false;
    }
    const leadMap = new Map(leads.filter(l => l?.id).map(l => [l.id, l]));
    results = parsed.results.map(item => {
      const clean = { ...item };
      delete clean.scanning;
      const savedMatch = clean.id ? leadMap.get(clean.id) : null;
      if (savedMatch) {
        if (!clean.email && savedMatch.email) clean.email = savedMatch.email;
        if ((!clean.platform || clean.platform === 'Custom / Website') && savedMatch.platform) clean.platform = savedMatch.platform;
      }
      return clean;
    });
    resultsPage = Math.max(1, Number(parsed.resultsPage) || 1);
    activeSearchFolder = parsed.activeSearchFolder || '';

    const fs = parsed.formState || {};
    if (fs.industry !== undefined && $('#industry-input')) $('#industry-input').value = fs.industry;
    if (fs.city !== undefined && $('#city-input')) $('#city-input').value = fs.city;
    if (fs.country !== undefined && $('#country-input')) $('#country-input').value = fs.country;
    if (fs.rankMode && $('#rank-mode')) {
      const hasOpt = [...$('#rank-mode').options].some(o => o.value === fs.rankMode && !o.hidden);
      $('#rank-mode').value = hasOpt ? fs.rankMode : 'all';
    }
    if (fs.ecommerceRootMode && $('#ecommerce-root-mode')) {
      const hasEcomOpt = [...$('#ecommerce-root-mode').options].some(o => o.value === fs.ecommerceRootMode);
      $('#ecommerce-root-mode').value = hasEcomOpt ? fs.ecommerceRootMode : 'root_only';
    }
    if (parsed.resultsFilter !== undefined && $('#results-filter')) $('#results-filter').value = parsed.resultsFilter;
    if ($('#results-industry-filter')) $('#results-industry-filter').value = parsed.industryFilter || '';
    if ($('#results-location-filter')) $('#results-location-filter').value = parsed.locationFilter || '';
    resultsQuickTagFilter = typeof parsed.resultsQuickTagFilter === 'string' ? parsed.resultsQuickTagFilter : '';
    resultsQuickStatusFilter = typeof parsed.resultsQuickStatusFilter === 'string' ? parsed.resultsQuickStatusFilter : '';

    renderResults();
    updateScrapeBanner();
    return true;
  } catch {
    results = [];
    resultsPage = 1;
    renderEmptyDiscoverState();
    return false;
  }
}

function cancelSearchWork() {
  clearTimeout(backgroundSearchTimer);
  activeBackgroundRunId=''; activeBackgroundOwner='';
  searchGeneration++;
  if (searchController) {
    searchController.abort();
    searchController = null;
  }
  if (discoveryPersistTimer) {
    clearTimeout(discoveryPersistTimer);
    discoveryPersistTimer = null;
  }
  streamActive = false;
  activeWorkers = 0;
}

function clearSearchResults() {
  cancelSearchWork();
  results = [];
  resultsPage = 1;
  activeSearchFolder = '';
  resultsQuickTagFilter = '';
  resultsQuickStatusFilter = '';
  if ($('#results-filter')) $('#results-filter').value = '';
  if ($('#results-platform-filter')) $('#results-platform-filter').value = '';
  if ($('#results-confidence-filter')) $('#results-confidence-filter').value = '0';
  if ($('#results-contact-filter')) $('#results-contact-filter').value = '';
  if ($('#results-industry-filter')) $('#results-industry-filter').value = '';
  if ($('#results-location-filter')) $('#results-location-filter').value = '';
  discoverTelemetry = null;
  renderResultsQuickFilters();
  renderDiscoverTelemetryStrip();
  if (currentUser?.id) {
    try { localStorage.removeItem(userDiscoveryKey(currentUser.id)); } catch {}
  }
  renderEmptyDiscoverState();
  updateScrapeBanner();
  report('Search results cleared. Your saved leads remain safe in Saved Leads.');
}

function getDomainBadgeToneClass(info) {
  if (!info) return 'is-deep';
  if (info.isSharedPlatform || info.relation === 'platform_page' || info.relation === 'platform_subdomain') return 'is-platform';
  if (info.relation === 'subdomain') return 'is-subdomain';
  if (info.relation === 'landing_page') return 'is-landing';
  return 'is-deep';
}

function buildDomainResolutionTrail(item, { mode = 'compact' } = {}) {
  const sourceUrl = item?.discoveredUrl || item?.source || item?.website || '';
  const fallbackUrl = item?.website || item?.source || '';
  const info = item?.websiteHierarchy?.breadcrumb?.length
    ? item.websiteHierarchy
    : (resolveCanonicalDomain(sourceUrl) || resolveCanonicalDomain(fallbackUrl));
  if (!info) return null;

  const norm = value => String(value || '').replace(/\/+$/, '').toLowerCase();
  const rootUrl = item?.canonicalDomainUrl || item?.mainWebpage || info.canonicalDomainUrl || info.mainWebpage || '';
  const discoveredUrl = item?.discoveredUrl || info.discoveredUrl || fallbackUrl;
  const standaloneUrl = item?.channelMeta?.resolvedStandaloneWebsite || '';
  const hasDiff = Boolean(
    rootUrl
    && discoveredUrl
    && (norm(rootUrl) !== norm(discoveredUrl) || info.relation !== 'homepage')
  );
  if (mode === 'compact' && !hasDiff && !standaloneUrl) return null;

  const badge = create('span', info.label || 'Main site', `domain-rel-badge ${getDomainBadgeToneClass(info)}`);
  const trail = create('nav', '', 'domain-breadcrumb');
  trail.setAttribute('aria-label', 'Resolved domain breadcrumb');
  const crumbs = Array.isArray(info.breadcrumb) && info.breadcrumb.length
    ? info.breadcrumb
    : [{ label: info.rootDomain || rootUrl.replace(/^https?:\/\/(?:www\.)?/i, ''), href: rootUrl, kind: 'root', title: rootUrl }];

  crumbs.forEach((crumb, idx) => {
    if (idx > 0) trail.append(create('span', '›', 'domain-crumb-sep'));
    const link = website(crumb.href, crumb.label);
    if (link) {
      link.className = crumb.kind === 'page' ? 'domain-crumb-current' : 'domain-crumb-link';
      link.title = crumb.title || crumb.href || '';
      link.onclick = e => e.stopPropagation();
      trail.append(link);
    } else {
      trail.append(create('span', crumb.label, crumb.kind === 'page' ? 'domain-crumb-current' : 'domain-crumb-link'));
    }
  });

  if (mode === 'dossier') {
    const bar = create('section', '', 'dossier-domain-trail');
    const left = create('div', '', 'dossier-domain-trail-left');
    left.append(create('span', 'Domain Trail', 'dossier-domain-trail-label'), badge, trail);
    if (item?.isEcommerceSite) {
      left.append(create('span', 'E-commerce Root Site', 'pill neutral'));
    }
    if (item?.rootFooterCombed || item?.rootContactCombed) {
      const combParts = [item.rootFooterCombed ? 'Footer' : '', item.rootContactCombed ? 'Contact page' : ''].filter(Boolean).join(' & ');
      left.append(create('span', `${combParts} combed`, 'pill'));
    }
    bar.append(left);
    if (standaloneUrl && norm(standaloneUrl) !== norm(rootUrl)) {
      const target = website(standaloneUrl, `Own site traced: ${standaloneUrl.replace(/^https?:\/\/(?:www\.)?/i, '')} ↗`);
      if (target) {
        target.className = 'dossier-domain-trail-target';
        bar.append(target);
      }
    }
    return bar;
  }

  const wrap = create('div', '', 'domain-crumb-wrap');
  const meta = create('div', '', 'domain-crumb-meta');
  meta.append(badge);
  if (standaloneUrl && norm(standaloneUrl) !== norm(rootUrl)) {
    const ownLink = website(standaloneUrl, `→ ${standaloneUrl.replace(/^https?:\/\/(?:www\.)?/i, '').slice(0, 26)}`);
    if (ownLink) {
      ownLink.className = 'domain-crumb-link';
      ownLink.onclick = e => e.stopPropagation();
      meta.append(ownLink);
    }
  }
  wrap.append(meta, trail);
  return wrap;
}

function renderResults() {
  renderResultsQuickFilters();
  const visibleResults = getVisibleSearchResults();
  const unsavedCount = visibleResults.filter(item => !duplicate(item)).length;
  const saveAllBtn = $('#save-all');
  if (saveAllBtn) {
    saveAllBtn.hidden = visibleResults.length === 0;
    saveAllBtn.disabled = unsavedCount === 0;
    saveAllBtn.textContent = unsavedCount ? `Save all (${unsavedCount})` : 'All saved';
  }
  const exportCsvBtn = $('#export-results-csv');
  if (exportCsvBtn) {
    exportCsvBtn.hidden = visibleResults.length === 0;
    exportCsvBtn.textContent = visibleResults.length ? `Export CSV (${visibleResults.length})` : 'Export CSV';
  }
  const clearBtn = $('#clear-results');
  if (clearBtn) {
    clearBtn.hidden = results.length === 0;
  }
  const withEmailCount = results.filter(item => item.email).length;
  const shopifyCount = results.filter(item => item.platform === 'Shopify').length;
  const countEl = $('#results-count');
  if (countEl) {
    countEl.textContent = results.length
      ? visibleResults.length + ' of ' + results.length + ' businesses · ' + withEmailCount + ' with email'
      : '';
  }

  const paginationEl = $('#results-pagination');
  if (!visibleResults.length) {
    if (paginationEl) paginationEl.hidden = true;
    if (results.length) {
      $('#results').replaceChildren(empty('search', 'No matching results for this filter', streamActive ? 'More results may appear as the search continues.' : 'Change or clear your filters to see more businesses.'));
    }
    return;
  }

  const totalPages = Math.max(1, Math.ceil(visibleResults.length / pageSize));
  if (resultsPage > totalPages) resultsPage = totalPages;
  if (resultsPage < 1) resultsPage = 1;
  const startIndex = (resultsPage - 1) * pageSize;
  const pageItems = visibleResults.slice(startIndex, startIndex + pageSize);

  const wrap = create('div', '', 'data-table-wrap');
  const table = create('table', '', 'data-table');
  const thead = create('thead');
  thead.innerHTML = '<tr><th>Business</th><th>Industry &amp; Platform</th><th>Location</th><th>Website &amp; Contact</th><th>Actions</th></tr>';
  const tbody = create('tbody');
  const mobResults = create('div', '', 'mob-result-cards');

  for (const item of pageItems) {
    const saved = duplicate(item);
    const tr = create('tr', '', 'clickable-row');
    tr.onclick = () => openBusinessPage(item);

    const tdBiz = create('td');
    const bizBox = create('div', '', 'cell-biz');
    const bizText = create('div');
    bizText.append(create('strong', item.name), create('small', item.phone || item.openHours || ''));
    bizBox.append(makeAvatar(item), bizText);
    tdBiz.append(bizBox);

    const tdInd = create('td');
    tdInd.append(create('div', item.industry || 'Business'));
    const badges = create('div', '', 'actions');
    if (Array.isArray(item.detectedPlatforms) && item.detectedPlatforms.length) {
      for (const plat of item.detectedPlatforms.slice(0, 2)) {
        badges.append(create('span', plat.name, plat.confidence >= 75 ? 'pill' : 'pill wait'));
      }
    } else if (item.platform && item.platform !== 'Custom / Website') {
      badges.append(create('span', item.platform, 'pill'));
    } else if (item.targetPlatform) {
      badges.append(create('span', item.targetPlatform, 'pill neutral'));
    }
    if (item.verificationStatus && item.verificationStatus !== 'unverified') {
      const vLabel = item.verificationStatus === 'strongly_verified' ? 'Strongly Verified' : item.verificationStatus === 'verified' ? 'Verified' : 'Possible';
      badges.append(create('span', vLabel, item.verificationStatus === 'possible' ? 'pill wait' : 'verify-pill verified'));
    }
    // Detailed page, provider, rank and crawl diagnostics remain available in the underlying business record.
    tdInd.append(badges);

    const locText = [item.registeredLocation || item.city || item.state, item.country, item.address].filter(Boolean).join(' · ') || '—';
    const tdLoc = create('td');
    tdLoc.append(create('div', locText));


    const tdWeb = create('td');
    if (item.website) tdWeb.append(website(item.website, item.website.replace(/^https?:\/\/(www\.)?/, '').slice(0, 34)));
    else if (item.redditMeta?.permalink) tdWeb.append(website(item.redditMeta.permalink, `reddit.com/r/${item.redditMeta.subreddit}`));
    else tdWeb.append(create('span', 'No website', 'small'));
    const emailRow = create('div');
    if (item.email) emailRow.append(create('span', item.email, 'pill'));
    else if (item.scanning) emailRow.append(create('span', 'Checking details…', 'pill wait'));
    else emailRow.append(create('span', 'Needs email', 'pill wait'));
    tdWeb.append(emailRow);

    const tdAct = create('td');
    const actGroup = create('div', '', 'actions');
    actGroup.onclick = e => e.stopPropagation();
    const viewBtn = button(saved ? 'View' : 'Save & View', () => openBusinessPage(item), 'btn-soft');
    const agentBtn = button('Agent Studio', event => sendToAgentStudio(item, event.currentTarget), true);
    actGroup.append(viewBtn, agentBtn);
    if (!item.email && item.website && !item.scanning && !item.scanned) {
      actGroup.append(button(item.websiteScanError ? 'Retry' : 'Find email', event => enrichItemEmail(item, event.currentTarget), true));
    }
    tdAct.append(actGroup);

    tr.append(tdBiz, tdInd, tdLoc, tdWeb, tdAct);
    tbody.append(tr);

    // Responsive mobile search result card (shown <= 860px)
    const rCard = create('article', '', 'mob-result-card');
    rCard.onclick = () => openBusinessPage(item);
    const rHead = create('div', '', 'mob-result-head');
    const rMeta = create('div', '', 'mob-result-meta');
    rMeta.append(
      create('strong', item.name),
      create('small', [item.industry || 'Business', item.phone || item.openHours].filter(Boolean).join(' · '))
    );
    rHead.append(makeAvatar(item), rMeta);

    const rPills = create('div', '', 'mob-result-pills');
    if (Array.isArray(item.detectedPlatforms) && item.detectedPlatforms.length) {
      for (const plat of item.detectedPlatforms.slice(0, 2)) {
        rPills.append(create('span', plat.name, plat.confidence >= 75 ? 'pill' : 'pill wait'));
      }
    } else if (item.platform && item.platform !== 'Custom / Website') {
      rPills.append(create('span', item.platform, 'pill'));
    } else if (item.targetPlatform) {
      rPills.append(create('span', item.targetPlatform, 'pill neutral'));
    }
    if (item.verificationStatus && item.verificationStatus !== 'unverified') {
      const vLabel = item.verificationStatus === 'strongly_verified' ? 'Strongly Verified' : item.verificationStatus === 'verified' ? 'Verified' : 'Possible';
      rPills.append(create('span', vLabel, item.verificationStatus === 'possible' ? 'pill wait' : 'verify-pill verified'));
    }
    if (item.email) rPills.append(create('span', item.email, 'pill'));
    else if (item.scanning) rPills.append(create('span', 'Checking details…', 'pill wait'));
    else rPills.append(create('span', 'Needs email', 'pill wait'));

    const rDetails = create('div', '', 'mob-result-details');
    if (locText && locText !== '—') {
      rDetails.append(create('div', locText, 'mob-result-line'));
    }
    const rWebLine = create('div', '', 'mob-result-line');
    if (item.website) {
      const wLink = website(item.website, item.website.replace(/^https?:\/\/(www\.)?/, '').slice(0, 40));
      if (wLink) {
        wLink.onclick = e => e.stopPropagation();
        rWebLine.append(wLink);
      }
    } else if (item.redditMeta?.permalink) {
      const wLink = website(item.redditMeta.permalink, `reddit.com/r/${item.redditMeta.subreddit}`);
      if (wLink) {
        wLink.onclick = e => e.stopPropagation();
        rWebLine.append(wLink);
      }
    } else {
      rWebLine.append(create('span', 'No website listed', 'small'));
    }
    rDetails.append(rWebLine);


    const rActs = create('div', '', 'mob-result-actions');
    rActs.onclick = e => e.stopPropagation();
    rActs.append(
      button(saved ? 'View' : 'Save & View', () => openBusinessPage(item), 'btn-soft'),
      button('Agent Studio', event => sendToAgentStudio(item, event.currentTarget), true)
    );
    if (!item.email && item.website && !item.scanning && !item.scanned) {
      rActs.append(button(item.websiteScanError ? 'Retry' : 'Find email', event => enrichItemEmail(item, event.currentTarget), 'mob-result-comb'));
    }

    rCard.append(rHead, rPills, rDetails, rActs);
    mobResults.append(rCard);
  }
  table.append(thead, tbody);
  wrap.append(table);
  $('#results').replaceChildren(wrap, mobResults);

  renderPagination(paginationEl, resultsPage, totalPages, visibleResults.length, newPage => {
    resultsPage = newPage;
    renderResults();
    scheduleDiscoveryPersist(true);
    $('#results').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

/* ---------------- SAVED LEADS (Figma KPI Grid + Clean Table) ---------------- */
function buildSearchFolderName(industry = '', city = '', rankMode = 'all', sourceType = 'local', extraLabel = '') {
  const cleanCity = String(city || '').trim() || (sourceType === 'reddit' ? 'Buyer Intent' : 'Online');
  const base = [String(industry).trim(), cleanCity].filter(Boolean).join(' · ') || 'Search Results';
  if (sourceType === 'directory') return `${base} (${extraLabel || 'Link-in-Bio / Directory'})`;
  if (sourceType === 'launches') return `${base} (${extraLabel || 'New Domains & Launches'})`;
  if (sourceType === 'reddit') return `${base} (${extraLabel || 'Hiring & Buyer Intent'})`;
  if (sourceType === 'platform') return `${base} (${extraLabel || 'Platform'})`;
  if (rankMode === 'chamber') return `${base} (Chamber & Trade)`;
  if (rankMode === 'shopify') return `${base} (Shopify)`;
  if (rankMode === 'deep_full') return `${base} (Pages 1–25+ Full)`;
  if (rankMode === 'deep_19') return `${base} (Pages 9–19 Ultra-Low)`;
  if (rankMode === 'deep_15') return `${base} (Pages 6–15 Deep)`;
  if (rankMode === 'low') return `${base} (Pages 3–11 Low-Rank)`;
  return base;
}

function upsertLeadIntoFolder(item, folderName) {
  const existing = duplicate(item);
  if (existing) {
    if (folderName && !existing.folder) existing.folder = folderName;
    return false;
  }
  const copy = { ...item, id: item.id || crypto.randomUUID(), folder: folderName || item.folder || '', savedAt: Date.now(), threads: [] };
  delete copy.scanning;
  delete copy.scanned;
  leads.unshift(copy);
  return true;
}

function scheduleAutoPersist(immediate = false) {
  if (autoPersistTimer) { clearTimeout(autoPersistTimer); autoPersistTimer = null; }
  if (immediate) {
    persist();
    return;
  }
  autoPersistTimer = setTimeout(() => {
    autoPersistTimer = null;
    persist();
  }, 1200);
}

function makeLeadScorePill(lead) {
  const s = scoreLead(lead, settings, getUserTierLevel());
  const tone = s.score >= 82 ? 'hot' : s.score >= 68 ? 'warm' : s.score >= 50 ? 'qual' : 'cold';
  const pill = create('span', `${s.score} ${s.grade} · ${s.label}`, `score-pill ${tone}`);
  if (s.reasons?.length) pill.title = s.reasons.join(' | ');
  return { pill, scoreObj: s };
}

function openColdCallCockpit(lead, onAfterCall = null) {
  const pb = generateColdCallPlaybook(lead, settings);
  const box = create('div', '', 'stack');

  const dialBar = create('div', '', 'promo-redeem-bar');
  const phoneCopy = create('div');
  phoneCopy.append(
    create('strong', `${lead.name}${lead.roleTitle ? ` · ${lead.roleTitle}` : ''}`),
    create('div', lead.phone ? `Direct Business Phone: ${lead.phone}` : 'No phone number saved yet — add phone in Edit Lead or check website.', 'small')
  );
  const dialActs = create('div', '', 'actions');
  if (callContactAllowed(lead, blocked)) {
    const telHref = 'tel:' + lead.phone.replace(/[^\d+]/g, '');
    const telBtn = create('a', '', 'btn-soft');
    telBtn.href = telHref;
    telBtn.style.cssText = 'text-decoration:none;padding:9px 14px;border-radius:10px;font-weight:650;display:inline-flex;align-items:center;gap:6px';
    telBtn.append(iconEl('phone', 15), document.createTextNode('1-Click Device / Softphone Call'));
    dialActs.append(telBtn);

    dialActs.append(btnWithIcon('zap', 'Dial via Twilio Bridge', async e => {
      const b = e.currentTarget;
      b.disabled = true;
      try {
        if (!window.confirm(`Dial the saved business number for ${lead.name} using your Twilio configuration? Call charges may apply.`)) return;
        await api('/api/calls/twilio-dial', { leadId: lead.id });
        report(`Twilio accepted the call request for ${lead.name}. Log the actual outcome after the call.`);
      } catch (err) {
        report(err.message, true);
      } finally {
        b.disabled = false;
      }
    }));
  }
  dialBar.append(phoneCopy, dialActs);

  const scriptBox = create('div', '', 'call-script-box');
  for (const [stepTitle, text] of [
    ['1. Pattern-Interrupt Opener', pb.opener],
    ['2. Specific Observation Hook', pb.hook],
    ['3. Discovery Question', pb.qualifyQuestion],
    ['4. 10-Min Screen-Share Close', pb.closeCta],
    ['Voicemail Script (If No Answer)', pb.voicemail]
  ]) {
    const row = create('div', '', 'call-script-step');
    row.append(create('small', stepTitle), create('div', text));
    scriptBox.append(row);
  }

  const objTitle = create('strong', 'Live Objection-Handling Battlecards');
  const objGrid = create('div', '', 'battlecard-grid');
  for (const ob of pb.objections) {
    const c = create('div', '', 'battlecard');
    c.append(create('strong', ob.objection), create('div', ob.response));
    objGrid.append(c);
  }

  const logTitle = create('strong', 'Log Call Outcome (Updates Phone Verification & Sequence)');
  const notesIn = field('Call Notes (Optional)', 'callNotes', '', { placeholder: 'Spoke with manager, sending audit report for Thursday 2pm…' });
  const outcomeBar = create('div', '', 'actions');
  const outcomes = [
    ['booked_meeting', 'Booked Meeting', ''],
    ['connected_followup', 'Connected · Follow Up', 'btn-soft'],
    ['voicemail', 'Left Voicemail', true],
    ['no_answer', 'No Answer', true],
    ['wrong_number', 'Wrong Number', 'danger']
  ];
  let loggingCall = false;
  const callRequestIds = new Map();
  for (const [code, lbl, styleCls] of outcomes) {
    const outcomeBtn = button(lbl, async () => {
      if (loggingCall || !validCallPhone(lead.phone)) return;
      loggingCall = true;
      for (const b of outcomeBar.querySelectorAll('button')) b.disabled = true;
      try {
        // Ensure the lead is saved before the owner-scoped API logs the result.
        await syncWorkspaceToServer();
        const notes = notesIn.lastChild.value.trim().slice(0, 1000);
        const requestKey = JSON.stringify([code, notes]);
        const requestId = callRequestIds.get(requestKey) || crypto.randomUUID();
        callRequestIds.set(requestKey, requestId);
        const result = await api('/api/calls/log', { leadId: lead.id, outcome: code, notes, requestId });
        lead.callHistory = Array.isArray(result.callHistory) ? result.callHistory : lead.callHistory || [];
        if (result.phoneStatus) lead.phoneStatus = result.phoneStatus;
        if (code === 'booked_meeting' && !['declined', 'unsubscribe', 'bounced'].includes(lead.classification)) lead.classification = 'interested';
        await persist();
        dialog.close();
        if (onAfterCall) onAfterCall(code);
        report(`Logged call outcome (${lbl}) for ${lead.name}.`);
      } catch (err) {
        report('Call result could not be confirmed: ' + err.message, true);
      } finally {
        loggingCall = false;
        for (const b of outcomeBar.querySelectorAll('button')) b.disabled = !validCallPhone(lead.phone);
      }
    }, styleCls);
    outcomeBtn.disabled = !validCallPhone(lead.phone);
    outcomeBar.append(outcomeBtn);
  }

  box.append(dialBar, scriptBox, objTitle, objGrid, logTitle, notesIn, outcomeBar);
  show(`Cold Call Cockpit: ${lead.name}`, box);
}

function hasLinkedSocials(lead = {}) {
  return Boolean(lead.facebook || lead.instagram || lead.twitter || lead.linkedin || lead.youtube || lead.tiktok);
}

function getLeadPerformanceScore(lead = {}) {
  if (lead.auditReport?.overallScore !== undefined) return Number(lead.auditReport.overallScore);
  // Estimate baseline health score from signals if full audit hasn't been run yet
  if (!lead.website) return 25;
  const sig = lead.signals || {};
  let score = 85;
  if (sig.https === false) score -= 20;
  if (sig.hasMetaDescription === false) score -= 12;
  if (sig.hasBookingOrForm === false) score -= 12;
  if (sig.hasChatWidget === false) score -= 8;
  if (sig.hasAnalytics === false) score -= 8;
  if (!hasLinkedSocials(lead)) score -= 10;
  return Math.max(20, score);
}

function matchesOpportunityFilter(lead, mode) {
  if (!mode) return true;
  const rank = Number(lead.searchRank) || 0;
  const perfScore = getLeadPerformanceScore(lead);
  const ttfb = Number(lead.auditReport?.ttfbMs) || 0;
  const sig = lead.signals || {};
  const ratingNum = parseFloat(lead.rating);

  if (mode === 'persona-match') {
    const { activeModules } = getCurrentPersonaState();
    let matched = false;
    if (activeModules.has('web_tech')) {
      if (!lead.website || perfScore < 78 || ttfb > 750 || sig.https === false || (lead.auditReport?.counts?.critical || 0) >= 1) matched = true;
    }
    if (activeModules.has('ads_funnel')) {
      if (!lead.website || sig.hasAnalytics === false || sig.hasBookingOrForm === false || sig.hasChatWidget === false) matched = true;
    }
    if (activeModules.has('seo_local')) {
      if (rank >= 11 || sig.hasMetaDescription === false || !lead.rating || (!Number.isNaN(ratingNum) && ratingNum < 4.4)) matched = true;
    }
    if (activeModules.has('social_brand')) {
      if (!hasLinkedSocials(lead)) matched = true;
    }
    if (activeModules.has('ecommerce_cro')) {
      if (lead.platform === 'Shopify' || lead.platform === 'WooCommerce' || !signals?.hasReviewsApp) matched = true;
    }
    return matched;
  }

  if (mode === 'bad-rank') return rank >= 11;
  if (mode === 'very-low-rank') return rank >= 21;
  if (mode === 'bad-performance') {
    return !lead.website
      || perfScore < 75
      || ttfb > 750
      || (lead.auditReport?.scores?.performance !== undefined && lead.auditReport.scores.performance < 75)
      || (lead.auditReport?.counts?.critical || 0) >= 1
      || sig.https === false
      || sig.hasMetaDescription === false;
  }
  if (mode === 'no-website') return !lead.website;
  if (mode === 'rented-platform') {
    return ['link_in_bio', 'directory', 'social_only'].includes(lead.channelMeta?.channel)
      || sig.rentedPlatformOnly === true
      || classifyRentedOrIntermediaryUrl(lead.website).isIntermediary;
  }
  if (mode === 'new-domain') {
    return ['new_domain', 'launch'].includes(lead.channelMeta?.channel);
  }
  if (mode === 'hiring-intent') {
    return Boolean(lead.redditMeta) || ['job_board', 'ad_funnel'].includes(lead.channelMeta?.channel);
  }
  if (mode === 'visitor-hit') return (Array.isArray(lead.visitorHits) && lead.visitorHits.length > 0) || Number(lead.visitorCount) > 0;
  if (mode === 'verified-email') return Boolean(lead.email) && (lead.emailStatus === 'verified_active' || lead.emailStatus === 'mx_valid' || lead.mxValid === true);
  if (mode === 'no-socials') return !hasLinkedSocials(lead);
  if (mode === 'no-lead-capture') return !lead.website || sig.hasBookingOrForm === false || sig.hasChatWidget === false;
  if (mode === 'low-rating') return !lead.rating || (!Number.isNaN(ratingNum) && ratingNum < 4.2);
  return true;
}

function getCustomTags() {
  if (!Array.isArray(settings.customTags)) {
    settings.customTags = DEFAULT_STARTER_TAGS.map(t => ({ ...t }));
  }
  return settings.customTags;
}

function makeTagChip(tag) {
  const p = getTagPalette(tag.color);
  const chip = create('span', '', 'lead-tag-chip');
  chip.style.setProperty('--tag-bg', p.bg);
  chip.style.setProperty('--tag-border', p.border);
  chip.style.setProperty('--tag-text', p.text);
  chip.style.setProperty('--tag-dot', p.dot);
  chip.title = `${tag.name} (${tag.category || 'custom'})`;
  const dot = create('span', '', 'lead-tag-dot');
  dot.setAttribute('aria-hidden', 'true');
  chip.append(dot, document.createTextNode(tag.name));
  return chip;
}

function buildLeadTagsBar(lead, { allowAdd = true, stopPropagation = true } = {}) {
  const row = create('div', '', 'lead-tags-row');
  if (stopPropagation) row.onclick = e => e.stopPropagation();
  const assigned = getLeadTags(lead, getCustomTags());
  for (const tag of assigned) row.append(makeTagChip(tag));
  if (allowAdd) {
    const addBtn = create('button', assigned.length ? '+ Tag' : '+ Add tag', 'lead-tag-add-btn');
    addBtn.type = 'button';
    addBtn.title = `Assign or edit tags for ${lead.name}`;
    addBtn.onclick = e => {
      if (stopPropagation) e.stopPropagation();
      openLeadTagPicker(lead);
    };
    row.append(addBtn);
  }
  return row;
}

function buildColorSwatchPicker(selectedKey, onChange) {
  const wrap = create('div', '', 'tag-swatch-row');
  wrap.setAttribute('role', 'radiogroup');
  wrap.setAttribute('aria-label', 'Tag color');
  let activeKey = selectedKey || TAG_COLOR_PRESETS[0].key;
  const buttons = [];
  const sync = () => {
    for (const { key, btn } of buttons) {
      const sel = key === activeKey;
      btn.classList.toggle('is-selected', sel);
      btn.setAttribute('aria-checked', sel ? 'true' : 'false');
    }
  };
  for (const preset of TAG_COLOR_PRESETS) {
    const btn = create('button', '', 'tag-swatch-btn');
    btn.type = 'button';
    btn.style.setProperty('--swatch-color', preset.dot);
    btn.title = preset.label;
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-label', preset.label);
    btn.onclick = () => {
      activeKey = preset.key;
      sync();
      onChange(preset.key);
    };
    buttons.push({ key: preset.key, btn });
    wrap.append(btn);
  }
  sync();
  return wrap;
}

function syncTagFilterDropdown() {
  const sel = $('#filter-tag');
  if (!sel) return;
  const tags = getCustomTags();
  const curVal = sel.value;
  const { counts, untagged } = countLeadsByTag(leads, tags);
  sel.replaceChildren();
  sel.append(new Option('All Tags', ''));
  for (const t of tags) {
    sel.append(new Option(`${t.name} (${counts.get(t.id) || 0})`, t.id));
  }
  sel.append(new Option(`Untagged (${untagged})`, '__untagged__'));
  if (curVal && (curVal === '__untagged__' || tags.some(t => t.id === curVal))) {
    sel.value = curVal;
  } else {
    sel.value = '';
  }
}

function openLeadTagPicker(lead) {
  const modal = create('div', '', 'stack');
  const tags = getCustomTags();
  const validIds = new Set(tags.map(t => t.id));
  let selectedIds = new Set(normalizeLeadTagIds(lead.tags, validIds));

  const intro = create('p', `Choose color-coded priority or campaign tags for ${lead.name}.`, 'small');
  const pickerGrid = create('div', '', 'tag-picker-grid');

  const renderChoices = () => {
    pickerGrid.replaceChildren();
    const allTags = getCustomTags();
    if (!allTags.length) {
      pickerGrid.append(create('p', 'No custom tags yet — create one below.', 'small'));
      return;
    }
    for (const tag of allTags) {
      const p = getTagPalette(tag.color);
      const isSel = selectedIds.has(tag.id);
      const opt = create('button', '', `tag-picker-opt${isSel ? ' is-selected' : ''}`);
      opt.type = 'button';
      opt.style.setProperty('--tag-bg', p.bg);
      opt.style.setProperty('--tag-dot', p.dot);
      opt.style.setProperty('--tag-text', p.text);
      const dot = create('span', '', 'lead-tag-dot');
      dot.setAttribute('aria-hidden', 'true');
      opt.append(dot, document.createTextNode(tag.name));
      if (isSel) opt.append(create('span', '✓', 'tag-picker-check'));
      opt.onclick = () => {
        if (selectedIds.has(tag.id)) selectedIds.delete(tag.id);
        else selectedIds.add(tag.id);
        lead.tags = [...selectedIds];
        persist();
        if (location.hash === '#business') renderBusinessPage();
        renderChoices();
      };
      pickerGrid.append(opt);
    }
  };
  renderChoices();

  // Quick inline create tag row
  const quickForm = create('form', '', 'tag-create-card');
  let quickColor = 'blue';
  const quickHead = create('small', 'Quick-create & apply a new tag', 'small');
  const quickRow = create('div', '', 'tag-create-grid');
  const qName = field('Tag label', 'tagName', '', { placeholder: 'e.g. Q2 Outreach', maxLength: 32 });
  const qCat = selectField('Category', 'category', { priority: 'Priority', campaign: 'Campaign', custom: 'Custom' }, 'campaign');
  quickRow.append(qName, qCat);
  const qSwatches = buildColorSwatchPicker(quickColor, c => { quickColor = c; });
  const qAddBtn = button('Create & apply', () => {}, 'btn-soft');
  qAddBtn.type = 'submit';
  quickForm.append(quickHead, quickRow, qSwatches, qAddBtn);
  quickForm.onsubmit = e => {
    e.preventDefault();
    const nm = qName.lastChild.value.trim();
    if (!nm) { qName.lastChild.focus(); return; }
    const existing = getCustomTags().find(t => t.name.toLowerCase() === nm.toLowerCase());
    let targetTag = existing;
    if (!targetTag) {
      const nextList = normalizeCustomTags([
        ...getCustomTags(),
        { id: `tag-${crypto.randomUUID().slice(0, 8)}`, name: nm, color: quickColor, category: qCat.lastChild.value }
      ]);
      settings.customTags = nextList;
      targetTag = nextList.find(t => t.name.toLowerCase() === nm.toLowerCase());
    }
    if (targetTag) {
      selectedIds.add(targetTag.id);
      lead.tags = [...selectedIds];
    }
    qName.lastChild.value = '';
    persist();
    syncTagFilterDropdown();
    if (location.hash === '#business') renderBusinessPage();
    renderChoices();
    report(`Applied tag "${targetTag?.name || nm}" to ${lead.name}.`);
  };

  const foot = create('div', '', 'actions');
  foot.append(
    btnWithIcon('tag', 'Manage all tags', () => openTagManagerModal(), 'btn-soft', 14),
    button('Done', () => dialog.close())
  );
  modal.append(intro, pickerGrid, quickForm, foot);
  show(`Tags · ${lead.name}`, modal);
}

function openTagManagerModal() {
  const modal = create('div', '', 'tag-manager-modal');
  let editingId = '';

  const createCard = create('form', '', 'tag-create-card');
  let newColor = 'emerald';
  const createHead = create('strong', 'Create new tag');
  const createGrid = create('div', '', 'tag-create-grid');
  const nameField = field('Tag name', 'name', '', { placeholder: 'e.g. Hot Priority, Q2 Email', maxLength: 32, required: true });
  const catField = selectField('Category', 'category', { priority: 'Priority', campaign: 'Campaign', custom: 'Custom' }, 'priority');
  createGrid.append(nameField, catField);
  const previewRow = create('div', '', 'actions');
  const renderPreview = () => {
    const label = nameField.lastChild.value.trim() || 'Preview tag';
    previewRow.replaceChildren(
      create('small', 'Preview:', 'small'),
      makeTagChip({ name: label, color: newColor, category: catField.lastChild.value })
    );
  };
  const swatches = buildColorSwatchPicker(newColor, c => { newColor = c; renderPreview(); });
  nameField.lastChild.oninput = renderPreview;
  catField.lastChild.onchange = renderPreview;
  renderPreview();
  const createBtn = btnWithIcon('plus', 'Add Tag', () => {}, '', 14);
  createBtn.type = 'submit';
  const createFeedback = create('small', '', 'small');
  createCard.append(createHead, createGrid, swatches, previewRow, createBtn, createFeedback);

  const listHead = create('div', '', 'agent-history-head');
  const listTitle = create('strong', 'Your tags');
  listHead.append(listTitle);
  const listStack = create('div', '', 'tag-list-stack');

  const renderList = () => {
    const tags = getCustomTags();
    const { counts } = countLeadsByTag(leads, tags);
    listTitle.textContent = `Your tags (${tags.length})`;
    listStack.replaceChildren();
    if (!tags.length) {
      listStack.append(create('p', 'No custom tags created yet. Add one above to start labeling leads.', 'small'));
      return;
    }
    for (const tag of tags) {
      const usageCount = counts.get(tag.id) || 0;
      const row = create('div', '', 'tag-item-row');
      const left = create('div', '', 'tag-item-left');
      left.append(
        makeTagChip(tag),
        create('span', `${usageCount} lead${usageCount === 1 ? '' : 's'} · ${tag.category || 'custom'}`, 'tag-item-meta')
      );
      const right = create('div', '', 'actions');
      const editBtn = button(editingId === tag.id ? 'Close' : 'Edit', () => {
        editingId = editingId === tag.id ? '' : tag.id;
        renderList();
      }, 'btn-soft');
      editBtn.type = 'button';
      const delBtn = button('Delete', () => {
        settings.customTags = getCustomTags().filter(t => t.id !== tag.id);
        for (const lead of leads) {
          if (Array.isArray(lead.tags) && lead.tags.includes(tag.id)) {
            lead.tags = lead.tags.filter(id => id !== tag.id);
          }
        }
        if ($('#filter-tag')?.value === tag.id) $('#filter-tag').value = '';
        if (editingId === tag.id) editingId = '';
        persist();
        syncTagFilterDropdown();
        renderLeads();
        if (location.hash === '#business') renderBusinessPage();
        renderList();
        report(`Deleted tag "${tag.name}".`);
      }, 'danger');
      delBtn.type = 'button';
      right.append(editBtn, delBtn);
      row.append(left, right);

      if (editingId === tag.id) {
        const inline = create('form', '', 'tag-edit-inline');
        let editColor = tag.color;
        const eGrid = create('div', '', 'tag-create-grid');
        const eName = field('Rename tag', 'name', tag.name, { maxLength: 32, required: true });
        const eCat = selectField('Category', 'category', { priority: 'Priority', campaign: 'Campaign', custom: 'Custom' }, tag.category || 'custom');
        eGrid.append(eName, eCat);
        const eSwatches = buildColorSwatchPicker(editColor, c => { editColor = c; });
        const eActs = create('div', '', 'actions');
        const saveBtn = button('Save changes', () => {}, '');
        saveBtn.type = 'submit';
        eActs.append(saveBtn);
        inline.append(eGrid, eSwatches, eActs);
        inline.onsubmit = ev => {
          ev.preventDefault();
          const nextName = eName.lastChild.value.trim();
          if (!nextName) return;
          const dup = getCustomTags().some(t => t.id !== tag.id && t.name.toLowerCase() === nextName.toLowerCase());
          if (dup) { report(`A tag named "${nextName}" already exists.`, true); return; }
          tag.name = nextName;
          tag.color = editColor;
          tag.category = eCat.lastChild.value;
          editingId = '';
          persist();
          syncTagFilterDropdown();
          renderLeads();
          if (location.hash === '#business') renderBusinessPage();
          renderList();
          report(`Updated tag "${tag.name}".`);
        };
        row.append(inline);
      }
      listStack.append(row);
    }
  };

  createCard.onsubmit = e => {
    e.preventDefault();
    const nm = nameField.lastChild.value.trim();
    if (!nm) { createFeedback.textContent = 'Enter a tag name.'; return; }
    if (getCustomTags().some(t => t.name.toLowerCase() === nm.toLowerCase())) {
      createFeedback.textContent = `A tag named "${nm}" already exists.`;
      return;
    }
    if (getCustomTags().length >= 60) {
      createFeedback.textContent = 'Maximum of 60 custom tags reached.';
      return;
    }
    const next = normalizeCustomTags([
      ...getCustomTags(),
      { id: `tag-${crypto.randomUUID().slice(0, 8)}`, name: nm, color: newColor, category: catField.lastChild.value }
    ]);
    settings.customTags = next;
    nameField.lastChild.value = '';
    createFeedback.textContent = '';
    renderPreview();
    persist();
    syncTagFilterDropdown();
    renderLeads();
    renderList();
    report(`Created tag "${nm}".`);
  };

  renderList();
  const foot = create('div', '', 'actions');
  foot.append(button('Done', () => dialog.close()));
  modal.append(createCard, listHead, listStack, foot);
  show('Manage Custom Tags', modal);
}

function clearSmartMatch(rerender = true) {
  smartMatchScoresById = new Map();
  smartMatchQueryLabel = '';
  smartMatchMeta = null;
  leadsPage = 1;
  if (rerender) renderLeads();
}

function buildSimilarLeadQuery(lead = {}) {
  const parts = [];
  if (lead.industry) parts.push(`${lead.industry} business`);
  if (lead.platform && lead.platform !== 'Custom / Website') parts.push(`using ${lead.platform}`);
  if (lead.city) parts.push(`near ${lead.city}`);
  if (lead.aboutSummary || lead.about) {
    parts.push(String(lead.aboutSummary || lead.about).replace(/\s+/g, ' ').trim().slice(0, 180));
  }
  return parts.join(', ') || lead.name || '';
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });
}

function openSmartMatchModal(prefillQuery = '') {
  if (!leads.length) {
    report('Save at least one business lead before running Smart Match.', true);
    return;
  }

  let imageDataUrl = '';
  let imageName = '';
  let audioDataUrl = '';
  let audioName = '';

  const modal = create('div', '', 'smart-match-modal');
  const intro = create(
    'p',
    'Describe your ideal lead in plain English, or attach a reference image or audio clip to rank saved businesses by semantic similarity.',
    'small muted'
  );

  const queryLabel = create('label', 'What kind of business are you looking for?', 'smart-match-label');
  const queryInput = create('textarea', '', 'smart-match-textarea');
  queryInput.rows = 3;
  queryInput.maxLength = 1000;
  queryInput.placeholder = 'e.g., Shopify skincare brands with slow mobile sites that could use CRO or redesign help';
  queryInput.value = prefillQuery || (smartMatchQueryLabel && !smartMatchQueryLabel.includes('attachment') ? smartMatchQueryLabel : '');
  queryLabel.append(queryInput);

  const mediaGrid = create('div', '', 'smart-match-media-grid');

  // Image attachment picker
  const imgCard = create('div', '', 'smart-match-media-card');
  const imgHead = create('div', '', 'smart-match-media-head');
  imgHead.append(iconEl('image', 15), create('strong', 'Reference image (optional)'));
  const imgHint = create('small', 'PNG, JPG, WebP, or GIF up to 4 MB', 'muted');
  const imgInput = create('input');
  imgInput.type = 'file';
  imgInput.accept = 'image/png,image/jpeg,image/webp,image/gif';
  imgInput.hidden = true;
  const imgPreview = create('div', '', 'smart-match-media-preview');
  imgPreview.hidden = true;
  const imgPickBtn = btnWithIcon('image', 'Choose image', () => imgInput.click(), 'btn-soft');
  const syncImgPreview = () => {
    if (!imageDataUrl) {
      imgPreview.hidden = true;
      imgPreview.replaceChildren();
      imgPickBtn.hidden = false;
      return;
    }
    imgPickBtn.hidden = true;
    imgPreview.hidden = false;
    const thumb = create('img', '', 'smart-match-img-thumb');
    thumb.src = imageDataUrl;
    thumb.alt = imageName || 'Reference image';
    const meta = create('span', imageName || 'Attached image', 'smart-match-file-name');
    const rm = create('button', '', 'lead-icon-btn danger');
    rm.type = 'button';
    rm.title = 'Remove image';
    rm.setAttribute('aria-label', 'Remove image');
    rm.append(iconEl('x', 13));
    rm.onclick = () => {
      imageDataUrl = '';
      imageName = '';
      imgInput.value = '';
      syncImgPreview();
    };
    imgPreview.replaceChildren(thumb, meta, rm);
  };
  imgInput.onchange = async () => {
    const file = imgInput.files?.[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      errBox.textContent = 'Reference image must be under 4 MB.';
      errBox.hidden = false;
      imgInput.value = '';
      return;
    }
    try {
      imageDataUrl = await readFileAsDataUrl(file);
      imageName = file.name;
      errBox.hidden = true;
      syncImgPreview();
    } catch (err) {
      errBox.textContent = err.message;
      errBox.hidden = false;
    }
  };
  imgCard.append(imgHead, imgHint, imgPickBtn, imgPreview, imgInput);

  // Audio attachment picker
  const audCard = create('div', '', 'smart-match-media-card');
  const audHead = create('div', '', 'smart-match-media-head');
  audHead.append(iconEl('mic', 15), create('strong', 'Reference audio (optional)'));
  const audHint = create('small', 'MP3, WAV, OGG, WebM, or M4A up to 4 MB', 'muted');
  const audInput = create('input');
  audInput.type = 'file';
  audInput.accept = 'audio/mpeg,audio/mp3,audio/wav,audio/ogg,audio/webm,audio/mp4,audio/m4a';
  audInput.hidden = true;
  const audPreview = create('div', '', 'smart-match-media-preview');
  audPreview.hidden = true;
  const audPickBtn = btnWithIcon('mic', 'Choose audio', () => audInput.click(), 'btn-soft');
  const syncAudPreview = () => {
    if (!audioDataUrl) {
      audPreview.hidden = true;
      audPreview.replaceChildren();
      audPickBtn.hidden = false;
      return;
    }
    audPickBtn.hidden = true;
    audPreview.hidden = false;
    const meta = create('span', audioName || 'Attached audio', 'smart-match-file-name');
    const rm = create('button', '', 'lead-icon-btn danger');
    rm.type = 'button';
    rm.title = 'Remove audio';
    rm.setAttribute('aria-label', 'Remove audio');
    rm.append(iconEl('x', 13));
    rm.onclick = () => {
      audioDataUrl = '';
      audioName = '';
      audInput.value = '';
      syncAudPreview();
    };
    audPreview.replaceChildren(iconEl('mic', 14), meta, rm);
  };
  audInput.onchange = async () => {
    const file = audInput.files?.[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      errBox.textContent = 'Reference audio clip must be under 4 MB.';
      errBox.hidden = false;
      audInput.value = '';
      return;
    }
    try {
      audioDataUrl = await readFileAsDataUrl(file);
      audioName = file.name;
      errBox.hidden = true;
      syncAudPreview();
    } catch (err) {
      errBox.textContent = err.message;
      errBox.hidden = false;
    }
  };
  audCard.append(audHead, audHint, audPickBtn, audPreview, audInput);
  mediaGrid.append(imgCard, audCard);

  const hasActiveSubset = Boolean(
    selectedLeadFolder ||
    $('#filter-query')?.value ||
    $('#filter-status')?.value ||
    $('#filter-opportunity')?.value ||
    $('#filter-platform')?.value ||
    $('#filter-tag')?.value
  );
  const scopeLabel = create('label', '', 'smart-match-scope');
  const scopeCheck = create('input');
  scopeCheck.type = 'checkbox';
  scopeCheck.checked = hasActiveSubset;
  const scopedLeads = () => getFilteredLeadsWithoutSmartMatch();
  scopeLabel.append(
    scopeCheck,
    document.createTextNode(hasActiveSubset
      ? `Only search currently filtered leads (${scopedLeads().length} of ${leads.length})`
      : `Limit to current folder/filter (${leads.length} saved leads)`)
  );

  const errBox = create('div', '', 'smart-match-error');
  errBox.hidden = true;

  const foot = create('div', '', 'smart-match-footer');
  const cancelBtn = button('Cancel', () => dialog.close(), 'btn-soft');
  const clearBtn = smartMatchScoresById.size
    ? button('Clear current match', () => { clearSmartMatch(); dialog.close(); }, 'danger')
    : null;
  const runBtn = btnWithIcon('sparkles', 'Run Smart Match', async () => {
    const query = queryInput.value.trim();
    if (!query && !imageDataUrl && !audioDataUrl) {
      errBox.textContent = 'Enter a description, or attach an image or audio clip to match leads.';
      errBox.hidden = false;
      return;
    }
    errBox.hidden = true;
    runBtn.disabled = true;
    runBtn.replaceChildren(iconEl('sparkles', 15), document.createTextNode('Matching…'));
    try {
      const targetPool = scopeCheck.checked ? scopedLeads() : leads;
      const leadIds = targetPool.map(l => l.id).filter(Boolean);
      const data = await api('/api/leads/semantic-match', {
        query,
        imageDataUrl,
        audioDataUrl,
        leadIds,
        topK: 80
      });
      const matches = Array.isArray(data?.matches) ? data.matches : [];
      smartMatchScoresById = new Map(matches.map(m => [String(m.id), m]));
      const labelParts = [];
      if (query) labelParts.push(query.length > 52 ? `${query.slice(0, 52)}…` : query);
      if (imageDataUrl) labelParts.push('image attachment');
      if (audioDataUrl) labelParts.push('audio attachment');
      smartMatchQueryLabel = labelParts.join(' + ') || 'Smart Match';
      const modelId = data?.model || 'gemini-embedding-2';
      const inferredProvider = data?.provider || (String(modelId).startsWith('local:') ? 'local' : (String(modelId).startsWith('hf:') ? 'huggingface' : 'gemini'));
      smartMatchMeta = {
        provider: inferredProvider,
        model: modelId,
        totalCompared: Number(data?.totalCompared) || matches.length,
        cachedCount: Number(data?.cachedCount) || 0,
        latencyMs: Number(data?.latencyMs) || 0,
        fallbackUsed: Boolean(data?.fallbackUsed),
        creditsUsed: inferredProvider === 'local' ? 0 : null
      };
      const engineLabel = inferredProvider === 'local'
        ? 'Local AI · 0 Credits'
        : (inferredProvider === 'huggingface' ? 'Hugging Face' : 'Gemini');
      leadsPage = 1;
      dialog.close();
      renderLeads();
      report(`Ranked ${matches.length} lead${matches.length === 1 ? '' : 's'} with ${engineLabel}${smartMatchMeta.latencyMs ? ` in ${smartMatchMeta.latencyMs}ms` : ''} (${smartMatchMeta.totalCompared} compared).`);
    } catch (err) {
      errBox.textContent = err.message || 'Smart Match failed.';
      errBox.hidden = false;
      report(err.message || 'Smart Match failed.', true);
    } finally {
      runBtn.disabled = false;
      runBtn.replaceChildren(iconEl('sparkles', 15), document.createTextNode('Run Smart Match'));
    }
  });
  if (clearBtn) foot.append(clearBtn);
  const footRight = create('div', '', 'actions');
  footRight.append(cancelBtn, runBtn);
  foot.append(footRight);

  modal.append(intro, queryLabel, mediaGrid, scopeLabel, errBox, foot);
  show('Smart Search & Match', modal);
  requestAnimationFrame(() => queryInput.focus());
}

function getFilteredLeadsWithoutSmartMatch() {
  const query = norm($('#filter-query')?.value || $('#global-search')?.value);
  const statusFilter = $('#filter-status')?.value || '';
  const oppFilter = $('#filter-opportunity')?.value || '';
  const platformFilter = $('#filter-platform')?.value || '';
  const tagFilter = $('#filter-tag')?.value || '';
  const tags = getCustomTags();

  return leads.filter(lead => {
    const folderLabel = (lead.folder || '').trim() || 'General / Manual';
    if (selectedLeadFolder && folderLabel !== selectedLeadFolder) return false;
    const status = leadStatus(lead);
    if (statusFilter && status !== statusFilter) return false;
    if (!matchesOpportunityFilter(lead, oppFilter)) return false;
    if (platformFilter && (lead.platform || '') !== platformFilter) return false;
    if (tagFilter && !matchesTagFilter(lead, tagFilter, tags)) return false;
    if (!query) return true;
    const haystack = [lead.name, lead.industry, lead.city, lead.email, lead.phone, lead.address, lead.about, lead.platform, lead.folder, buildTagSearchText(lead, tags)]
      .map(norm)
      .join(' ');
    return haystack.includes(query);
  });
}

function getFilteredLeads() {
  const sortOrder = $('#filter-sort')?.value || 'recent';
  let filtered = getFilteredLeadsWithoutSmartMatch();

  if (smartMatchScoresById.size > 0) {
    filtered = filtered
      .filter(lead => smartMatchScoresById.has(String(lead.id)))
      .sort((a, b) => (smartMatchScoresById.get(String(b.id))?.similarity ?? -1) - (smartMatchScoresById.get(String(a.id))?.similarity ?? -1));
    return filtered;
  }

  if (sortOrder === 'name') {
    filtered.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  } else if (sortOrder === 'ai-score') {
    filtered.sort((a, b) => scoreLead(b, settings, getUserTierLevel()).score - scoreLead(a, settings, getUserTierLevel()).score);
  } else if (sortOrder === 'intent-surge') {
    filtered.sort((a, b) => computeIntentSignals(b).surgeScore - computeIntentSignals(a).surgeScore);
  } else if (sortOrder === 'worst-rank') {
    filtered.sort((a, b) => (Number(b.searchRank) || 0) - (Number(a.searchRank) || 0));
  } else if (sortOrder === 'worst-audit') {
    filtered.sort((a, b) => getLeadPerformanceScore(a) - getLeadPerformanceScore(b));
  } else if (sortOrder === 'due') {
    filtered.sort((a, b) => {
      if (!a.due && !b.due) return 0;
      if (!a.due) return 1;
      if (!b.due) return -1;
      return a.due.localeCompare(b.due);
    });
  }
  return filtered;
}

function deleteLead(lead) {
  const idx = leads.findIndex(item => item.id === lead.id);
  if (idx === -1) return;
  leads.splice(idx, 1);
  if (activeBusinessId === lead.id) {
    activeBusinessId = leads[idx]?.id || leads[idx - 1]?.id || null;
    if (!activeBusinessId && location.hash === '#business') location.hash = '#leads';
  }
  persist();
  if (results.length) renderResults();
  report(`Removed ${lead.name} from saved leads.`);
}

function renderLeads() {
  const missingWithWebsite = leads.filter(lead => !lead.email && lead.website).length;
  const enrichAllBtn = $('#enrich-all');
  if (enrichAllBtn) {
    enrichAllBtn.disabled = enrichingAll || missingWithWebsite === 0;
    enrichAllBtn.textContent = enrichingAll
      ? 'Finding emails…'
      : missingWithWebsite
        ? `Find missing emails (${missingWithWebsite})`
        : 'Find missing emails';
  }
  const exportBtn = $('#export');
  if (exportBtn) exportBtn.disabled = leads.length === 0;
  syncTagFilterDropdown();

  const kpiGrid = $('#leads-kpi-grid');
  if (kpiGrid) {
    const withEmail = leads.filter(l => l.email).length;
    const replyVerified = leads.filter(l => l.email && l.emailStatus === 'verified_active' && l.classification !== 'bounced' && l.classification !== 'unsubscribe').length;
    const inPipeline = leads.filter(l => (l.threads?.length || 0) > 0 || l.replied).length;
    const makeKpi = (icoName, val, lbl, amber = false) => {
      const card = create('article', '', 'surface kpi-card');
      const ico = create('div', '', 'kpi-ico' + (amber ? ' amber' : ''));
      ico.append(iconEl(icoName, 20));
      card.append(ico, create('strong', String(val)), create('small', lbl));
      return card;
    };
    kpiGrid.replaceChildren(
      makeKpi('users', leads.length, 'Total Saved'),
      makeKpi('mail', withEmail, 'With Email'),
      makeKpi('star', replyVerified, 'Reply Verified', true),
      makeKpi('folder', inPipeline, 'In Pipeline')
    );
  }

  // Render Saved Search Folders bar (compact single-row rail + searchable popover for 100+ folders)
  const foldersEl = $('#leads-folders');
  if (foldersEl) {
    const folderMap = new Map();
    for (const l of leads) {
      const fName = (l.folder || '').trim() || 'General / Manual';
      const entry = folderMap.get(fName) || { name: fName, count: 0, latest: 0, emails: 0, contacted: 0 };
      entry.count++;
      if (l.email) entry.emails++;
      if (l.threads?.length || l.replied) entry.contacted++;
      entry.latest = Math.max(entry.latest, Number(l.savedAt) || 0);
      folderMap.set(fName, entry);
    }
    const baseList = [...folderMap.values()].sort((a, b) => b.latest - a.latest);
    const unlockedNames = new Set(baseList.slice(0, 1).map(f => f.name));
    const sortFolders = list => {
      if (folderSortMode === 'count') return [...list].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
      if (folderSortMode === 'alpha') return [...list].sort((a, b) => a.name.localeCompare(b.name));
      return list;
    };
    const folderList = sortFolders(baseList);
    if (selectedLeadFolder && !folderMap.has(selectedLeadFolder)) selectedLeadFolder = '';

    if (folderList.length > 0) {
      foldersEl.hidden = false;

      const selectFolder = fName => {
        const isLockedFolder = Boolean(fName) && !unlockedNames.has(fName) && getUserTierLevel() < 2;
        if (isLockedFolder && !requireTier(2, 'Unlimited Search Folders', 'Organize every industry and city search into unlimited dedicated folders on Silver (Starter) and above.')) {
          return;
        }
        selectedLeadFolder = fName;
        folderPopoverOpen = false;
        leadsPage = 1;
        renderLeads();
      };

      const allChip = create('button', '', 'folder-chip folder-chip-all' + (!selectedLeadFolder ? ' active' : ''));
      allChip.type = 'button';
      allChip.title = `Show all ${leads.length} saved leads`;
      allChip.append(iconEl('folder', 13), create('span', 'All Leads', 'folder-name'), create('span', String(leads.length), 'folder-cnt'));
      allChip.onclick = () => selectFolder('');

      const railWrap = create('div', '', 'folders-rail-wrap');
      const prevBtn = create('button', '', 'folders-scroll-btn');
      prevBtn.type = 'button';
      prevBtn.setAttribute('aria-label', 'Scroll folders left');
      prevBtn.title = 'Scroll folders left';
      prevBtn.append(iconEl('chevronLeft', 14));

      const fGrid = create('div', '', 'folders-grid');
      fGrid.setAttribute('role', 'tablist');
      fGrid.setAttribute('aria-label', 'Saved search folders');

      const nextBtn = create('button', '', 'folders-scroll-btn');
      nextBtn.type = 'button';
      nextBtn.setAttribute('aria-label', 'Scroll folders right');
      nextBtn.title = 'Scroll folders right';
      nextBtn.append(iconEl('chevronRight', 14));

      const quickBar = create('div', '', 'folders-topbar');
      const quickSearchWrap = create('div', '', 'folders-quick-search');
      quickSearchWrap.append(iconEl('search', 13));
      const quickSearchIn = document.createElement('input');
      quickSearchIn.type = 'search';
      quickSearchIn.placeholder = `Quick search ${folderList.length} saved folders…`;
      quickSearchIn.setAttribute('aria-label', 'Quick search saved folders');
      quickSearchIn.value = folderSearchQuery;
      const quickClearBtn = create('button', '×', 'folders-quick-clear');
      quickClearBtn.type = 'button';
      quickClearBtn.setAttribute('aria-label', 'Clear folder search');
      quickClearBtn.title = 'Clear search';
      quickClearBtn.hidden = !folderSearchQuery;
      quickSearchWrap.append(quickSearchIn, quickClearBtn);
      const quickMeta = create('span', '', 'folders-quick-meta');
      quickBar.append(quickSearchWrap, quickMeta);

      const chipEls = [];
      let activeChipEl = null;
      folderList.forEach(f => {
        const isLockedFolder = !unlockedNames.has(f.name) && getUserTierLevel() < 2;
        const isActive = selectedLeadFolder === f.name;
        const chip = create('button', '', 'folder-chip' + (isActive ? ' active' : ''));
        chip.type = 'button';
        chip.setAttribute('role', 'tab');
        chip.setAttribute('aria-selected', isActive ? 'true' : 'false');
        chip.dataset.folderName = f.name.toLowerCase();
        chip.title = `${f.name} (${f.count} lead${f.count === 1 ? '' : 's'})`;
        const folderName = create('span', f.name, 'folder-name');
        const folderMeta = create('span', isLockedFolder ? 'Starter plan required' : f.count + ' saved · ' + f.emails + ' with email', 'folder-card-meta');
        const folderCopy = create('span', '', 'folder-card-copy');
        folderCopy.append(folderName, folderMeta);
        chip.append(iconEl(isLockedFolder ? 'lock' : 'folder', 17), folderCopy);
        chip.onclick = () => selectFolder(f.name);
        if (isActive) activeChipEl = chip;
        chipEls.push(chip);
        fGrid.append(chip);
      });
      const railEmptyEl = create('span', 'No matching folders.', 'folders-rail-empty');
      railEmptyEl.hidden = true;
      fGrid.append(railEmptyEl);

      const syncRailArrows = () => {
        const maxScroll = Math.max(0, fGrid.scrollWidth - fGrid.clientWidth);
        const canScroll = maxScroll > 4;
        prevBtn.hidden = !canScroll;
        nextBtn.hidden = !canScroll;
        prevBtn.disabled = fGrid.scrollLeft <= 2;
        nextBtn.disabled = fGrid.scrollLeft >= maxScroll - 2;
      };
      const applyQuickFilter = () => {
        const q = folderSearchQuery.trim().toLowerCase();
        let shown = 0;
        for (const chip of chipEls) {
          const match = !q || chip.dataset.folderName.includes(q);
          chip.hidden = !match;
          if (match) shown++;
        }
        railEmptyEl.hidden = shown > 0 || !q;
        quickClearBtn.hidden = !folderSearchQuery;
        quickMeta.textContent = q
          ? `${shown} of ${folderList.length} folders`
          : `${folderList.length} folder${folderList.length === 1 ? '' : 's'}`;
        requestAnimationFrame(syncRailArrows);
      };
      prevBtn.onclick = () => { fGrid.scrollBy({ left: -240, behavior: 'smooth' }); };
      nextBtn.onclick = () => { fGrid.scrollBy({ left: 240, behavior: 'smooth' }); };
      fGrid.addEventListener('scroll', syncRailArrows, { passive: true });
      railWrap.append(prevBtn, fGrid, nextBtn);

      // Right-side compact controls: Searchable Browse Popover + Research Folder
      const actionsWrap = create('div', '', 'folders-actions');
      const browseWrap = create('div', '', 'folder-browse-wrap');
      const browseBtn = create('button', '', 'folder-browse-btn');
      browseBtn.type = 'button';
      browseBtn.setAttribute('aria-haspopup', 'listbox');
      browseBtn.setAttribute('aria-expanded', folderPopoverOpen ? 'true' : 'false');
      browseBtn.title = `Browse & search all ${folderList.length} folders`;
      const caret = create('span', '▾', 'folder-caret');
      caret.setAttribute('aria-hidden', 'true');
      browseBtn.append(iconEl('search', 13), create('span', `Folders (${folderList.length})`), caret);

      const popover = create('div', '', 'folder-popover');
      popover.hidden = !folderPopoverOpen;
      popover.setAttribute('role', 'region');
      popover.setAttribute('aria-label', 'Search saved folders');

      const searchWrap = create('div', '', 'folder-popover-search');
      searchWrap.append(iconEl('search', 13));
      const searchIn = document.createElement('input');
      searchIn.type = 'search';
      searchIn.placeholder = `Filter ${folderList.length} saved folders…`;
      searchIn.setAttribute('aria-label', 'Filter saved folders');
      searchIn.value = folderSearchQuery;
      searchWrap.append(searchIn);

      const metaRow = create('div', '', 'folder-popover-meta');
      const metaCount = create('span', '');
      const sortSel = document.createElement('select');
      sortSel.className = 'folder-sort-select';
      sortSel.setAttribute('aria-label', 'Sort folders');
      sortSel.append(
        new Option('Sort: Latest', 'recent'),
        new Option('Sort: Most leads', 'count'),
        new Option('Sort: A–Z', 'alpha')
      );
      sortSel.value = folderSortMode;
      metaRow.append(metaCount, sortSel);

      const listEl = create('div', '', 'folder-popover-list');
      listEl.setAttribute('role', 'listbox');

      const renderPopoverList = () => {
        const q = folderSearchQuery.trim().toLowerCase();
        const ordered = sortFolders(baseList);
        const matches = q ? ordered.filter(f => f.name.toLowerCase().includes(q)) : ordered;
        metaCount.textContent = q
          ? `${matches.length} of ${ordered.length} folders`
          : `${ordered.length} folder${ordered.length === 1 ? '' : 's'} total`;
        listEl.replaceChildren();

        if (!q || 'all leads'.includes(q)) {
          const allRow = create('button', '', 'folder-popover-item' + (!selectedLeadFolder ? ' active' : ''));
          allRow.type = 'button';
          allRow.setAttribute('role', 'option');
          allRow.setAttribute('aria-selected', !selectedLeadFolder ? 'true' : 'false');
          const allLeft = create('div', '', 'folder-popover-item-left');
          allLeft.append(iconEl('folder', 14), create('span', 'All Leads', 'folder-popover-item-name'));
          const allRight = create('div', '', 'folder-popover-item-right');
          if (!selectedLeadFolder) allRight.append(iconEl('check', 13));
          allRight.append(create('span', String(leads.length), 'folder-popover-cnt'));
          allRow.append(allLeft, allRight);
          allRow.onclick = () => selectFolder('');
          listEl.append(allRow);
        }

        if (!matches.length) {
          listEl.append(create('div', `No folders match "${folderSearchQuery.trim()}".`, 'folder-popover-empty'));
          return;
        }
        for (const f of matches) {
          const isLockedFolder = !unlockedNames.has(f.name) && getUserTierLevel() < 2;
          const isActive = selectedLeadFolder === f.name;
          const item = create('button', '', 'folder-popover-item' + (isActive ? ' active' : ''));
          item.type = 'button';
          item.setAttribute('role', 'option');
          item.setAttribute('aria-selected', isActive ? 'true' : 'false');
          item.title = f.name;
          const left = create('div', '', 'folder-popover-item-left');
          left.append(iconEl(isLockedFolder ? 'lock' : 'folder', 14), create('span', f.name, 'folder-popover-item-name'));
          const right = create('div', '', 'folder-popover-item-right');
          if (isActive) right.append(iconEl('check', 13));
          right.append(create('span', String(f.count), 'folder-popover-cnt'));
          item.append(left, right);
          item.onclick = () => selectFolder(f.name);
          listEl.append(item);
        }
      };

      quickSearchIn.oninput = () => {
        folderSearchQuery = quickSearchIn.value;
        searchIn.value = folderSearchQuery;
        applyQuickFilter();
        renderPopoverList();
      };
      quickClearBtn.onclick = () => {
        folderSearchQuery = '';
        quickSearchIn.value = '';
        searchIn.value = '';
        applyQuickFilter();
        renderPopoverList();
        quickSearchIn.focus();
      };
      searchIn.oninput = () => {
        folderSearchQuery = searchIn.value;
        quickSearchIn.value = folderSearchQuery;
        applyQuickFilter();
        renderPopoverList();
      };
      sortSel.onchange = () => {
        folderSortMode = sortSel.value;
        renderPopoverList();
        renderLeads();
      };

      browseBtn.onclick = e => {
        e.stopPropagation();
        folderPopoverOpen = !folderPopoverOpen;
        popover.hidden = !folderPopoverOpen;
        browseBtn.setAttribute('aria-expanded', String(folderPopoverOpen));
        if (folderPopoverOpen) {
          renderPopoverList();
          setTimeout(() => searchIn.focus(), 20);
        }
      };
      popover.onclick = e => e.stopPropagation();
      if (!folderPopoverDocBound) {
        folderPopoverDocBound = true;
        document.addEventListener('click', e => {
          if (!folderPopoverOpen) return;
          if (!e.target?.closest?.('.folder-browse-wrap')) {
            folderPopoverOpen = false;
            const openPop = document.querySelector('#leads-folders .folder-popover');
            const openBtn = document.querySelector('#leads-folders .folder-browse-btn');
            if (openPop) openPop.hidden = true;
            if (openBtn) openBtn.setAttribute('aria-expanded', 'false');
          }
        });
        window.addEventListener('keydown', e => {
          if (e.key === 'Escape' && folderPopoverOpen) {
            folderPopoverOpen = false;
            const openPop = document.querySelector('#leads-folders .folder-popover');
            const openBtn = document.querySelector('#leads-folders .folder-browse-btn');
            if (openPop) openPop.hidden = true;
            if (openBtn) {
              openBtn.setAttribute('aria-expanded', 'false');
              openBtn.focus();
            }
          }
        });
        window.addEventListener('resize', () => {
          const grid = document.querySelector('#leads-folders .folders-grid');
          const btns = document.querySelectorAll('#leads-folders .folders-scroll-btn');
          if (!grid || btns.length < 2) return;
          const maxScroll = Math.max(0, grid.scrollWidth - grid.clientWidth);
          const canScroll = maxScroll > 4;
          btns[0].hidden = !canScroll;
          btns[1].hidden = !canScroll;
          btns[0].disabled = grid.scrollLeft <= 2;
          btns[1].disabled = grid.scrollLeft >= maxScroll - 2;
        });
      }

      renderPopoverList();
      popover.append(searchWrap, metaRow, listEl);
      browseWrap.append(browseBtn, popover);

      actionsWrap.append(browseWrap);
      const railRow = create('div', '', 'folders-row');
      railRow.append(allChip, railWrap, actionsWrap);
      const folderHeader = create('div', '', 'folder-workspace-head');
      folderHeader.append(create('h2', 'Saved folders'), create('small','Choose a niche or search to view its businesses.'));
      foldersEl.replaceChildren(folderHeader, quickBar, railRow);
      if (selectedLeadFolder) {
        const f = folderMap.get(selectedLeadFolder);
        const scope = create('div', '', 'folder-scope');
        const name = create('div');
        name.append(create('strong', f.name), create('small', f.count + ' businesses in this folder'));
        const facts=create('div','', 'folder-scope-facts');
        facts.append(create('span', f.emails+' with email'),create('span', f.contacted+' contacted'));
        scope.append(name, facts);
        foldersEl.append(scope);
      }
      applyQuickFilter();

      requestAnimationFrame(() => {
        if (activeChipEl && !activeChipEl.hidden && activeChipEl.scrollIntoView) {
          activeChipEl.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'center' });
        }
        syncRailArrows();
      });
    } else {
      foldersEl.hidden = true;
    }
  }

  // Render Mobile Quick Opportunity Filter Pills (Scrollable left/right with ‹ / › arrows)
  const mobOppEl = $('#leads-mob-opp-pills');
  if (mobOppEl) {
    const curOpp = $('#filter-opportunity')?.value || '';
    const { persona, addedTools } = getCurrentPersonaState();
    const pillsDef = [
      ['', 'All Leads'],
      ['persona-match', `Best for ${persona.label}${addedTools.length ? ` (+${addedTools.length})` : ''}`],
      ['bad-rank', 'Rank #11+'],
      ['bad-performance', 'Audit <75'],
      ['no-website', 'No Website'],
      ['no-socials', 'No Socials']
    ];
    const leftBtn = create('button', '', 'tabs-scroll-btn');
    leftBtn.type = 'button';
    leftBtn.setAttribute('aria-label', 'Scroll opportunity filters left');
    leftBtn.append(iconEl('chevronLeft', 15));

    const track = create('div', '', 'mob-opp-track');
    track.setAttribute('role', 'tablist');

    const rightBtn = create('button', '', 'tabs-scroll-btn');
    rightBtn.type = 'button';
    rightBtn.setAttribute('aria-label', 'Scroll opportunity filters right');
    rightBtn.append(iconEl('chevronRight', 15));

    let activePillEl = null;
    pillsDef.forEach(([val, lbl]) => {
      const isAct = curOpp === val;
      const b = create('button', lbl, 'mob-opp-pill' + (isAct ? ' active' : ''));
      b.type = 'button';
      b.onclick = () => {
        if (val && !requireTier(2, 'Bad Ranking & Website Performance Filters', 'Filter saved leads by Rank #11+, Audit <75, missing website, or no social presence on Silver (Starter) and above.')) {
          return;
        }
        if ($('#filter-opportunity')) $('#filter-opportunity').value = val;
        leadsPage = 1;
        renderLeads();
      };
      if (isAct) activePillEl = b;
      track.append(b);
    });

    const syncOppArrows = () => {
      const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
      leftBtn.disabled = track.scrollLeft <= 2;
      rightBtn.disabled = track.scrollLeft >= maxScroll - 2;
      leftBtn.style.opacity = leftBtn.disabled ? '0.35' : '1';
      rightBtn.style.opacity = rightBtn.disabled ? '0.35' : '1';
    };
    leftBtn.onclick = () => { track.scrollBy({ left: -170, behavior: 'smooth' }); };
    rightBtn.onclick = () => { track.scrollBy({ left: 170, behavior: 'smooth' }); };
    track.addEventListener('scroll', syncOppArrows, { passive: true });
    track.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        track.scrollLeft += e.deltaY;
      }
    }, { passive: false });

    mobOppEl.replaceChildren(leftBtn, track, rightBtn);
    requestAnimationFrame(() => {
      if (activePillEl && curOpp) {
        activePillEl.scrollIntoView({ behavior: 'auto', inline: 'center', block: 'nearest' });
      }
      syncOppArrows();
    });
  }

  const filtered = getFilteredLeads();
  const summary = $('#lead-summary');
  if (summary) {
    if (!leads.length) {
      summary.textContent = 'No saved leads yet.';
    } else if (smartMatchScoresById.size > 0) {
      const metaBar = create('div', '', 'table-meta-bar smart-match-bar');
      const label = create('div', '', 'smart-match-summary-text');
      const engineProvider = smartMatchMeta?.provider || (String(smartMatchMeta?.model || '').startsWith('local:') ? 'local' : (String(smartMatchMeta?.model || '').startsWith('hf:') ? 'huggingface' : 'gemini'));
      const engineText = engineProvider === 'local'
        ? 'Local AI · 0 Credits'
        : (engineProvider === 'huggingface' ? 'Hugging Face' : 'Gemini');
      const detailParts = [`“${smartMatchQueryLabel}”`, `${filtered.length} ranked match${filtered.length === 1 ? '' : 'es'}`];
      if (smartMatchMeta?.latencyMs) detailParts.push(`${smartMatchMeta.latencyMs}ms`);
      if (smartMatchMeta?.cachedCount > 0) detailParts.push(`${smartMatchMeta.cachedCount} cached`);
      label.append(
        create('span', 'Smart Match', 'pill smart-match-badge'),
        create('span', engineText, engineProvider === 'local' ? 'pill' : 'pill neutral'),
        create('span', detailParts.join(' · '))
      );
      if (smartMatchMeta?.fallbackUsed) {
        label.append(create('span', 'Fallback used', 'pill warn'));
      }
      const metaActs = create('div', '', 'actions');
      metaActs.append(
        btnWithIcon('sparkles', 'Refine Match', () => openSmartMatchModal(), 'btn-soft', 14),
        button('Clear Match', () => clearSmartMatch(), true)
      );
      metaBar.append(label, metaActs);
      summary.replaceChildren(metaBar);
    } else if (selectedLeadFolder) {
      const metaBar = create('div', '', 'table-meta-bar');
      metaBar.append(create('span', `Folder “${selectedLeadFolder}” · ${filtered.length} lead${filtered.length === 1 ? '' : 's'} — select a business to open its full dossier.`));
      const metaActs = create('div', '', 'actions');
      metaActs.append(
        btnWithIcon('sparkles', 'Research folder', () => openFolderResearchModal(selectedLeadFolder), '', 14),
        button('All Folders', () => { selectedLeadFolder = ''; leadsPage = 1; renderLeads(); }, true),
        button('Delete Folder', () => {
          const toDelete = selectedLeadFolder;
          const count = leads.filter(l => ((l.folder || '').trim() || 'General / Manual') === toDelete).length;
          if (!window.confirm('Delete the folder and its ' + count + ' saved businesses? This removes the lead records, not just the folder label.')) return;
          const before = leads.length;
          leads = leads.filter(l => ((l.folder || '').trim() || 'General / Manual') !== toDelete);
          const removed = before - leads.length;
          selectedLeadFolder = '';
          leadsPage = 1;
          persist();
          report(`Deleted folder "${toDelete}" (${removed} lead${removed === 1 ? '' : 's'} removed).`);
        }, 'danger')
      );
      metaBar.append(metaActs);
      summary.replaceChildren(metaBar);
    } else {
      const metaBar = create('div', '', 'table-meta-bar');
      metaBar.append(create('span', `Showing ${filtered.length} of ${leads.length} saved lead${leads.length === 1 ? '' : 's'} — select any business to open its dossier.`));
      summary.replaceChildren(metaBar);
    }
  }

  const leadsPaginationEl = $('#leads-pagination');
  if (!filtered.length) {
    if (leadsPaginationEl) leadsPaginationEl.hidden = true;
    $('#lead-list').replaceChildren(empty('bookmark', leads.length ? 'No matching leads' : 'No leads yet',
      leads.length ? 'Try clearing or changing your search, tags, or status filters.' : 'Save a business from Find Businesses or add a contact manually.'));
    return;
  }

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  if (leadsPage > totalPages) leadsPage = totalPages;
  if (leadsPage < 1) leadsPage = 1;
  const pageLeads = filtered.slice((leadsPage - 1) * pageSize, leadsPage * pageSize);

  const listEl = create('div', '', 'leads-clean-list');

  for (const lead of pageLeads) {
    const status = leadStatus(lead);
    const { activeModules } = getCurrentPersonaState();
    const sig = lead.signals || {};
    const perfScore = lead.website ? getLeadPerformanceScore(lead) : null;
    const scoreClass = perfScore !== null ? (perfScore < 60 ? 'pill warn' : perfScore < 78 ? 'pill wait' : 'pill') : '';
    const matchInfo = smartMatchScoresById.get(String(lead.id));

    const row = create('article', '', 'lead-row-card' + (matchInfo ? ' is-matched' : ''));
    row.onclick = e => { if (!e.target.closest('button, a, summary, details, input, select')) openBusinessPage(lead); };

    // Column 1: Business identity, contact metadata, folder, and custom tags
    const mainCol = create('div', '', 'lead-row-main');
    const bizText = create('div', '', 'lead-row-identity');
    const nameLine = create('div', '', 'lead-row-title-line');
    const nameButton = create('button', lead.name, 'lead-row-name lead-name-button');
    nameButton.type = 'button';
    nameButton.setAttribute('aria-label', 'Open dossier for ' + lead.name);
    nameButton.onclick = e => { e.stopPropagation(); openBusinessPage(lead); };
    nameLine.append(nameButton);
    if (lead.industry) {
      nameLine.append(create('span', lead.industry, 'lead-row-industry'));
    }
    const contactParts = [lead.city, lead.email || 'No email', lead.phone].filter(Boolean);
    const contactLine = create('div', contactParts.join(' · '), 'lead-row-sub');

    const tagRow = create('div', '', 'lead-row-meta-tags');
    const tagsBar = buildLeadTagsBar(lead);
    if (lead.folder && !selectedLeadFolder) {
      const fPill = create('span', '', 'lead-folder-tag');
      fPill.append(iconEl('folder', 11), document.createTextNode(lead.folder));
      tagRow.append(fPill);
    }
    if (tagsBar && tagsBar.childNodes.length) {
      tagRow.append(tagsBar);
    }
    bizText.append(nameLine, contactLine);
    if (tagRow.childNodes.length) bizText.append(tagRow);
    mainCol.append(makeAvatar(lead), bizText);

    // Column 2: Compact signal chips (Match %, Score, Status, Rank, Performance, Platform, Verification)
    const signalCol = create('div', '', 'lead-row-signals');
    if (matchInfo) {
      const confLabel = matchInfo.scorePct >= 70 ? 'Strong match' : (matchInfo.scorePct >= 45 ? 'Good match' : 'Related');
      const matchTone = matchInfo.scorePct >= 70 ? 'pill smart-match-badge strong' : 'pill smart-match-badge';
      const matchPill = create('span', '', matchTone);
      matchPill.append(iconEl('sparkles', 11), document.createTextNode(`${matchInfo.scorePct}% · ${confLabel}`));
      signalCol.append(matchPill);
    }

    const { pill: aiScorePill, scoreObj } = makeLeadScorePill(lead);
    signalCol.append(aiScorePill, create('span', status, statusPillClass(status)));

    if (lead.searchRank) {
      const rankTone = lead.searchRank >= 21 ? 'pill warn' : lead.searchRank >= 11 ? 'pill wait' : 'pill neutral';
      signalCol.append(create('span', `Rank #${lead.searchRank}`, rankTone));
    }
    if (lead.rating) {
      const rNum = parseFloat(lead.rating);
      signalCol.append(create('span', `★ ${lead.rating}`, (!Number.isNaN(rNum) && rNum < 4.2) ? 'pill wait' : 'pill neutral'));
    }
    if (lead.platform && lead.platform !== 'Custom / Website') {
      signalCol.append(create('span', lead.platform, 'pill neutral'));
    } else if (!lead.website) {
      signalCol.append(create('span', 'No Website', 'pill warn'));
    }
    if (lead.website && (activeModules.has('web_tech') || activeModules.has('ecommerce_cro') || activeModules.has('seo_local'))) {
      if (lead.auditReport?.overallScore != null) signalCol.append(create('span', 'Audit ' + perfScore + '/100', scoreClass));
      else signalCol.append(create('span', 'Not audited', 'pill neutral'));
    }
    if (scoreObj.intent.surgeLevel !== 'Baseline') {
      signalCol.append(create('span', scoreObj.intent.signals[0]?.label || scoreObj.intent.surgeLevel, 'intent-pill'));
    }
    if (lead.emailStatus === 'verified_active') signalCol.append(create('span', 'Reply-Verified', 'verify-pill verified'));
    else if (lead.mxValid || lead.emailStatus === 'mx_valid') signalCol.append(create('span', 'Mail domain valid', 'verify-pill verified'));
    else if (lead.emailStatus === 'bounced' || lead.classification === 'bounced') signalCol.append(create('span', 'Bounced', 'verify-pill bounced'));
    if (lead.jobChangeAlert) signalCol.append(create('span', 'Job Change Alert', 'verify-pill bounced'));
    if (lead.aiBrief) {
      const aiPill = create('span', '', 'pill');
      aiPill.append(iconEl('sparkles', 11), document.createTextNode('AI Pitch'));
      signalCol.append(aiPill);
    }
    if (activeModules.has('ads_funnel') && lead.website) {
      if (sig.hasAnalytics === false) signalCol.append(create('span', 'No Ad Pixels', 'pill warn'));
      if (sig.hasBookingOrForm === false) signalCol.append(create('span', 'No Lead Form', 'pill wait'));
    }
    if (activeModules.has('social_brand') && !hasLinkedSocials(lead)) {
      signalCol.append(create('span', 'No Socials', 'pill wait'));
    }
    if (activeModules.has('ecommerce_cro') && (lead.platform === 'Shopify' || lead.platform === 'WooCommerce') && !sig.hasReviewsApp) {
      signalCol.append(create('span', 'No Review App', 'pill wait'));
    }

    // Column 3: Compact, non-overflowing action cluster
    const actCol = create('div', '', 'lead-row-actions');
    actCol.onclick = e => e.stopPropagation();

    const primaryActs = create('div', '', 'lead-row-primary-acts');
    primaryActs.append(
      btnWithIcon('eye', 'View', () => openBusinessPage(lead), 'lead-act-btn', 14),
      btnWithIcon('mail', 'Draft email', () => compose(lead), 'btn-soft lead-act-btn', 14)
    );

    const secondaryActs = create('div', '', 'lead-row-secondary-acts');
    const studioBtn = btnWithIcon('sparkles', 'Studio', event => sendToAgentStudio(lead, event.currentTarget), 'secondary lead-act-btn-sm', 13);
    studioBtn.title = 'Investigate in Agent Studio';

    const makeIconBtn = (iconName, label, handler, extraClass = '') => {
      const b = create('button', '', `lead-icon-btn ${extraClass}`.trim());
      b.type = 'button';
      b.title = label;
      b.setAttribute('aria-label', `${label} ${lead.name}`);
      b.append(iconEl(iconName, 14));
      b.onclick = handler;
      return b;
    };

    secondaryActs.append(
      studioBtn,
      makeIconBtn('search', 'Find similar leads', () => openSmartMatchModal(buildSimilarLeadQuery(lead))),
      makeIconBtn('phone', 'Cold call', () => openColdCallCockpit(lead)),
      makeIconBtn('pencil', 'Edit', () => editLead(lead)),
      makeIconBtn('trash', 'Delete', () => deleteLead(lead), 'danger')
    );

    const more = create('details', '', 'lead-more-actions');
    const moreSummary = create('summary', 'More actions');
    more.append(moreSummary, secondaryActs);
    actCol.append(primaryActs, more);
    row.append(mainCol, signalCol, actCol);
    listEl.append(row);
  }

  $('#lead-list').replaceChildren(listEl);

  renderPagination(leadsPaginationEl, leadsPage, totalPages, filtered.length, newPage => {
    leadsPage = newPage;
    renderLeads();
    $('#lead-list').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

/* ---------------- BUSINESS DOSSIER (Figma Tabbed Layout) ---------------- */
function kvItem(label, valueNodeOrText) {
  const box = create('div', '', 'kv-item');
  box.append(create('small', label));
  const val = create('div');
  if (valueNodeOrText instanceof Node) val.append(valueNodeOrText);
  else val.textContent = valueNodeOrText || 'Not listed';
  box.append(val);
  return box;
}

function buildHealthRingSvg(score = 75) {
  const safeScore = Math.max(0, Math.min(100, Number(score) || 0));
  const color = safeScore >= 80 ? '#059669' : safeScore >= 55 ? '#d97706' : '#dc2626';
  const r = 30;
  const circ = 2 * Math.PI * r;
  const filled = (safeScore / 100) * circ;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 76 76');
  svg.setAttribute('class', 'health-ring-svg');
  svg.innerHTML =
    `<circle cx="38" cy="38" r="${r}" fill="none" stroke="#e6eeec" stroke-width="7"/>` +
    `<circle cx="38" cy="38" r="${r}" fill="none" stroke="${color}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${filled.toFixed(1)} ${circ.toFixed(1)}" transform="rotate(-90 38 38)"/>` +
    `<text x="38" y="42" text-anchor="middle" font-size="16" font-weight="800" fill="#0f2a2e">${safeScore}</text>`;
  return svg;
}

const dossierWebsiteReviews = new Map();
async function runDossierWebsiteReview(lead,targetUrl) {
  const owner=currentUser?.id;
  const originalUrl=lead.website || '';
  const key=owner+':'+lead.id;
  if(!owner || dossierWebsiteReviews.get(key)?.busy) return false;
  const state={busy:true,error:''};
  dossierWebsiteReviews.set(key,state);
  const visible=()=>currentUser?.id===owner && activeBusinessId===lead.id && location.hash==='#business';
  if(visible()) renderBusinessPage();
  try {
    const payload={...lead}; delete payload.aiBrief; delete payload.solutionPack;
    const found=await api('/api/audit',{website:selectAuditWebsite(lead,targetUrl),lead:payload,extraContext:lead.aiExtraContext||'',senderSettings:getPersonaSettingsPayload()});
    if(currentUser?.id!==owner || !leads.includes(lead) || (lead.website||'')!==originalUrl) return false;
    applyDossierReview(lead,found);
    await persist();
    if(currentUser?.id!==owner || !leads.includes(lead))return false;
    pushNotification({icon:'checkCircle',tone:'blue',title:'Website review complete',sub:lead.name,targetHash:'#business'});
    report('Website review completed and business details updated.');
    return true;
  } catch(error) {
    state.error=error?.message || 'Could not complete the website review. Try again.';
    if(visible()) report(state.error,true);
    return false;
  } finally {
    state.busy=false;
    if(visible())renderBusinessPage();
  }
}
function dossierEvidenceFindings(lead, categories) {
  const findings=(lead.auditReport?.findings||[]).filter(f=>categories.includes(f.category));
  const card=create('article','','surface dossier-card full');
  card.append(create('h2','Recorded issues & suggested improvements'));
  if(!lead.auditReport)card.append(create('p','No website review yet. Review the website to identify actual issues.','small'),button('Review website',()=>{dossierTab='audit';renderBusinessPage();},'btn-soft'));
  else if(!findings.length)card.append(create('p','No matching findings in your available review. This does not prove the website is issue-free.','small'));
  else for(const f of findings){const row=create('div','','dossier-finding-row');row.append(create('strong',f.title),create('span',f.severity||'Finding','pill neutral'),create('p',f.recommendation||'Review this finding.','small'));if(f.businessImpact)row.append(create('small',f.businessImpact));card.append(row);}
  return card;
}

function renderBusinessPage() {
  const container = $('#business-detail');
  if (!container) return;
  const currentIndex = leads.findIndex(item => item.id === activeBusinessId);
  const lead = currentIndex !== -1 ? leads[currentIndex] : leads[0];
  if (!lead) {
    container.replaceChildren(
      empty('building', 'No business selected', 'Choose a business from Saved Leads or Find Businesses to open its Business Dossier.')
    );
    return;
  }
  activeBusinessId = lead.id;
  const officialSite=confirmedAuditWebsite(lead);
  const displayedWebsite=officialSite||lead.website||'';

  const status = leadStatus(lead);
  const navBar = create('div', '', 'heading dossier-desktop-nav');

  // Mobile Focused Sticky Dossier Top Bar (Screen 2)
  const mobDossierBar = create('div', '', 'mob-dossier-bar');
  const mobBarLeft = create('div', '', 'mob-dossier-bar-left');
  const mobBarTitle = create('div', '', 'mob-dossier-bar-title');
  mobBarTitle.append(
    create('strong', lead.name),
    create('small', [lead.industry, lead.city].filter(Boolean).join(' · ') || lead.email || 'Saved Lead')
  );
  mobBarLeft.append(makeAvatar(lead), mobBarTitle);
  const mobEmailBtn = button('Email', () => compose(lead), 'mob-email-btn');
  mobDossierBar.append(mobBarLeft, mobEmailBtn);
  const reviewState=dossierWebsiteReviews.get(currentUser?.id+':'+lead.id);
  const queueRight=create('div','','actions dossier-primary-actions');
  const reviewBtn=btnWithIcon('shieldCheck',reviewState?.busy?'Review in progress…':'Review website',()=>{dossierTab='audit';renderBusinessPage();},'btn-soft');
  queueRight.append(reviewBtn);
  queueRight.append(
    btnWithIcon('bot', 'Send to Agent Studio', event => sendToAgentStudio(lead, event.currentTarget), 'btn-soft'),
    btnWithIcon('phone', 'Call & Script', () => openColdCallCockpit(lead), 'btn-soft'),
    btnWithIcon('mail', 'Draft Email', () => compose(lead)),
    button('Delete', () => deleteLead(lead), 'danger')
  );
  navBar.append(queueRight);

  // Header Split Grid (Hero Card + Contact Info Card)
  const headerGrid = create('div', '', 'dossier-header-grid');
  const heroCard = create('article', '', 'surface dossier-hero-card');
  const heroText = create('div', '', 'stack');
  heroText.style.gap = '6px';
  const pills = create('div', '', 'actions');
  pills.append(create('span', status, statusPillClass(status)));
  if (lead.platform && lead.platform !== 'Custom / Website') pills.append(create('span', lead.platform, 'pill'));
  if (lead.industry) pills.append(create('span', lead.industry, 'pill neutral'));
  const h1 = create('h1', lead.name);
  h1.style.margin = '0';
  h1.style.fontSize = '24px';
  heroText.append(h1, create('p', lead.siteTitle || lead.about || 'Saved Business Prospect', 'small'), pills, buildLeadTagsBar(lead));
  heroCard.append(makeAvatar(lead, true), heroText);

  const contactCard = create('article', '', 'surface dossier-card');
  contactCard.append(create('h2', 'Contact Information'));
  const cList = create('div', '', 'stack');
  cList.style.gap = '9px';
  const addContactLine = (icoName, contentNodeOrText) => {
    const row = create('div', '', 'contact-line');
    row.append(iconEl(icoName, 16));
    if (contentNodeOrText instanceof Node) row.append(contentNodeOrText);
    else row.append(document.createTextNode(contentNodeOrText));
    cList.append(row);
  };
  addContactLine('mail', lead.email || 'Needs email');
  if(lead.email){const check=lead.emailVerification?.[String(lead.email).toLowerCase()];addContactLine('shieldCheck',lead.emailStatus==='verified_active'?'Reply-verified mailbox':check?.status==='null_mx'?'Domain explicitly rejects mail':check?.status==='no_mx'?'No MX record found; mailbox not confirmed':check?.mxValid||lead.mxValid?'Mail domain verified; mailbox not confirmed':'Email captured; delivery not verified');}
  addContactLine('phone', lead.phone || 'No phone listed');
  addContactLine('mapPin', [lead.address, lead.city].filter(Boolean).join(', ') || 'Location not listed');
  addContactLine('globe', website(displayedWebsite, displayedWebsite) || 'No website listed');
  if(lead.websiteBrandName && lead.websiteBrandName.toLowerCase()!==String(lead.name||'').toLowerCase())addContactLine('building','Website name: '+lead.websiteBrandName);
  contactCard.append(cList);
  headerGrid.append(heroCard, contactCard);
  const dossierDomainTrail = (lead.auditReport?.auditedWebsite || officialSite) ? (()=>{const bar=create('section','','dossier-resolution-summary');const reviewed=lead.auditReport?.auditedWebsite||officialSite;bar.append(create('small',lead.auditReport?.auditedWebsite?'Reviewed business website':'Official website found'),website(reviewed,reviewed));if(lead.discoveredUrl && lead.discoveredUrl!==reviewed)bar.append(create('small','Original discovery link'),website(lead.discoveredUrl,lead.discoveredUrl));return bar;})() : buildDomainResolutionTrail(lead, { mode: 'dossier' });

  // Quick Persona Bar inside Business Dossier
  const { persona: activePersona, addedTools: activeAddedTools, activeModuleKeys } = getCurrentPersonaState();
  const personaBar = create('div', '', 'dossier-persona-bar');
  const pbLeft = create('div', '', 'actions dossier-persona-left');
  const pbBadge = create('span', '', 'pill');
  pbBadge.append(iconEl(activePersona.icon || 'sparkles', 13), document.createTextNode(`Active Persona: ${activePersona.title}`));
  const pbModules = create('span', `Pitching: ${activeModuleKeys.map(k => PERSONA_TOOL_MODULES[k]?.shortLabel).filter(Boolean).join(' + ')}`, 'small');
  pbLeft.append(pbBadge, pbModules);

  const pbRight = create('div', '', 'actions dossier-persona-right');
  const dossierPersonaSelect = create('select', '', 'dossier-persona-select');
  for (const p of PERSONA_CATALOG) {
    dossierPersonaSelect.add(new Option(`Switch: ${p.label}`, p.id, p.id === activePersona.id, p.id === activePersona.id));
  }
  dossierPersonaSelect.onchange = () => {
    switchActivePersona(dossierPersonaSelect.value, { keepAddedTools: false });
    lead.solutionPack = buildEvidenceSolutionPack(lead, settings, getUserTierLevel(), lead.solutionPack);
    if (lead.auditReport) {
      lead.auditReport.outreach = generateClientOutreach(lead.auditReport, lead, settings, lead.aiExtraContext || '', getUserTierLevel());
    }
    persist();
    renderBusinessPage();
  };
  const configToolsBtn = btnWithIcon('settings', `Added Tools (${activeAddedTools.length})`, () => {
    settingsTab = 'outreach';
    location.hash = '#settings';
  }, 'btn-soft', 13);
  pbRight.append(dossierPersonaSelect, configToolsBtn);
  personaBar.append(pbLeft, pbRight);

  // Quick Contact Action Strip (1-tap Website, Call, Copy Email, Maps with real SVG icons)
  const quickContactStrip = create('div', '', 'quick-contact-strip');
  if (lead.website) {
    const visitLink = create('a', '', 'quick-contact-chip');
    visitLink.href = displayedWebsite;
    visitLink.target = '_blank';
    visitLink.rel = 'noreferrer';
    visitLink.append(iconEl('globe', 14), document.createTextNode('Visit Website'), iconEl('externalLink', 12));
    quickContactStrip.append(visitLink);
  }
  if (lead.phone) {
    const callLink = create('a', '', 'quick-contact-chip');
    callLink.href = 'tel:' + lead.phone.replace(/[^\d+]/g, '');
    callLink.append(iconEl('phone', 14), document.createTextNode(lead.phone));
    quickContactStrip.append(callLink);
  }
  if (lead.email) {
    const copyMailChip = create('button', '', 'quick-contact-chip');
    copyMailChip.type = 'button';
    copyMailChip.append(iconEl('mail', 14), document.createTextNode(lead.email));
    copyMailChip.onclick = async () => {
      try { await navigator.clipboard.writeText(lead.email); report(`Copied ${lead.email} to clipboard.`); } catch {}
    };
    quickContactStrip.append(copyMailChip);
  }
  if (lead.source && /^https?:\/\//i.test(lead.source)) {
    const mapLink = create('a', '', 'quick-contact-chip');
    mapLink.href = lead.source;
    mapLink.target = '_blank';
    mapLink.rel = 'noreferrer';
    const isRedditSrc = Boolean(lead.redditMeta) || /reddit\.com/i.test(lead.source);
    mapLink.append(
      iconEl(isRedditSrc ? 'send' : 'mapPin', 14),
      document.createTextNode(isRedditSrc ? `Open Reddit Post (r/${lead.redditMeta?.subreddit || 'post'})` : 'Open Listing'),
      iconEl('externalLink', 12)
    );
    quickContactStrip.append(mapLink);
  }

  // Dossier section navigation: persistent desktop rail, native selector on compact screens.
  const leadThreadMessagesForTimeline = (lead.threads || []).map(conv => ({
    thread: conv,
    messages: messages.get(threadKey(conv)) || []
  }));
  const timelineCount = buildLeadTimeline(lead, { threadMessages: leadThreadMessagesForTimeline, sort: dossierTimelineSort }).length;
  const tabDefs = [
    ['overview', 'building', 'Overview'],
    ['timeline', 'clock', 'Timeline', timelineCount ? String(timelineCount) : ''],
    ['audit', 'shieldCheck', 'Website Audit', lead.auditReport ? `${lead.auditReport.overallScore}/100` : ''],
    ['solution', 'layers', 'Solution Pack & Phases'],
    ['tech', 'code', 'Tech Stack'],
    ['socials', 'share2', 'Social Links'],
    ['insights', 'clock', 'Insights & History'],
    ['activity', 'list', 'Activity'],
    ['ai', 'sparkles', 'AI Analysis']
  ];
  const activeSection = tabDefs.find(([key]) => key === dossierTab) || tabDefs[0];
  dossierTab = activeSection[0];
  const dossierWorkspace = create('div', '', 'dossier-workspace');
  const dossierNav = create('nav', '', 'dossier-nav');
  dossierNav.setAttribute('aria-label', 'Business Dossier sections');
  const dossierNavHeading = create('h2', 'Business Dossier', 'dossier-nav-heading');
  const dossierNavList = create('div', '', 'dossier-nav-list');
  const compactNav = create('div', '', 'dossier-compact-nav');
  const compactLabel = create('label', 'Dossier section', 'dossier-compact-label');
  compactLabel.htmlFor = 'dossier-section-select';
  const compactSelect = create('select', '', 'dossier-section-select');
  compactSelect.id = 'dossier-section-select';
  compactSelect.setAttribute('aria-controls', 'dossier-section-content');
  compactNav.append(compactLabel, compactSelect);

  function selectDossierSection(key, source) {
    if (key === dossierTab || !tabDefs.some(([section]) => section === key)) return;
    const previousScroll = dossierNav.scrollTop;
    dossierTab = key;
    renderBusinessPage();
    const nextControl = source === 'compact'
      ? document.getElementById('dossier-section-select')
      : document.getElementById(`dossier-nav-${key}`);
    nextControl?.focus({ preventScroll: true });
    const nextNav = container.querySelector('.dossier-nav');
    if (nextNav) nextNav.scrollTop = previousScroll;
    document.getElementById('dossier-section-content')?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  for (const [key, icoName, label, badge] of tabDefs) {
    const selected = dossierTab === key;
    const item = create('button', '', 'dossier-nav-item' + (selected ? ' active' : ''));
    item.type = 'button';
    item.id = `dossier-nav-${key}`;
    item.setAttribute('aria-controls', 'dossier-section-content');
    if (selected) item.setAttribute('aria-current', 'true');
    item.append(iconEl(icoName, 16), create('span', label, 'dossier-nav-label'));
    if (badge) item.append(create('span', badge, 'dossier-nav-count'));
    item.onclick = () => selectDossierSection(key, 'rail');
    dossierNavList.append(item);
    compactSelect.add(new Option(badge ? `${label} (${badge})` : label, key, selected, selected));
  }
  compactSelect.onchange = () => selectDossierSection(compactSelect.value, 'compact');
  dossierNav.append(dossierNavHeading, dossierNavList);
  const dossierRail = create('div', '', 'dossier-rail');
  dossierRail.append(dossierNav, compactNav);
  const dossierMain = create('div', '', 'dossier-main');
  const contentWrap = create('section', '', 'dossier-section-content');
  contentWrap.id = 'dossier-section-content';
  contentWrap.setAttribute('aria-label', activeSection[2]);

  if (dossierTab === 'overview') {
    const makeCardHead = (icoName, titleText, tone = '', rightNode = null) => {
      const h = create('div', '', 'dossier-card-head');
      const t = create('div', '', 'dossier-card-title');
      const ic = create('span', '', `dossier-card-ico ${tone}`);
      ic.append(iconEl(icoName, 16));
      t.append(ic, create('h2', titleText));
      h.append(t);
      if (rightNode) h.append(rightNode);
      return h;
    };

    // AI Lead Score, Buyer Intent & Contact Verification Banner inside Dossier Overview
    const { pill: dossierScorePill, scoreObj: dScore } = makeLeadScorePill(lead);
    const scoreBanner = create('article', '', 'surface dossier-card stack');
    scoreBanner.style.marginBottom = '16px';
    const sbHead = makeCardHead('trendingUp', 'AI Lead Score, Buyer-Intent Signals & Deliverability', '', dossierScorePill);
    const sbPills = create('div', '', 'actions');
    sbPills.append(
      create('span', `ICP Fit: ${dScore.breakdown.icpFit}/30`, 'pill neutral'),
      create('span', `Urgency: ${dScore.breakdown.painUrgency}/30`, 'pill neutral'),
      create('span', `Intent Surge: ${dScore.intent.surgeScore}/100 (${dScore.intent.surgeLevel})`, 'intent-pill'),
      create('span', `Reachability: ${dScore.breakdown.reachability}/15`, 'pill neutral')
    );
    if (lead.roleTitle) sbPills.append(create('span', `Role: ${lead.roleTitle}`, 'pill'));
    if (lead.jobChangeAlert) sbPills.append(create('span', `Job Change: ${lead.jobChangeAlert}`, 'verify-pill bounced'));
    for (const sigItem of dScore.intent.signals) {
      sbPills.append(create('span', sigItem.label, 'intent-pill'));
    }
    const sbActs = create('div', '', 'actions');
    if (lead.email) {
      const verBadge = lead.emailStatus === 'verified_active'
        ? create('span', 'Reply-Verified Active Email', 'verify-pill verified')
        : lead.mxValid
          ? create('span', `MX Verified (${lead.mxHost || 'Valid Mail Server'})`, 'verify-pill verified')
          : lead.emailStatus === 'bounced'
            ? create('span', 'Bounced / Invalid Email', 'verify-pill bounced')
            : create('span', lead.emailStatus==='null_mx'?'Domain does not accept mail':lead.emailStatus==='no_mx'?'No mail exchange found':'Mailbox unverified', 'pill neutral');
      sbActs.append(verBadge);
      sbActs.append(btnWithIcon('shieldCheck', 'Verify Email MX', async e => {
        const b = e.currentTarget; b.disabled = true;
        try {
          const v = await api('/api/b2b/verify-email', { email: lead.email, website: lead.website, name: lead.name });
          lead.mxValid = Boolean(v.mxValid);
          lead.mxHost = v.mxHost || '';
          lead.emailStatus = v.status || '';
          persist();
          renderBusinessPage();
          report(v.mxValid ? `Verified live MX mail server (${v.mxHost}) for ${lead.email}!` : `Warning: No valid MX record found for ${lead.email}.`, !v.mxValid);
        } catch (err) { report(err.message, true); }
        finally { b.disabled = false; }
      }, 'btn-soft', 13));
    }
    sbActs.append(btnWithIcon('phone', 'Open Cold Call Script & Battlecards', () => openColdCallCockpit(lead), 'btn-soft', 13));
    scoreBanner.append(sbHead, sbPills, sbActs);

    // Figma 3-Column Overview Grid (Company Overview | Website Insights | AI Lead Intelligence)
    const ov3 = create('div', '', 'dossier-overview-grid');
    contentWrap.append(scoreBanner);

    const ovCard = create('article', '', 'surface dossier-card');
    ovCard.append(makeCardHead('building', 'Company Overview'));

    const metaPills = create('div', '', 'actions');
    if (lead.industry) {
      const p = create('span', '', 'pill neutral');
      p.append(iconEl('building', 12), document.createTextNode(lead.industry));
      metaPills.append(p);
    }
    if (lead.city) {
      const p = create('span', '', 'pill neutral');
      p.append(iconEl('mapPin', 12), document.createTextNode(lead.city));
      metaPills.append(p);
    }
    if (lead.platform && lead.platform !== 'Custom / Website') {
      const p = create('span', '', lead.platform === 'Shopify' ? 'pill' : 'pill info');
      p.append(iconEl(lead.platform === 'Shopify' ? 'shoppingBag' : 'code', 12), document.createTextNode(lead.platform));
      metaPills.append(p);
    }
    if (lead.searchRank) {
      const p = create('span', '', lead.searchRank >= 21 ? 'pill warn' : lead.searchRank >= 11 ? 'pill wait' : 'pill');
      p.append(iconEl('trendingUp', 12), document.createTextNode(`Rank #${lead.searchRank}`));
      metaPills.append(p);
    }
    if (metaPills.childNodes.length) ovCard.append(metaPills);

    const aboutText = lead.aboutSummary || lead.about || 'Review the website to capture business details, technology and public contact information.';
    const aboutP = create('p', aboutText, 'small about-clamped');
    ovCard.append(aboutP);
    if (aboutText.length > 220) {
      const moreBtn = button('Read more ▾', () => {
        const exp = aboutP.classList.toggle('expanded');
        moreBtn.textContent = exp ? 'Show less ▲' : 'Read more ▾';
      }, 'link-btn');
      moreBtn.style.alignSelf = 'flex-start';
      moreBtn.style.fontSize = '12.5px';
      ovCard.append(moreBtn);
    }

    const insCard = create('article', '', 'surface dossier-card');
    const scoreVal = Number.isFinite(lead.auditReport?.overallScore) ? lead.auditReport.overallScore : null;
    const auditPill = create('span', '', scoreVal >= 80 ? 'pill' : scoreVal >= 55 ? 'pill wait' : 'pill warn');
    auditPill.append(iconEl(scoreVal >= 80 ? 'shieldCheck' : 'shieldAlert', 12), document.createTextNode(scoreVal!==null ? 'Reviewed' : 'Not reviewed'));
    insCard.append(makeCardHead('shieldCheck', 'Website Health', scoreVal < 60 ? 'amber' : '', auditPill));

    const ringRow = create('div', '', 'health-ring-row');
    const ringMeta = create('div', '', 'health-ring-meta');
    ringMeta.append(
      create('strong', scoreVal===null?'Not audited':scoreVal+'/100 health score'),
      create('span', lead.auditReport
        ? `${lead.auditReport.counts?.critical || 0} Critical · ${lead.auditReport.counts?.warning || 0} Warnings${lead.auditReport.ttfbMs ? ` · ${lead.auditReport.ttfbMs}ms` : ''}`
        : 'Review the website to see recorded findings.', 'small')
    );
    if(scoreVal!==null)ringRow.append(buildHealthRingSvg(scoreVal));ringRow.append(ringMeta);
    insCard.append(ringRow);

    const sig = lead.signals || {};
    const insBadges = create('div', '', 'actions');
    const hasSsl = lead.website ? (sig.https ?? lead.website.startsWith('https://')) : false;
    const sslPill = create('span', '', hasSsl ? 'pill' : 'pill warn');
    sslPill.append(iconEl(hasSsl ? 'lock' : 'shieldAlert', 12), document.createTextNode(lead.website ? (sig.https===true?'HTTPS observed':sig.https===false?'HTTP observed':'HTTPS not checked'):'Website not captured'));
    const platPill = create('span', '', 'pill neutral');
    platPill.append(iconEl('code', 12), document.createTextNode(lead.platform || 'Not checked'));
    const appsPill = create('span', '', 'pill info');
    appsPill.append(iconEl('layers', 12), document.createTextNode(`${lead.techStack?.length || 0} Tech Apps`));
    insBadges.append(sslPill, platPill, appsPill);
    insCard.append(insBadges);

    const aiCard = create('article', '', 'surface dossier-card');
    const oppPill = create('span', '', 'pill');
    oppPill.append(iconEl('star', 12), document.createTextNode(lead.aiBrief ? 'Draft available' : 'Not generated'));
    aiCard.append(makeCardHead('sparkles', 'AI Lead Intelligence', 'blue', oppPill));
    const aiBullets = create('ul', '', 'check-list');
    const points = lead.aiBrief?.gaps?.slice(0, 3) || [
      !lead.email ? 'Public email not captured.' : lead.emailStatus==='verified_active'?'Reply-verified email recorded.':'Email captured; delivery not verified.',
      lead.auditReport ? 'Website findings available for review.' : 'Website has not been audited yet.',
      'Click "AI Analysis" tab to generate a full custom brief.'
    ];
    points.forEach(p => {
      const li = create('li');
      li.append(iconEl('sparkles', 14), document.createTextNode(p));
      aiBullets.append(li);
    });
    aiCard.append(aiBullets);

    ov3.append(ovCard, insCard, aiCard);

    // Figma Full-Width Soft-Mint Outreach Pitch Preview Banner (Zero unresolved brackets!)
    const pitchBanner = create('div', '', 'pitch-banner');
    const pitchCopy = create('div', '', 'pitch-banner-copy');
    const pitchTitle = create('h3');
    pitchTitle.append(iconEl('sparkles', 16), document.createTextNode('Outreach Pitch Preview'));
    const previewBody = lead.aiBrief?.pitchBody || interpolateTemplate(settings.templates[0]?.body || '', lead);
    const previewSubj = lead.aiBrief?.pitchSubject || interpolateTemplate(settings.templates[0]?.subject || '', lead);
    pitchCopy.append(pitchTitle, create('p', previewBody.slice(0, 280) + (previewBody.length > 280 ? '…' : '')));
    const pitchActs = create('div', '', 'pitch-banner-actions');
    pitchActs.append(
      btnWithIcon('copy', 'Copy Pitch', async () => {
        try {
          await navigator.clipboard.writeText(`${previewSubj}\n\n${previewBody}`);
          report('Copied outreach pitch to clipboard.');
        } catch {}
      }, true),
      btnWithIcon('mail', 'Draft Email', () => compose(lead, null, null, { subject: previewSubj, body: previewBody }))
    );
    pitchBanner.append(pitchCopy, pitchActs);

    // Auto-Saving Quick CRM Controls
    const crmCard = create('article', '', 'surface dossier-card');
    crmCard.append(makeCardHead('settings', 'Quick CRM Controls (Auto-Saves)'));
    const crmGrid = create('div', '', 'grid-2');
    const statusSelect = selectField('Lead Status', 'classification', { '': `Automatic (${status})`, ...statusNames }, lead.classification || '');
    statusSelect.lastChild.onchange = e => { lead.classification = e.target.value; persist(); report('Updated lead status.'); };
    const dueField = field('Follow-up Date', 'due', lead.due, { type: 'date' });
    dueField.lastChild.onchange = e => { lead.due = e.target.value; persist(); report('Updated follow-up date.'); };
    const emailInline = field('Primary Outreach Email', 'email', lead.email, { type: 'email', placeholder: 'Add email…' });
    emailInline.lastChild.onchange = e => { lead.email = e.target.value.trim(); persist(); report('Updated email.'); };
    const notesField = field('Review Notes', 'about', lead.about, { type: 'textarea', maxLength: 6000, placeholder: 'Observations or call notes…' });
    notesField.lastChild.style.minHeight = '76px';
    notesField.lastChild.onchange = e => { lead.about = e.target.value.trim(); persist(); report('Saved notes.'); };
    crmGrid.append(emailInline, statusSelect, dueField, notesField);
    crmCard.append(crmGrid);

    contentWrap.append(ov3, pitchBanner, crmCard);
  } else {
    const tabBody = create('div', '', 'dossier-grid');
    if (dossierTab === 'audit') {
      const auditCard = create('article', '', 'surface dossier-card full');
      const topRow = create('div', '', 'heading');
      topRow.style.margin = '0';
      const titleBox=create('div');
      titleBox.append(create('h2','Website review'),create('p','Find the official business website, refresh its profile and audit the available pages.','small'));
      topRow.append(titleBox);
      const status=create('div','','dossier-review-status');
      status.setAttribute('role','status');
      if(reviewState?.busy)status.append(create('strong','Checking the business website…'),create('p','Finding the official site and gathering evidence. You can switch sections while this runs.','small'));
      else if(reviewState?.error){status.classList.add('error');status.append(create('strong','Website review needs attention'),create('p',reviewState.error,'small'));}
      else if(lead.auditReport){status.append(create('strong','Last review completed'),create('p',lead.auditReport.auditedWebsite||lead.website,'small'));if(lead.auditReport.auditedAt||lead.serverMeta?.auditedAt)status.append(create('small',new Date(lead.auditReport.auditedAt||lead.serverMeta.auditedAt).toLocaleString()));}
      else status.hidden=true;
      const urlForm=create('form','','inline-bar dossier-review-form');
      const urlInput=field('Business website or listing URL','auditUrl',selectAuditWebsite(lead),{type:'url',required:true,placeholder:'https://example.com'});
      const runBtn=create('button',reviewState?.busy?'Reviewing…':lead.auditReport?'Refresh review':'Run website review');
      runBtn.type='submit';runBtn.disabled=Boolean(reviewState?.busy);urlInput.lastChild.disabled=Boolean(reviewState?.busy);
      urlForm.append(urlInput,runBtn);
      urlForm.onsubmit=async e=>{e.preventDefault();const url=urlInput.lastChild.value.trim();if(url)await runDossierWebsiteReview(lead,url);};
      auditCard.append(topRow,urlForm,status);
      if(confirmedAuditWebsite(lead))auditCard.append(create('p','Official website found: the review will audit '+confirmedAuditWebsite(lead)+', not the campaign link.','small'));
      if(lead.discoveredUrl && lead.discoveredUrl!==lead.website && lead.auditReport){
        const trace=create('div','','dossier-resolution-summary');
        trace.append(create('small','Original discovery link'),website(lead.discoveredUrl,lead.discoveredUrl),create('small','Reviewed business website'),website(lead.website,lead.website));
        auditCard.append(trace);
      }

      const reportData = lead.auditReport;
      if (!reportData) {
        auditCard.append(empty('sparkles', 'No website audit run yet', 'Run a website review to capture the available evidence and identify issues.'));
      } else {
        const scoreTone = s => (s >= 80 ? 'good' : s >= 55 ? 'warn' : 'bad');
        const scoreGrid = create('div', '', 'audit-score-grid');

        const heroScore = create('div', '', 'audit-score-card hero');
        heroScore.append(
          create('small', 'Overall Health Score'),
          create('div', `${reportData.overallScore}/100`, 'audit-score-num'),
          create('small', `${reportData.counts?.critical || 0} Critical · ${reportData.counts?.warning || 0} Warnings · ${reportData.ttfbMs || 0}ms TTFB`)
        );
        scoreGrid.append(heroScore);

        const catDefs = [
          ['bugs', 'Bugs & UX', reportData.scores?.bugs ?? null],
          ['seo', 'SEO & AI Readability', reportData.scores?.seo ?? null],
          ['performance', 'Performance & CWV', reportData.scores?.performance ?? null],
          ['security', 'Security Hygiene', reportData.scores?.security ?? null]
        ];
        for (const [cKey, cLabel, cScore] of catDefs) {
          const sc = create('div', '', 'audit-score-card');
          const cCount = (reportData.findings || []).filter(f => f.category === cKey).length;
          sc.append(
            create('small', cLabel, 'small'),
            create('div', cScore==null?'Not rated':cScore+'/100', 'audit-score-num '+(cScore==null?'':scoreTone(cScore))),
            create('small', `${cCount} finding${cCount === 1 ? '' : 's'}`, 'small')
          );
          sc.style.cursor = 'pointer';
          sc.onclick = () => { auditCategoryFilter = cKey; renderBusinessPage(); };
          scoreGrid.append(sc);
        }

        // Detected Platform & Stack Fingerprinting Bar
        const stackSec = create('div', '', 'ai-section stack');
        const stHead = create('div', '', 'heading');
        stHead.style.margin = '0';
        stHead.append(
          create('h3', '1. Platform & Tech Stack Fingerprinting'),
          create('span', `Primary: ${reportData.stack?.platform || lead.platform || 'Custom Website'}`, 'pill')
        );
        const stBadges = create('div', '', 'actions');
        const allTech = reportData.stack?.techStack?.length ? reportData.stack.techStack : (lead.techStack || []);
        if (allTech.length) {
          for (const t of allTech) stBadges.append(create('span', t, 'pill neutral'));
        } else {
          stBadges.append(create('span', 'Custom HTML/JS (no third-party CMS signature)', 'small'));
        }
        if (reportData.stack?.evidence?.length) {
          stackSec.append(stHead, stBadges, create('small', `Fingerprints: ${reportData.stack.evidence.join(' · ')}`, 'small'));
        } else {
          stackSec.append(stHead, stBadges);
        }

        // Categorized Findings Explorer (Tier-Aware: Basic = Preview, Silver = Bugs & SEO, Gold+ = All 4 Layers)
        const tierLevel = getUserTierLevel();
        const findSec = create('div', '', 'ai-section stack');
        const fHead = create('div', '', 'heading');
        fHead.style.margin = '0';
        const rawReportFindings = reportData.allFindings || reportData.findings || [];
        const { primary: personaFilteredFindings } = filterAuditFindingsForPersona(rawReportFindings, settings, tierLevel);
        const allFindings = personaFilteredFindings;
        fHead.append(create('h3', `2. Persona-Filtered Audit Findings (${allFindings.length} for ${activePersona.label}${activeAddedTools.length ? ` + ${activeAddedTools.length} Added` : ''})`));
        const catTabs = create('div', '', 'preset-pills');
        [
          ['all', `All (${allFindings.length})`, 1],
          ['bugs', `Bugs & UX (${allFindings.filter(f => f.category === 'bugs').length})`, 2],
          ['seo', `SEO & AI (${allFindings.filter(f => f.category === 'seo').length})`, 2],
          ['performance', `Performance (${allFindings.filter(f => f.category === 'performance').length})${tierLevel < 3 ? ' [Pro+]' : ''}`, 3],
          ['security', `Security Hygiene (${allFindings.filter(f => f.category === 'security').length})${tierLevel < 3 ? ' [Pro+]' : ''}`, 3]
        ].forEach(([k, lbl, reqLvl]) => {
          const b = create('button', lbl, 'preset-pill' + (auditCategoryFilter === k ? ' active' : ''));
          b.type = 'button';
          b.onclick = () => {
            if (!requireTier(reqLvl, `Website Audit — ${lbl.replace(/\s*\[.*$/, '')}`, 'Unlock the full 4-layer technical, SEO, performance & security hygiene audit on Gold (Pro) and above.')) return;
            auditCategoryFilter = k;
            renderBusinessPage();
          };
          catTabs.append(b);
        });
        fHead.append(catTabs);
        findSec.append(fHead);

        if (tierLevel === 1) {
          const gateBanner = create('div', '', 'pitch-banner');
          const gateCopy = create('div', '', 'pitch-banner-copy');
          const gateH3 = create('h3');
          gateH3.append(iconEl('lock', 16), document.createTextNode('Basic Plan Audit Preview (1 Finding Shown)'));
          gateCopy.append(
            gateH3,
            create('p', 'Upgrade to Silver (Starter) to unlock all Bugs & SEO findings, or Gold (Pro) for the full 4-Layer Performance & Security Hygiene audit.')
          );
          gateBanner.append(
            gateCopy,
            btnWithIcon('crown', 'Unlock Full Audit', () => requireTier(2, 'Multi-Layer Website Audit Findings'))
          );
          findSec.append(gateBanner);
        } else if (tierLevel === 2) {
          const gateBanner = create('div', '', 'pitch-banner');
          const gateCopy = create('div', '', 'pitch-banner-copy');
          const gateH3 = create('h3');
          gateH3.append(iconEl('crown', 16), document.createTextNode('Bugs & SEO Active — Upgrade to Pro for Speed & Security Hygiene'));
          gateCopy.append(
            gateH3,
            create('p', 'Gold (Pro) unlocks Core Web Vitals performance checks, passive security header & library audits, and multi-channel DM/Loom outreach scripts.')
          );
          gateBanner.append(
            gateCopy,
            btnWithIcon('crown', 'Unlock 4-Layer Pro Audit', () => requireTier(3, 'Performance & Security Hygiene Audit Layers'))
          );
          findSec.append(gateBanner);
        }

        const visibleFindings = (auditCategoryFilter === 'all'
          ? allFindings
          : allFindings.filter(f => f.category === auditCategoryFilter)
        ).filter(f => {
          if (tierLevel === 1) return true;
          if (tierLevel === 2) return f.category === 'bugs' || f.category === 'seo';
          return true;
        }).slice(0, tierLevel === 1 ? 1 : 50);

        const fList = create('div', '', 'finding-list');
        if (!visibleFindings.length) {
          fList.append(create('p', 'No lapses detected in this category!', 'small'));
        } else {
          for (const f of visibleFindings) {
            const fc = create('div', '', `finding-card sev-${f.severity}`);
            const fh = create('div', '', 'finding-head');
            const ft = create('div', '', 'finding-title');
            const sevClass = f.severity === 'Critical' ? 'pill warn' : f.severity === 'Warning' ? 'pill wait' : 'pill info';
            const sevIco = f.severity === 'Critical' ? 'alertCircle' : f.severity === 'Warning' ? 'alertTriangle' : 'info';
            const catIco = f.category === 'bugs' ? 'bug' : f.category === 'seo' ? 'search' : f.category === 'performance' ? 'zap' : 'shieldAlert';
            const sevPill = create('span', '', sevClass);
            sevPill.append(iconEl(sevIco, 12), document.createTextNode(f.severity));
            const catPill = create('span', '', 'pill neutral');
            catPill.append(iconEl(catIco, 12), document.createTextNode(f.category.toUpperCase()));
            ft.append(sevPill, catPill, document.createTextNode(f.title));
            const addIssueBtn = button('+ Add to AI Pitch', () => {
              const cur = (lead.userSpottedIssues || '').trim();
              const line = `${f.title} (${f.businessImpact})`;
              if (!cur.includes(f.title)) {
                lead.userSpottedIssues = cur ? `${cur}\n${line}` : line;
                persist();
              }
              report(`Added "${f.title}" to your AI pitch issues.`);
            }, 'btn-soft');
            addIssueBtn.style.padding = '5px 10px';
            addIssueBtn.style.fontSize = '12px';
            fh.append(ft, addIssueBtn);

            const fm = create('div', '', 'finding-meta');
            const dRow = create('div'); dRow.append(create('strong', 'Technical Detail: '), document.createTextNode(f.detail || f.evidence || 'See recorded review evidence.'));
            const iRow = create('div'); iRow.append(create('strong', 'Business Impact: '), document.createTextNode(f.businessImpact));
            const rRow = create('div'); rRow.append(create('strong', 'Fix Recommendation: '), document.createTextNode(f.recommendation));
            fm.append(dRow, iRow, rRow);
            fc.append(fh, fm);
            fList.append(fc);
          }
        }
        findSec.append(fList);

        // Client Outreach Generator (Executive Summary + 4 Variants — Persona-Aware)
        const outreachPkg = generateClientOutreach(reportData, lead, settings, lead.aiExtraContext || '', tierLevel);
        const outSec = create('div', '', 'ai-section stack');
        const outHead = create('div', '', 'heading');
        outHead.style.margin = '0';
        outHead.append(create('h3', '3. Personalized Client Outreach Generator'));

        const variantTabs = create('div', '', 'preset-pills');
        [
          ['coldEmail', 'Short Cold Email (<120w)', 1],
          ['detailedEmail', 'Detailed Audit Email', 2],
          ['dmMessage', `LinkedIn / WhatsApp DM${tierLevel < 3 ? ' [Pro+]' : ''}`, 3],
          ['loomTalkingPoints', `Loom / Call Script${tierLevel < 3 ? ' [Pro+]' : ''}`, 3]
        ].forEach(([vKey, vLbl, reqLvl]) => {
          const vb = create('button', vLbl, 'preset-pill' + (auditOutreachTab === vKey ? ' active' : ''));
          vb.type = 'button';
          vb.onclick = () => {
            if (!requireTier(reqLvl, `Outreach Variant — ${vLbl.replace(/\s*\[.*$/, '')}`, 'Unlock LinkedIn/WhatsApp DM scripts and Loom audit call talking points on Gold (Pro) and above.')) return;
            auditOutreachTab = vKey;
            renderBusinessPage();
          };
          variantTabs.append(vb);
        });
        outHead.append(variantTabs);

        const execBox = create('div', '', 'sig-preview');
        execBox.append(create('small', 'Executive Summary'), document.createTextNode(outreachPkg.executiveSummary));

        const activeVariant = outreachPkg.variants?.[auditOutreachTab] || outreachPkg.variants?.coldEmail;
        const isEmailVariant = typeof activeVariant === 'object' && activeVariant !== null;

        let subjField = null;
        if (isEmailVariant) {
          subjField = field('Subject Line (Editable)', 'auditOutSubj', activeVariant.subject, { maxLength: 160 });
        }
        const bodyField = field(
          isEmailVariant ? 'Outreach Email Body (Editable)' : 'Message / Script (Editable)',
          'auditOutBody',
          isEmailVariant ? activeVariant.body : String(activeVariant || ''),
          { type: 'textarea', maxLength: 16000 }
        );
        bodyField.lastChild.style.minHeight = '200px';

        const outActs = create('div', '', 'dossier-action-grid');
        if (isEmailVariant) {
          outActs.append(
            btnWithIcon('mail', 'Open in Gmail Composer & Send', () => {
              compose(lead, null, null, {
                subject: subjField.lastChild.value.trim(),
                body: bodyField.lastChild.value
              });
            })
          );
        }
        outActs.append(
          btnWithIcon('copy', 'Copy Message', async () => {
            const textToCopy = isEmailVariant
              ? `${subjField.lastChild.value.trim()}\n\n${bodyField.lastChild.value}`
              : bodyField.lastChild.value;
            try {
              await navigator.clipboard.writeText(textToCopy);
              report('Copied outreach message to clipboard.');
            } catch {}
          }, 'btn-soft')
        );

        outSec.append(outHead, execBox);
        if (subjField) outSec.append(subjField);
        outSec.append(bodyField, outActs);

        auditCard.append(scoreGrid, stackSec, findSec, outSec);
      }
      tabBody.append(auditCard);
    } else if (dossierTab === 'solution') {
      if ((isSolutionPackStale(lead.solutionPack, activePersona, activeAddedTools) || lead.solutionPack?.evidenceSignature!==evidenceSolutionSignature(lead))) {
        lead.solutionPack = buildEvidenceSolutionPack(lead, settings, getUserTierLevel(), lead.solutionPack);
      }
      const pack = lead.solutionPack;
      const allTasks = (pack.phases || []).flatMap(p => p.tasks || []);
      const doneTasks = allTasks.filter(t => t.done).length;

      const solCard = create('article', '', 'surface dossier-card full');
      const solHead = create('div', '', 'heading');
      solHead.style.margin = '0';
      const solTitleWrap = create('div');
      solTitleWrap.append(
        create('h2', `Evidence-based solution plan for ${lead.name}`),
        create('p', 'A practical roadmap built from recorded audit findings and your own observations.', 'small')
      );
      const solTopActs = create('div', '', 'actions sol-top-actions');
      const progPill = create('span', `${doneTasks}/${allTasks.length} tasks done`, 'pill');
      const regenPackBtn = btnWithIcon('refresh', `Rebuild for ${activePersona.label}`, () => {
        lead.solutionPack = buildEvidenceSolutionPack(lead, settings, getUserTierLevel(), lead.solutionPack);
        persist();
        report(`Rebuilt evidence-based ${activePersona.label} Solution Pack for ${lead.name}.`);
      }, 'btn-soft');
      const solTierLevel = getUserTierLevel();
      const downloadPackBtn = btnWithIcon('fileText', `Download Solution Pack (.html)${solTierLevel < 4 ? ' [Agency+]' : ''}`, () => {
        if (!requireTier(4, 'Downloadable HTML Client Solution Pack', 'Export a standalone, client-ready HTML turnaround proposal on Premium (Agency) and Diamond plans.')) return;
        const htmlDoc = buildSolutionPackHtml(pack, lead, settings);
        const url = URL.createObjectURL(new Blob([htmlDoc], { type: 'text/html;charset=utf-8' }));
        const a = create('a');
        const slug = (lead.name || 'client').toLowerCase().replace(/[^a-z0-9]+/g, '-');
        a.href = url;
        a.download = `${slug}-solution-pack.html`;
        document.body.append(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        report(`Downloaded ${slug}-solution-pack.html.`);
      }, true);
      downloadPackBtn.disabled=!pack.matrix.length;
      solTopActs.append(progPill, regenPackBtn, downloadPackBtn);
      solHead.append(solTitleWrap, solTopActs);

      // 1. 4-Phase Implementation Roadmap Grid (Tier-Aware)
      const phasesSec = create('div', '', 'ai-section stack');
      phasesSec.append(create('h3', '1. Phased Implementation Plan (Interactive Delivery Checklist)'));
      if (solTierLevel === 1) {
        const lockBanner = create('div', '', 'pitch-banner');
        const lockCopy = create('div', '', 'pitch-banner-copy');
        const lockH3 = create('h3');
        lockH3.append(iconEl('lock', 16), document.createTextNode('Client Solution Pack Unlocks on Silver (Starter) & Gold (Pro)'));
        lockCopy.append(
          lockH3,
          create('p', 'Upgrade to Silver ($29/mo) for Phase 1 Quick Wins, Gold ($79/mo) for the full 4-Phase Roadmap & ROI Matrix, or Agency ($199/mo) for downloadable HTML client proposals.')
        );
        lockBanner.append(lockCopy, btnWithIcon('crown', 'Unlock Solution Pack', () => requireTier(2, 'Client Solution Pack & 4-Phase Roadmap')));
        phasesSec.append(lockBanner);
      } else {
        const phasesGrid = create('div', '', 'phases-grid');
        const visiblePhases = solTierLevel === 2 ? (pack.phases || []).slice(0, 1) : (pack.phases || []);
        for (const phase of visiblePhases) {
          const pCard = create('div', '', 'phase-card');
          const pTop = create('div', '', 'heading');
          pTop.style.margin = '0';
          const pDone = (phase.tasks || []).filter(t => t.done).length;
          pTop.append(create('span', phase.badge, 'pill'), create('small', `${pDone}/${(phase.tasks || []).length} done`, 'small'));
          const pTitle = create('h3', phase.title);
          const pGoal = create('p', phase.goal, 'small');
          pGoal.style.margin = '0';

          const tList = create('div', '', 'phase-task-list');
          for (const task of phase.tasks || []) {
            const lbl = create('label', '', 'phase-task' + (task.done ? ' done' : ''));
            const cb = create('input');
            cb.type = 'checkbox';
            cb.checked = Boolean(task.done);
            cb.onchange = () => {
              task.done = cb.checked;
              persist();
            };
            lbl.append(cb, create('span', task.text));
            tList.append(lbl);
          }

          const deliv = create('div', '', 'phase-deliv');
          deliv.append(create('strong', 'Deliverables: '), document.createTextNode(phase.deliverables));
          pCard.append(pTop, pTitle, pGoal, tList, deliv);
          phasesGrid.append(pCard);
        }
        phasesSec.append(phasesGrid);
        if (solTierLevel === 2) {
          const proBanner = create('div', '', 'pitch-banner');
          const proCopy = create('div', '', 'pitch-banner-copy');
          const proH3 = create('h3');
          proH3.append(iconEl('crown', 16), document.createTextNode('Phases 2–4 & Full Problem-to-ROI Matrix Require Gold (Pro)'));
          proCopy.append(proH3, create('p', 'Upgrade to Gold (Pro) to unlock Phases 2–4 (Conversion Overhaul, Local SEO Authority & Growth Automation) plus the full Problem → Solution → ROI Matrix.'));
          proBanner.append(proCopy, btnWithIcon('crown', 'Unlock All 4 Phases', () => requireTier(3, 'Full 4-Phase Implementation Roadmap')));
          phasesSec.append(proBanner);
        }
      }

      // 2. Problem -> Solution -> Expected Client ROI Matrix (Desktop Table + Mobile Cards)
      const matrixSec = create('div', '', 'ai-section stack');
      matrixSec.append(create('h3', `2. Discovered Problems → Solutions → Expected outcome (${pack.matrix?.length || 0} items)`));
      const mWrap = create('div', '', 'data-table-wrap sol-matrix-table');
      const mTable = create('table', '', 'data-table');
      const mHead = create('thead');
      mHead.innerHTML = '<tr><th>Problem Discovered</th><th>Proposed Solution</th><th>Expected Client Outcome</th><th>Phase</th></tr>';
      const mBody = create('tbody');
      const mCards = create('div', '', 'sol-matrix-cards');
      for (const row of pack.matrix || []) {
        const tr = create('tr');
        const tdProb = create('td'); tdProb.append(create('strong', row.problem));
        const tdSol = create('td', row.solution);
        const tdOut = create('td', row.expectedOutcome);
        const tdPh = create('td'); tdPh.append(create('span', row.phase, 'pill neutral'));
        tr.append(tdProb, tdSol, tdOut, tdPh);
        mBody.append(tr);

        const mc = create('div', '', 'sol-matrix-card');
        const mcTop = create('div', '', 'actions');
        mcTop.append(create('span', row.phase, 'pill neutral'));
        mc.append(
          mcTop,
          create('strong', row.problem),
          create('p', row.solution),
          create('div', `Expected outcome: ${row.expectedOutcome}`, 'sol-matrix-roi')
        );
        mCards.append(mc);
      }
      mTable.append(mHead, mBody);
      mWrap.append(mTable);
      matrixSec.append(mWrap, mCards);

      // 3. Ready-to-Send "When Client Replies" Follow-Up Proposal
      const propSec = create('div', '', 'ai-section stack');
      const propHead = create('div', '', 'heading');
      propHead.style.margin = '0';
      const propBadge = create('span', '', 'pill');
      propBadge.append(iconEl('check', 12), document.createTextNode('Editable · Ready for Client Reply'));
      propHead.append(create('h3', '3. Client Reply Follow-Up Proposal Message'), propBadge);

      const propSubj = field('Follow-Up Proposal Subject (Editable)', 'solSubj', pack.replyProposalSubject, { maxLength: 160 });
      const propBody = field('Phased Solution Proposal Body (Editable — send when client asks for details)', 'solBody', pack.replyProposalBody, { type: 'textarea', maxLength: 16000 });
      propBody.lastChild.style.minHeight = '260px';
      propBody.lastChild.style.lineHeight = '1.6';

      const savePropEdits = () => {
        pack.replyProposalSubject = propSubj.lastChild.value.trim();
        pack.replyProposalBody = propBody.lastChild.value;
        if (currentUser?.id) {
          notifyLocalLeadCacheFallback(writeLocalLeadCache(currentUser.id, leads));
          syncWorkspaceToServer();
        }
      };
      propSubj.lastChild.onchange = savePropEdits;
      propBody.lastChild.onchange = savePropEdits;

      const propActs = create('div', '', 'dossier-action-grid');
      propActs.append(
        btnWithIcon('mail', 'Send Proposal in Gmail Composer', () => {
          savePropEdits();
          compose(lead, null, null, {
            subject: pack.replyProposalSubject,
            body: pack.replyProposalBody
          });
        }),
        btnWithIcon('copy', 'Copy Proposal Message', async () => {
          savePropEdits();
          try {
            await navigator.clipboard.writeText(`${pack.replyProposalSubject}\n\n${pack.replyProposalBody}`);
            report('Copied 4-phase Solution Pack proposal to clipboard.');
          } catch {}
        }, 'btn-soft')
      );
      propSec.append(propHead, propSubj, propBody, propActs);

      if(!pack.matrix.length){solCard.append(solHead,empty('shieldCheck','No recorded issues to plan yet','Review the business website or add a confirmed observation in AI Analysis.'),button('Review website',()=>{dossierTab='audit';renderBusinessPage();},'btn-soft'));} else solCard.append(solHead, phasesSec, matrixSec, propSec);
      tabBody.append(solCard);
    } else if (dossierTab === 'tech') {
      const platCard=create('article','','surface dossier-card full');
      platCard.append(create('h2','Detected technology'),create('p','Evidence from the reviewed public website. Absence of a detection is not proof that the tool is absent.','small'));
      const rows=create('div','','dossier-tech-grid');
      for(const [label,value] of [['Website platform',lead.platform],['Detected tools',(lead.techStack||[]).join(', ')],['Email & CRM',lead.emailMarketingCrm],['E-commerce',lead.ecommercePlatform],['Newsletter',lead.newsletterPlatform],['Forms',(lead.forms||[]).length?String(lead.forms.length)+' detected':'']])rows.append(kvItem(label,value||'Not detected'));
      platCard.append(rows);
      if(lead.shopifyMeta)platCard.append(kvItem('Store details',[lead.shopifyMeta.myshopifyDomain,lead.shopifyMeta.themeName,lead.shopifyMeta.currency].filter(Boolean).join(' · ')||'Not detected'));
      tabBody.append(platCard,dossierEvidenceFindings(lead,['bugs','performance','security','seo']));
    } else if (dossierTab === 'socials') {
      const webCard = create('article', '', 'surface dossier-card');
      webCard.append(create('h2','Social profiles'),create('p','Public profiles linked from the reviewed website. Links not detected may still exist.','small'));
      const reviewLink=button('Review website',()=>{dossierTab='audit';renderBusinessPage();},'btn-soft');
      webCard.append(reviewLink);
      const socialDefs = [
        ['instagram', 'Instagram', lead.instagram],
        ['facebook', 'Facebook', lead.facebook],
        ['linkedin', 'LinkedIn', lead.linkedin],
        ['tiktok', 'TikTok', lead.tiktok],
        ['twitter', 'X / Twitter', lead.twitter],
        ['youtube', 'YouTube', lead.youtube]
      ];
      const socialsGrid = create('div', '', 'social-brand-grid');
      for (const [icoKey, label, href] of socialDefs) {
        if (href && /^https?:\/\//i.test(href)) {
          const a = create('a', '', 'social-brand-card linked');
          a.href = href;
          a.target = '_blank';
          a.rel = 'noreferrer';
          const left = create('span', '', 'social-brand-left');
          left.append(iconEl(icoKey, 16), document.createTextNode(label));
          a.append(left, iconEl('externalLink', 13));
          socialsGrid.append(a);
        } else {
          const div = create('div', '', 'social-brand-card missing');
          const left = create('span', '', 'social-brand-left');
          left.append(iconEl(icoKey, 16), document.createTextNode(label));
          div.append(left, create('span', lead.auditReport?'Not detected':'Not checked', 'pill neutral'));
          socialsGrid.append(div);
        }
      }
      const emailSource = lead.emailSources?.[lead.email];
      if (lead.email && /^https?:\/\//i.test(emailSource || '')) {
        const proof = create('a', `Source for ${lead.email}`, 'small');
        proof.href = emailSource;
        proof.target = '_blank';
        proof.rel = 'noopener noreferrer';
        webCard.append(proof);
      }
      webCard.append(create('small', 'Public social profiles', 'small'), socialsGrid);

      const sigCard = create('article', '', 'surface dossier-card');
      sigCard.append(create('h2', 'Digital Presence Signals & Missing Gaps'));
      const sig = lead.signals || {};
      const signalList = create('div', '', 'signal-list');
      const addSig = (label, ok) => {
        if (ok === undefined) return;
        const p = create('span', '', ok ? 'pill' : 'pill warn');
        p.append(iconEl(ok ? 'check' : 'x', 13), document.createTextNode(ok ? label : `Not detected: ${label}`));
        signalList.append(p);
      };
      if (lead.website) {
        addSig('HTTPS Security', sig.https ?? lead.website.startsWith('https://'));
        addSig('SEO Meta Description', sig.hasMetaDescription);
        addSig('Booking / Lead Form', sig.hasBookingOrForm);
        addSig('Live Chat / WhatsApp', sig.hasChatWidget);
        addSig('Analytics / Ad Pixel', sig.hasAnalytics);
        addSig('Product Reviews App', sig.hasReviewsApp);
      } else {
        addSig('Official Website', false);
      }
      if (!lead.email) addSig('Public Email', false);
      sigCard.append(signalList);
      sigCard.append(create('p','If a relevant profile or contact route is not linked, verify whether it exists before recommending it. Connecting existing channels can make it easier for customers to reach the business.','small'));
      tabBody.append(webCard, sigCard);
    } else if (dossierTab === 'insights') {
      const metaCard = create('article', '', 'surface dossier-card');
      metaCard.append(create('h2', 'Business information'));
      const kv = create('div', '', 'kv-grid');
      kv.append(
        kvItem('Star Rating & Reviews', [lead.rating && `${lead.rating} / 5`, lead.ratingInfo].filter(Boolean).join(' · ') || 'None'),
        kvItem('Operating Hours', lead.openHours || 'Not listed'),
        kvItem('Coordinates', (lead.latitude && lead.longitude) ? `${lead.latitude}, ${lead.longitude}` : 'Not listed'),
        kvItem('All Discovered Emails', [...new Set([lead.email, ...(lead.emails || [])].filter(Boolean))].join(', ') || 'None'),
        kvItem('Listing Source', website(lead.source, 'Open Listing') || 'Manual')
      );
      metaCard.append(kv);

      const histCard = create('article', '', 'surface dossier-card');
      histCard.append(create('h2', 'Outreach Conversations'));
      if (lead.threads?.length) {
        for (const conv of lead.threads) {
          const item = create('div', '', 'biz-mini');
          const info = create('div');
          info.append(create('h4', conv.subject), create('p', `To: ${conv.to || lead.email} · ${new Date(conv.time).toLocaleDateString()}`));
          item.append(info, button('Open in Inbox', () => { selectedInboxKey = threadKey(conv); location.hash = '#inbox'; }, 'btn-soft'));
          histCard.append(item);
        }
      } else {
        histCard.append(create('p', 'No outreach emails sent to this business yet.', 'small'));
      }
      tabBody.append(metaCard, histCard);
    } else if (dossierTab === 'activity') {
      const activityCard = create('article', '', 'surface dossier-card full lead-activity-card');
      const activityHead = create('div', '', 'dossier-card-head');
      const activityTitle = create('div', '', 'dossier-card-title');
      activityTitle.append(iconEl('list', 18), create('h2', 'Activity & touchpoints'));
      const refreshActivityBtn = button('Refresh replies', async event => {
        const btn = event.currentTarget;
        btn.disabled = true;
        try {
          await Promise.allSettled((lead.threads || []).map(conversation => syncThread(lead, conversation)));
          persist();
          report('Activity timeline refreshed from Gmail.');
          renderBusinessPage();
        } finally { btn.disabled = false; }
      }, 'btn-soft');
      refreshActivityBtn.disabled = !account.mailbox;
      activityHead.append(activityTitle, refreshActivityBtn);

      const noteForm = create('form', '', 'lead-activity-note-form');
      const noteInput = create('textarea');
      noteInput.name = 'activityNote';
      noteInput.rows = 3;
      noteInput.maxLength = 2000;
      noteInput.placeholder = 'Add a note about this lead…';
      noteInput.setAttribute('aria-label', 'Add a note to this lead’s activity timeline');
      const noteStatus = create('span', '', 'small');
      const addNoteBtn = button('Add note', null, true);
      addNoteBtn.type = 'submit';
      noteForm.append(noteInput, addNoteBtn, noteStatus);
      noteForm.onsubmit = event => {
        event.preventDefault();
        const text = noteInput.value.trim();
        if (!text) { noteStatus.textContent = 'Write a note first.'; return; }
        const createdAt = new Date().toISOString();
        lead.touchpoints ||= [];
        lead.touchpoints.push({ id: crypto.randomUUID(), type: 'note', text, created_at: createdAt });
        lead.touchpoints = lead.touchpoints.slice(-100);
        persist();
        noteInput.value = '';
        noteStatus.textContent = 'Note added.';
        renderBusinessPage();
      };

      const timeline=create('ol','','lead-activity-timeline');
      const events=buildLeadTimeline(lead,{threadMessages:(lead.threads||[]).map(thread=>({thread,messages:messages.get(threadKey(thread))||[]}))});
      if(!events.length)timeline.append(empty('clock','No activity recorded yet','Website reviews, AI analysis, notes and outreach will appear here.'));
      else for(const item of events.slice(0,100)){
        const row=create('li','','lead-activity-event is-'+item.type);
        const marker=create('span','','lead-activity-marker');marker.setAttribute('aria-hidden','true');
        const copy=create('div','','lead-activity-copy');
        copy.append(create('strong',item.title));if(item.detail)copy.append(create('p',item.detail));
        row.append(marker,copy,create('time',item.timestamp?new Date(item.timestamp).toLocaleString():'Date not recorded','small'));timeline.append(row);
      }
      activityCard.append(
        activityHead,
        create('p', account.mailbox
          ? 'A chronological record of website reviews, research, outreach and notes.'
          : 'Website reviews, research and notes appear here. Connect Gmail to sync replies.', 'small'),
        noteForm,
        timeline
      );
      tabBody.append(activityCard);
    } else if (dossierTab === 'ai') {
      const ownerId = currentUser?.id;
      const workflowKey = `${ownerId || ''}:${lead.id}`;
      if (!dossierAiWorkflows.has(workflowKey)) dossierAiWorkflows.set(workflowKey, {
        stage: lead.aiBrief?.pitchBody ? 'draft' : 'research', format: lead.aiBrief?.format || (lead.aiBrief?.pitchBody ? 'audit' : 'short'), busy: '', error: '', saveState: ''
      });
      const flow = dossierAiWorkflows.get(workflowKey);
      const stillOwned = () => currentUser?.id === ownerId && leads.includes(lead);
      const visible = () => stillOwned() && activeBusinessId === lead.id && location.hash === '#business' && dossierTab === 'ai';
      const hasDraft = Boolean(lead.aiBrief?.pitchBody?.trim());
      if (['draft', 'review'].includes(flow.stage) && !hasDraft) flow.stage = 'research';
      const aiCard = create('article', '', 'surface ai-workflow');
      const stages = [['research','Research','Check available evidence'],['analyze','Analyze','Choose your approach'],['draft','Draft','Edit and refine'],['review','Review & send','Prepare the email']];
      const top = create('div', '', 'ai-workflow-intro');
      top.append(create('h2', 'AI Analysis'), create('p', 'Turn business research into a personalized outreach email. You stay in control of every claim and every send.', 'small'));
      const steps = create('nav', '', 'ai-workflow-steps');
      steps.setAttribute('aria-label', 'AI Analysis progress');
      const go = stage => {
        if (flow.busy || (['draft','review'].includes(stage) && !lead.aiBrief?.pitchBody)) return;
        flow.stage = stage;
        flow.error = '';
        renderBusinessPage();
        document.getElementById('ai-workflow-stage-heading')?.focus({ preventScroll: true });
      };
      for (const [i, [key, label, desc]] of stages.entries()) {
        const selected = flow.stage === key;
        const step = create('button', '', 'ai-workflow-step' + (selected ? ' active' : ''));
        step.type = 'button';
        step.disabled = Boolean(flow.busy) || (['draft','review'].includes(key) && !hasDraft);
        if (selected) step.setAttribute('aria-current', 'step');
        const number = create('span', String(i + 1), 'ai-step-number');
        const labelWrap = create('span', '', 'ai-step-label');
        labelWrap.append(create('strong', label), create('small', desc));
        step.append(number,labelWrap);
        step.onclick = () => go(key);
        steps.append(step);
      }
      const notice = create('div', '', 'ai-workflow-notice');
      notice.setAttribute('role', 'status'); notice.setAttribute('aria-live','polite');
      if (flow.busy) notice.append(iconEl('refresh', 16), create('span', { scan: 'Scanning available website pages', generate: 'Preparing your analysis and draft', refine: 'Refining your edited email' }[flow.busy] + '…'));
      else if (flow.error) { notice.classList.add('error'); notice.setAttribute('role','alert'); notice.append(iconEl('alertCircle',16),create('span',flow.error)); }
      else if (lead.aiBrief?.analysisState === 'fallback') { notice.classList.add('warning'); notice.append(iconEl('alertCircle',16),create('span',lead.aiBrief.analysisNote || 'Rule-based draft. Review the evidence and claims before sending.')); }
      else if (hasDraft && lead.aiBrief.evidenceSignature!==evidenceSolutionSignature(lead)) { notice.classList.add('warning'); notice.append(iconEl('alertCircle',16),create('span','Website research may have changed since this draft. Review the latest evidence or generate an updated analysis.')); }
      else if (hasDraft) notice.append(iconEl('checkCircle',16),create('span',lead.aiBrief?.analysisNote || 'Draft ready for your review.'));
      else notice.hidden = true;
      const saveStatus = create('small', flow.saveState, 'ai-save-status');
      saveStatus.id = 'ai-draft-save-status'; saveStatus.setAttribute('role', 'status'); saveStatus.setAttribute('aria-live','polite');
      const heading = create('h3', '', 'ai-stage-heading'); heading.id = 'ai-workflow-stage-heading'; heading.tabIndex = -1;
      const pane = create('section', '', 'ai-workflow-pane'); pane.setAttribute('aria-labelledby',heading.id);
      function refreshVisible() { if (visible()) renderBusinessPage(); }
      async function saveAi() {
        if (!stillOwned()) return false;
        const cache = writeLocalLeadCache(ownerId, leads); notifyLocalLeadCacheFallback(cache);
        flow.saveState = 'Saving…';
        const statusNode = () => visible() ? document.getElementById('ai-draft-save-status') : null;
        if (statusNode()) statusNode().textContent = flow.saveState;
        try { await syncWorkspaceToServer(); flow.saveState = 'Saved to workspace'; }
        catch { flow.saveState = cache.saved ? 'Saved locally; server sync failed. Retry save.' : 'Not synced; keep this page open and retry save.'; }
        if (statusNode()) statusNode().textContent = flow.saveState;
        return flow.saveState === 'Saved to workspace';
      }
      async function runJob(type, job) {
        if (flow.busy || !stillOwned()) return;
        flow.busy = type; flow.error = ''; refreshVisible();
        try { await job(); }
        catch (error) { flow.error = error?.message || 'Something went wrong. Try again.'; }
        finally { flow.busy = ''; refreshVisible(); }
      }
      const scanCompleted = Boolean(lead.website && lead.crawledPages?.length && lead.websiteScanStatus !== 'unavailable');
      const evidence = lead.aiBrief?.evidence;
      const manualEvidence = create('div', '', 'ai-research-grid');
      function metric(label, value, detail) {
        const card = create('div', '', 'ai-research-metric'); card.append(create('small',label),create('strong',value),create('p',detail,'small')); return card;
      }
      function proofDetails() {
        const details = create('details', '', 'ai-workflow-details');
        details.append(create('summary', 'View captured evidence and optional attachments'),renderResearchEvidenceSection(lead));
        return details;
      }
      function stepActions(previous, next, primaryLabel, callback) {
        const actions = create('div', '', 'ai-workflow-actions');
        if (previous) actions.append(button('Back', () => go(previous), true));
        if (next) actions.append(btnWithIcon('arrowRight',primaryLabel || 'Continue',callback || (() => go(next))));
        return actions;
      }
      if (flow.stage === 'research') {
        heading.textContent = '1. Check your research';
        pane.append(heading, create('p', 'Use the latest website review, captured evidence and saved lead details. Unknown information is not proof of a problem.', 'small'));
        manualEvidence.append(metric('Website', lead.website ? (scanCompleted ? 'Scanned' : 'Not checked') : 'Not captured', scanCompleted ? `${lead.crawledPages.length} captured page(s)` : 'Do not treat missing data as a confirmed problem.'), metric('Website audit', lead.auditReport?.overallScore != null ? `${lead.auditReport.overallScore}/100` : 'Not available', 'Audit findings are included when present.'), metric('Email contact', lead.email ? (lead.mxValid ? 'Domain verified' : 'Captured') : 'Not captured', 'A verified mail domain does not guarantee delivery.'));
        pane.append(manualEvidence);
        const scan=btnWithIcon('shieldCheck',scanCompleted?'Refresh website review':'Review website',()=>runJob('scan',async()=>{
          if(!await runDossierWebsiteReview(lead,lead.website))throw new Error('Website review could not finish. Open Website Audit to correct the URL or retry.');
        }),'btn-soft');
        scan.disabled=!lead.website||Boolean(flow.busy)||Boolean(reviewState?.busy);
        const actions = stepActions(null,'analyze','Continue to analysis'); actions.prepend(scan);
        if (flow.busy) for (const btn of actions.querySelectorAll('button')) btn.disabled = true;
        pane.append(actions,proofDetails());
      } else if (flow.stage === 'analyze') {
        heading.textContent = '2. Generate your analysis';
        pane.append(heading,create('p', 'Choose the email style. Additional context is optional; use only evidence and offers you can stand behind.', 'small'));
        const personaLine = create('div', '', 'ai-persona-summary');
        personaLine.append(iconEl(activePersona.icon || 'sparkles',18),create('div',`Active persona: ${activePersona.title}`),create('span',activeModuleKeys.map(key=>PERSONA_TOOL_MODULES[key]?.shortLabel).filter(Boolean).join(' · '),'small'));
        pane.append(personaLine);
        const formatField = selectField('Outreach email style','aiPitchFormat',{short:'Short cold email — recommended',audit:'Detailed audit report'},flow.format);
        formatField.lastChild.onchange = () => { flow.format = formatField.lastChild.value; };
        pane.append(formatField);
        const advanced = create('details', '', 'ai-workflow-details');
        advanced.open = Boolean(lead.userSpottedIssues || lead.aiExtraContext);
        const issuesField = field('Issues you personally noticed (optional)','userSpottedIssues',lead.userSpottedIssues || '',{type:'textarea',maxLength:2000,placeholder:'e.g. The contact button is difficult to find.'});
        const extraField = field('Offer, proof or tone instructions (optional)','aiExtraContext',lead.aiExtraContext || '',{type:'textarea',maxLength:1500,placeholder:'e.g. Use a friendly tone and offer a short walkthrough.'});
        issuesField.lastChild.onchange = () => { lead.userSpottedIssues = issuesField.lastChild.value.trim(); void saveAi(); };
        extraField.lastChild.onchange = () => { lead.aiExtraContext = extraField.lastChild.value.trim(); void saveAi(); };
        const presets = create('div', '', 'preset-pills');
        for (const snippet of ['Use a concise, consultative tone','Offer a short walkthrough','Suggest a homepage mockup only if appropriate']) {
          const chip = button(snippet, () => { const value = extraField.lastChild.value.trim(); extraField.lastChild.value = value ? `${value}\n${snippet}` : snippet; lead.aiExtraContext = extraField.lastChild.value.trim(); void saveAi(); }, 'btn-soft');
          presets.append(chip);
        }
        advanced.append(create('summary','Optional personalization'),issuesField,extraField,presets);
        pane.append(advanced);
        const generate = btnWithIcon('sparkles',hasDraft ? 'Generate new analysis' : 'Generate analysis & draft', () => {
          lead.userSpottedIssues = issuesField.lastChild.value.trim(); lead.aiExtraContext = extraField.lastChild.value.trim(); flow.format = formatField.lastChild.value;
          if (lead.aiExtraContext && !requireTier(3,'Custom AI Instructions & Prompt Refinement','Custom instructions are available on Gold (Pro) and above.')) return;
          const payload = { ...lead }; delete payload.aiBrief; delete payload.solutionPack;
          const previous = hasDraft ? { subject:lead.aiBrief.pitchSubject, body:lead.aiBrief.pitchBody } : null;
          void runJob('generate',async () => {
            const result = await api('/api/analyze',{lead:payload,userIssues:lead.userSpottedIssues,extraContext:lead.aiExtraContext,senderSettings:getPersonaSettingsPayload(),format:flow.format});
            if (!stillOwned()) return;
            if (!result?.pitchBody || !result?.pitchSubject) throw new Error('Analysis returned no usable email draft. Try again.');
            if (result.enrichedData && result.enrichedData.websiteScanStatus !== 'unavailable') applyEnrichmentToItem(lead,result.enrichedData);
            if (result.auditReport && !lead.auditReport) lead.auditReport=result.auditReport;
            lead.aiBrief={...result,evidenceSignature:evidenceSolutionSignature(lead),...(previous ? {previousDraft:previous}: {})};
            logDossierEvent(lead,'research_completed','AI analysis prepared',result.analysisState==='fallback'?'Rule-based draft prepared for review.':'Business evidence and outreach draft prepared.');
            flow.stage='draft'; await saveAi();
          });
        });
        generate.disabled=Boolean(flow.busy);
        if (flow.busy) for (const input of advanced.querySelectorAll('input,textarea,button')) input.disabled=true;
        formatField.lastChild.disabled=Boolean(flow.busy);
        if (hasDraft) pane.append(create('small','Generating a new analysis keeps the previous email draft available for undo.','small'));
        const actions=stepActions('research',null); actions.append(generate); pane.append(actions);
      } else if (flow.stage === 'draft') {
        heading.textContent = '3. Edit your outreach draft';
        pane.append(heading,create('p','Review the suggestions, edit the email directly, or ask AI to refine your current edited text. Nothing sends from this screen.','small'));
        const cols=create('div','','ai-draft-grid');
        const editor=create('div','','ai-workflow-block');
        const editorHead=create('div','','ai-editor-head');
        const count=create('small','','small');
        editorHead.append(create('h4',lead.aiBrief.format === 'short' ? 'Short cold email' : 'Outreach email'),count);
        const subj=field('Subject','aiPitchSubj',lead.aiBrief.pitchSubject,{maxLength:160});
        const body=field('Email body','aiPitchBody',lead.aiBrief.pitchBody,{type:'textarea',maxLength:16000});
        body.lastChild.classList.add('ai-email-editor');
        const captureEdits=()=> {lead.aiBrief.pitchSubject=subj.lastChild.value.trim();lead.aiBrief.pitchBody=body.lastChild.value;count.textContent=`${body.lastChild.value.trim().split(/\s+/).filter(Boolean).length} words`;};
        captureEdits();
        subj.lastChild.oninput=captureEdits;body.lastChild.oninput=captureEdits;
        subj.lastChild.onchange=()=>void saveAi();body.lastChild.onchange=()=>void saveAi();
        subj.lastChild.disabled=body.lastChild.disabled=Boolean(flow.busy);
        const refineField=field('Refine this email (optional)','quickRefine','',{placeholder:'e.g. Make this shorter and warmer.',maxLength:1500});
        const refine=btnWithIcon('sparkles','Refine email',()=>{
          captureEdits();const instruction=refineField.lastChild.value.trim();
          if (!instruction) {refineField.lastChild.focus();return;}
          if(!requireTier(3,'AI Draft Refinement','Refine the current email on Gold (Pro) and above.')) return;
          const original={subject:lead.aiBrief.pitchSubject,body:lead.aiBrief.pitchBody};
          void runJob('refine',async()=>{
            const result=await api('/api/analyze',{action:'refine',draft:original,instruction,lead:{website:lead.website,signals:lead.signals,crawledPages:lead.crawledPages,searchRank:lead.searchRank,rating:lead.rating,openHours:lead.openHours,auditReport:lead.auditReport}});
            if(!stillOwned())return;
            if(!result?.pitchSubject || !result?.pitchBody)throw new Error('Refinement returned an incomplete draft. Your edits are unchanged.');
            lead.aiBrief.previousDraft=original;lead.aiBrief.pitchSubject=result.pitchSubject;lead.aiBrief.pitchBody=result.pitchBody;lead.aiBrief.refinedAt=result.refinedAt;await saveAi();
          });
        },'btn-soft');
        refine.disabled=Boolean(flow.busy);refineField.lastChild.disabled=Boolean(flow.busy);
        const refineRow=create('div','','ai-refine-row');refineRow.append(refineField,refine);
        const editorActs=create('div','','actions');
        if(lead.aiBrief.previousDraft){const undo=button('Undo last draft change',async()=>{const previous=lead.aiBrief.previousDraft;lead.aiBrief.pitchSubject=previous.subject;lead.aiBrief.pitchBody=previous.body;delete lead.aiBrief.previousDraft;await saveAi();refreshVisible();},true);undo.disabled=Boolean(flow.busy);editorActs.append(undo);}
        const saveButton=button('Save edits',async()=>{captureEdits(); await saveAi();},true);saveButton.disabled=Boolean(flow.busy);editorActs.append(saveButton,saveStatus);
        editor.append(editorHead,subj,body,refineRow,editorActs);
        const findings=create('div','','ai-workflow-block ai-findings'); findings.append(create('h4','Analysis & suggested opportunities'),create('p',lead.aiBrief.overview || 'No overview returned.','small'));
        const gapList=create('ul','','ai-findings-list');for(const gap of lead.aiBrief.gaps || [])gapList.append(create('li',gap));findings.append(gapList);
        if(lead.aiBrief.angle)findings.append(create('h4','Recommended strategy'),create('p',lead.aiBrief.angle,'small'));
        if(evidence?.observed?.length){const observed=create('details','','ai-workflow-details');const list=create('ul','','ai-findings-list');for(const item of evidence.observed)list.append(create('li',`${item.label}: ${item.value} (${item.source})`));observed.append(create('summary','Recorded evidence'),list);findings.append(observed);}
        if(evidence?.unknown?.length){const unknown=create('details','','ai-workflow-details');const list=create('ul','','ai-findings-list');for(const item of evidence.unknown)list.append(create('li',item));unknown.append(create('summary','Not checked or unverified'),list);findings.append(unknown);}
        if(lead.aiBrief.userIssues?.length){const list=create('ul','','ai-findings-list');for(const issue of lead.aiBrief.userIssues)list.append(create('li',issue));findings.append(create('h4','Your reported observations'),list);}
        cols.append(editor,findings);pane.append(cols);
        const actions=stepActions('analyze','review','Review email',()=>{captureEdits();if(!lead.aiBrief.pitchSubject.trim()||!lead.aiBrief.pitchBody.trim()){report('Add a subject and email body first.',true);return;}void saveAi();go('review');});
        if(flow.busy)for(const btn of actions.querySelectorAll('button'))btn.disabled=true;pane.append(actions);
      } else if (flow.stage === 'review') {
        heading.textContent='4. Review before sending';
        pane.append(heading,create('p','Confirm the recipient and every claim. Attach proof only when it supports the message. The next step opens your existing email composer, where you can review again before sending.','small'));
        const summary=create('div','','ai-workflow-block ai-review-summary');
        summary.append(create('small','TO'),create('strong',lead.email || 'No email captured — add a verified recipient in the composer'),create('small','SUBJECT'),create('strong',lead.aiBrief.pitchSubject || 'No subject'),create('div',lead.aiBrief.pitchBody,'pitch-preview'));
        pane.append(summary,proofDetails());
        const follow=lead.aiBrief.followUpMessage;
        if(follow){const details=create('details','','ai-workflow-details');details.append(create('summary','Optional follow-up email'),create('div',follow,'pitch-preview'),btnWithIcon('copy','Copy follow-up',async()=>{try{await navigator.clipboard.writeText(follow);report('Follow-up copied.');}catch{}},'btn-soft'));pane.append(details);}
        const valid=Boolean(lead.aiBrief.pitchSubject?.trim()&&lead.aiBrief.pitchBody?.trim());
        const composer=btnWithIcon('mail','Open email composer',()=>compose(lead,null,null,{subject:lead.aiBrief.pitchSubject,body:lead.aiBrief.pitchBody}));composer.disabled=!valid;
        const bundle=btnWithIcon('fileText','Open composer with evidence',e=>launchComposeWithFullAiBundle(lead,e.currentTarget,{subject:lead.aiBrief.pitchSubject,body:lead.aiBrief.pitchBody}),'btn-soft');bundle.disabled=!valid;
        const copy=btnWithIcon('copy','Copy draft',async()=>{try{await navigator.clipboard.writeText(`${lead.aiBrief.pitchSubject}\n\n${lead.aiBrief.pitchBody}`);report('Draft copied.');}catch{}},true);
        const pack=btnWithIcon('folder','Build solution pack',()=>{lead.solutionPack=buildEvidenceSolutionPack(lead,settings,getUserTierLevel(),lead.solutionPack);dossierTab='solution';persist();},true);
        const actions=stepActions('draft',null);actions.append(composer,bundle,copy,pack);pane.append(actions);
      }
      aiCard.append(top,steps,notice,pane);tabBody.append(aiCard);
    } else if (dossierTab === 'timeline') {
      // Auto-hydrate any uncached Gmail threads for this lead so replies appear in the timeline
      const uncachedConvs = account.mailbox
        ? (lead.threads || []).filter(conv => conv.mailbox === account.mailbox && !messages.has(threadKey(conv)) && !dossierTimelineHydrating.has(threadKey(conv)))
        : [];
      if (uncachedConvs.length) {
        uncachedConvs.forEach(conv => dossierTimelineHydrating.add(threadKey(conv)));
        Promise.allSettled(uncachedConvs.map(conv => syncThread(lead, conv))).then(() => {
          uncachedConvs.forEach(conv => dossierTimelineHydrating.delete(threadKey(conv)));
          if (location.hash === '#business' && activeBusinessId === lead.id && dossierTab === 'timeline') {
            renderBusinessPage();
          }
        });
      }

      const timelineCard = create('article', '', 'surface dossier-card full dossier-timeline-card');
      const tHead = create('div', '', 'dossier-timeline-head');
      const tTitle = create('div', '', 'stack-xs');
      tTitle.append(
        create('h2', 'Business journey'),
        create('p', 'See when this business was saved, reviewed, researched and contacted.', 'small')
      );
      const tControls = create('div', '', 'actions');
      const sortBtn = button(dossierTimelineSort === 'desc' ? 'Order: Newest first' : 'Order: Oldest first', () => {
        dossierTimelineSort = dossierTimelineSort === 'desc' ? 'asc' : 'desc';
        renderBusinessPage();
      }, 'btn-soft');
      sortBtn.type = 'button';
      tControls.append(sortBtn);
      if (account.mailbox && (lead.threads || []).length) {
        const syncBtn = btnWithIcon('refresh', 'Sync Replies', async ev => {
          const btn = ev.currentTarget;
          btn.disabled = true;
          try {
            const mine = (lead.threads || []).filter(conv => conv.mailbox === account.mailbox);
            await Promise.allSettled(mine.map(conv => syncThread(lead, conv)));
            renderBusinessPage();
            report('Synced latest email replies for this lead.');
          } catch (err) {
            report(err.message || 'Could not sync replies.', true);
          } finally {
            btn.disabled = false;
          }
        }, 'btn-soft', 13);
        syncBtn.type = 'button';
        tControls.append(syncBtn);
      }
      tHead.append(tTitle, tControls);

      // Inline Add Note composer
      const noteForm = create('form', '', 'dossier-note-composer');
      const noteInput = create('textarea');
      noteInput.rows = 2;
      noteInput.maxLength = 2000;
      noteInput.placeholder = 'Log a call outcome, meeting takeaway, follow-up reminder, or internal note…';
      noteInput.setAttribute('aria-label', 'Add lead note');
      const noteFoot = create('div', '', 'dossier-note-composer-foot');
      noteFoot.append(create('small', 'Saved notes appear immediately in chronological order below.', 'small'));
      const addNoteBtn = btnWithIcon('plus', 'Add Note', null, 'agent-send-primary', 14);
      addNoteBtn.type = 'submit';
      noteFoot.append(addNoteBtn);
      noteForm.append(noteInput, noteFoot);
      noteForm.onsubmit = ev => {
        ev.preventDefault();
        const text = noteInput.value.trim();
        if (!text) return;
        lead.notes = [
          ...normalizeLeadNotes(lead.notes),
          { id: crypto.randomUUID(), text: text.slice(0, 2000), createdAt: Date.now() }
        ];
        persist();
        report('Note added to lead timeline.');
        renderBusinessPage();
      };

      const events = buildLeadTimeline(lead, {
        threadMessages: (lead.threads || []).map(conv => ({ thread: conv, messages: messages.get(threadKey(conv)) || [] })),
        sort: dossierTimelineSort
      });

      const summaryRow=create('div','','dossier-timeline-summary');
      for(const [label,types] of [['Website reviews',['audit_completed']],['Research',['research_completed']],['Outreach',['email_sent','reply_received','email_bounced']],['Notes',['note']]])summaryRow.append(kvItem(label,String(events.filter(e=>types.includes(e.type)).length)));
      const listEl = create('ol', '', 'lead-timeline-list');
      if (!events.length) {
        listEl.append(create('p', 'No activity yet. Send an email or add your first note above to start tracking touchpoints.', 'small'));
      } else {
        const iconByType = {
          email_sent: 'send',
          reply_received: 'messageCircle',
          email_bounced: 'alertTriangle',
          note: 'fileText',
          lead_saved: 'bookmark', audit_completed:'shieldCheck', website_resolved:'globe', research_completed:'sparkles', call_logged:'phone'
        };
        for (const evt of events) {
          const item = create('li', '', `lead-timeline-item is-${evt.type}`);
          const dot = create('span', '', 'lead-timeline-dot');
          dot.setAttribute('aria-hidden', 'true');
          dot.append(iconEl(iconByType[evt.type] || 'clock', 14));

          const body = create('div', '', 'lead-timeline-body');
          const rowTop = create('div', '', 'lead-timeline-top');
          const titleWrap = create('div', '', 'lead-timeline-title-wrap');
          titleWrap.append(create('strong', evt.title));
          if (evt.subtitle) titleWrap.append(create('span', evt.subtitle, 'lead-timeline-sub'));
          rowTop.append(titleWrap);
          const timeText = evt.timestamp ? new Date(evt.timestamp).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'Timestamp unavailable';
          rowTop.append(create('time', timeText, 'lead-timeline-time'));
          body.append(rowTop);

          if (evt.detail) {
            body.append(create('p', evt.detail, 'lead-timeline-detail'));
          }

          const rowActs = create('div', '', 'lead-timeline-actions');
          if (evt.thread && (evt.type === 'email_sent' || evt.type === 'reply_received' || evt.type === 'email_bounced')) {
            const openBtn = btnWithIcon('mail', 'Open in Inbox', () => {
              selectedInboxKey = threadKey(evt.thread);
              location.hash = '#inbox';
            }, 'btn-soft', 12);
            openBtn.type = 'button';
            rowActs.append(openBtn);
          }
          if (evt.deletable && evt.noteId) {
            const delBtn = btnWithIcon('trash', 'Delete note', () => {
              lead.notes = normalizeLeadNotes(lead.notes).filter(n => n.id !== evt.noteId);
              persist();
              report('Removed note from timeline.');
              renderBusinessPage();
            }, 'btn-soft lead-timeline-del', 12);
            delBtn.type = 'button';
            rowActs.append(delBtn);
          }
          if (rowActs.childNodes.length) body.append(rowActs);

          item.append(dot, body);
          listEl.append(item);
        }
      }

      timelineCard.append(tHead, summaryRow, noteForm, listEl);
      tabBody.append(timelineCard);
    }
    contentWrap.append(tabBody);
  }

  // Mobile Docked Bottom Dual CTA Bar (Screen 2)
  const mobDossierCta = create('div', '', 'mob-dossier-cta');
  mobDossierCta.append(
    button('Solution plan', () => {
      if ((isSolutionPackStale(lead.solutionPack, activePersona, activeAddedTools) || lead.solutionPack?.evidenceSignature!==evidenceSolutionSignature(lead))) {
        lead.solutionPack = buildEvidenceSolutionPack(lead, settings, getUserTierLevel(), lead.solutionPack);
      }
      dossierTab = 'solution';
      renderBusinessPage();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }, 'btn-soft'),
    btnWithIcon('sparkles', 'Generate AI Pitch', () => {
      dossierTab = 'ai';
      renderBusinessPage();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }, '', 14)
  );

  const nodes = [navBar, headerGrid, dossierDomainTrail, personaBar].filter(Boolean);
  const originBanner = renderChannelOriginBanner(lead);
  if (originBanner) nodes.push(originBanner);
  if (quickContactStrip.childNodes.length) nodes.push(quickContactStrip);
  nodes.push(contentWrap);
  dossierMain.append(...nodes);
  dossierWorkspace.append(dossierRail, dossierMain);
  container.replaceChildren(mobDossierBar, dossierWorkspace, mobDossierCta);
}

/* ---------------- EMAIL BROADCAST (Figma Email Broadcast) ---------------- */

function renderChannelOriginBanner(lead) {
  const cm = lead.channelMeta;
  const rm = lead.redditMeta;
  const rentedCheck = classifyRentedOrIntermediaryUrl(lead.website);
  if (!cm && !rm && !rentedCheck.isIntermediary) return null;

  let tone = '';
  let headline = '';
  let detail = '';
  const rightActs = create('div', '', 'actions');

  if (rm) {
    tone = 'blue';
    headline = `Reddit Buyer Signal · r/${rm.subreddit} (${rm.intentType}${rm.budgetHint ? ` · ${rm.budgetHint}` : ''})`;
    detail = rm.postTitle;
    if (rm.permalink) {
      const a = create('a', 'Open Reddit Post ↗', 'btn-soft');
      a.href = rm.permalink;
      a.target = '_blank';
      a.rel = 'noreferrer';
      a.style.cssText = 'text-decoration:none;font-size:12px;padding:6px 11px;border-radius:9px';
      rightActs.append(a);
    }
  } else if (cm?.channel === 'new_domain') {
    headline = `Newly Registered Domain · ${cm.certIssuedAt ? `SSL Issued ${cm.certIssuedAt}` : 'Live crt.sh Feed'}`;
    detail = 'Discovered via Certificate Transparency logs right as their SSL certificate went live — prime launch-readiness & SEO prospect.';
    if (cm.listingUrl) {
      const a = create('a', 'View SSL Certificate (crt.sh) ↗', 'btn-soft');
      a.href = cm.listingUrl;
      a.target = '_blank';
      a.rel = 'noreferrer';
      a.style.cssText = 'text-decoration:none;font-size:12px;padding:6px 11px;border-radius:9px';
      rightActs.append(a);
    }
  } else if (cm?.channel === 'job_board') {
    tone = 'blue';
    headline = `Actively Hiring · ${cm.openRole || 'Open Role Spotted'}`;
    detail = cm.resolvedStandaloneWebsite
      ? `2-Hop Resolver traced this job post to their corporate site (${cm.resolvedStandaloneWebsite}). Pitch done-for-you execution faster than hiring full-time.`
      : 'Click "Comb Site" to auto-trace their job board page to their standalone corporate website & decision-maker email.';
    if (cm.listingUrl) {
      const a = create('a', 'Open Job Post ↗', 'btn-soft');
      a.href = cm.listingUrl;
      a.target = '_blank';
      a.rel = 'noreferrer';
      a.style.cssText = 'text-decoration:none;font-size:12px;padding:6px 11px;border-radius:9px';
      rightActs.append(a);
    }
  } else if (['link_in_bio', 'directory', 'social_only'].includes(cm?.channel) || rentedCheck.isIntermediary) {
    tone = cm?.hasStandaloneSite ? '' : 'warn';
    const platName = cm?.rentedPlatform || rentedCheck.host || lead.platform || 'Rented Directory';
    headline = cm?.hasStandaloneSite
      ? `Discovered via ${platName} → Traced to ${cm.resolvedStandaloneWebsite}`
      : `Rented Platform Alert · Operating on ${platName} (No Standalone Website Confirmed)`;
    detail = cm?.hasStandaloneSite
      ? `2-Hop Comber located their standalone domain (${cm.resolvedStandaloneWebsite}) from their ${platName} profile.`
      : `This business relies on ${platName} instead of owning their own Google-indexed website or direct booking/storefront funnel.`;
    const targetHref = cm?.listingUrl || lead.source;
    if (targetHref && /^https?:\/\//i.test(targetHref)) {
      const a = create('a', `Open ${platName} Profile ↗`, 'btn-soft');
      a.href = targetHref;
      a.target = '_blank';
      a.rel = 'noreferrer';
      a.style.cssText = 'text-decoration:none;font-size:12px;padding:6px 11px;border-radius:9px';
      rightActs.append(a);
    }
  } else if (cm?.badgeLabel) {
    headline = `Discovery Signal · ${cm.badgeLabel}`;
    detail = lead.about || 'Omnichannel buyer-intent lead.';
  } else {
    return null;
  }

  const banner = create('div', '', 'channel-origin-banner' + (tone ? ` ${tone}` : ''));
  const main = create('div', '', 'channel-origin-main');
  const titleRow = create('strong');
  titleRow.append(iconEl('sparkles', 15), document.createTextNode(headline));
  main.append(titleRow, create('small', detail));
  banner.append(main);
  if (rightActs.childNodes.length) banner.append(rightActs);
  return banner;
}
function getBroadcastAudienceLeads(type) {
  return campaignAudience(leads, type, blocked, leadStatus);
}

function editTemplateModal(tpl = null) {
  if (!requireTier(3, 'Custom Email Templates & Broadcast Campaigns', 'Create and edit custom outreach templates and send batch campaigns on Gold (Pro) and above.')) return;
  const form = create('form', '', 'stack');
  const nameInput = field('Template Name', 'name', tpl?.name || '', { required: true, maxLength: 80, placeholder: 'e.g. Initial Introduction' });
  const descInput = field('Short Description', 'desc', tpl?.desc || '', { maxLength: 140, placeholder: 'e.g. Introduce your service to a new local lead' });
  const subjInput = field('Email Subject', 'subject', tpl?.subject || 'Quick introduction to {{business_name}}', { required: true, maxLength: 160 });
  const bodyInput = field('Email Body (supports {{business_name}}, {{city}}, {{industry}}, {{your_name}}, {{your_service}})', 'body', tpl?.body || 'Hi {{business_name}} team,\n\nI’m {{your_name}}...\n\nThanks,\n{{your_name}}', { type: 'textarea', required: true, maxLength: 16000 });
  bodyInput.lastChild.style.minHeight = '160px';

  const acts = create('div', '', 'actions');
  acts.append(create('button', tpl ? 'Save Template' : 'Create Template'));
  if (tpl && settings.templates.length > 1) {
    acts.append(button('Delete Template', () => {
      const idx = settings.templates.findIndex(t => t.id === tpl.id);
      if (idx !== -1) {
        settings.templates.splice(idx, 1);
        if (selectedBroadcastTplId === tpl.id) selectedBroadcastTplId = settings.templates[0]?.id || '';
        persist();
        dialog.close();
        report(`Deleted template "${tpl.name}".`);
      }
    }, 'danger'));
  }

  form.append(nameInput, descInput, subjInput, bodyInput, acts);
  form.onsubmit = event => {
    event.preventDefault();
    const values = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, v.trim()]));
    if (!values.name || !values.subject || !values.body) return;
    if (tpl) {
      Object.assign(tpl, values);
      campaignDrafts.delete(campaignDraftKey(currentUser?.id, tpl.id));
      report(`Updated template "${tpl.name}".`);
    } else {
      const created = { id: crypto.randomUUID(), ...values };
      settings.templates.push(created);
      selectedBroadcastTplId = created.id;
      report(`Created template "${created.name}".`);
    }
    persist();
    dialog.close();
  };
  show(tpl ? `Edit Template: ${tpl.name}` : 'New Email Template', form);
}

function enrollLeadsIntoSequence(seqId, targetLeads) {
  if (!Array.isArray(settings.sequences)) settings.sequences = [];
  let added = 0;
  for (const l of targetLeads) {
    if (!sequenceEligible(l, blocked)) continue;
    if (settings.sequences.length >= 100) break;
    if (settings.sequences.some(e => e.leadId === l.id && e.seqId === seqId && e.status === 'active')) continue;
    settings.sequences.unshift({
      id: crypto.randomUUID(),
      seqId,
      leadId: l.id,
      currentStep: 1,
      status: 'active',
      enrolledAt: Date.now(),
      nextDueAt: Date.now()
    });
    added++;
  }
  if (added > 0) persist();
  return added;
}

function advanceSequenceEnrollment(enrollment, seq, expectedStep = enrollment.currentStep) {
  if (enrollment.status !== 'active' || enrollment.currentStep !== expectedStep) return false;
  const lead = leads.find(l => l.id === enrollment.leadId);
  if (!sequenceEligible(lead, blocked)) {
    enrollment.status = 'paused_outcome';
    persist().catch(err => report(err.message, true));
    return false;
  }
  const nextStepNum = (enrollment.currentStep || 1) + 1;
  const nextStepObj = seq.steps.find(s => s.step === nextStepNum);
  const prevStepObj = seq.steps.find(s => s.step === enrollment.currentStep);
  if (!nextStepObj) {
    enrollment.status = 'completed';
    enrollment.completedAt = Date.now();
  } else {
    const dayDiff = Math.max(1, (nextStepObj.dayOffset || nextStepNum) - (prevStepObj?.dayOffset || 0));
    enrollment.currentStep = nextStepNum;
    enrollment.nextDueAt = Date.now() + dayDiff * 86400000;
  }
  persist().catch(err => report(err.message, true));
  return true;
}

function renderBroadcast() {
  const container = $('#broadcast-content');
  if (!container) return;

  const top = create('div', '', 'heading section-title');
  const titleWrap = create('div');
  titleWrap.append(
    create('h1', 'Campaigns & Calls'),
    create('p', 'Plan outreach, review due actions and log calls. Nothing is sent or dialed automatically from this workspace.')
  );
  const topActs = create('div', '', 'actions');
  topActs.append(
    btnWithIcon('search', 'Build List in B2B DB', () => {
      discoverMode = 'b2b';
      location.hash = '#discover';
      syncDiscoverModeUi();
    }, 'btn-soft'),
    btnWithIcon('plus', 'New Email Template', () => editTemplateModal(null))
  );
  top.append(titleWrap, topActs);

  const viewTabs = create('div', '', 'seq-tabs');
  for (const [vKey, ico, lbl] of [
    ['sequences', 'layers', 'Sequences'],
    ['broadcast', 'send', 'Email campaigns'],
    ['playbook', 'sparkles', 'Call playbook']
  ]) {
    const b = btnWithIcon(ico, lbl, () => { campaignView = vKey; renderBroadcast(); }, campaignView === vKey ? '' : 'btn-soft', 14);
    viewTabs.append(b);
  }

  if (campaignView === 'sequences') {
    const split = create('div', '', 'broadcast-grid');

    // Left: 5 Pre-Built Multichannel Sequences
    const seqCatalogCard = create('article', '', 'surface card-pad stack');
    seqCatalogCard.append(create('h2', 'Sequence templates'), create('p', 'Select a sequence, choose a target audience or folder, and enroll prospects.', 'small'));
    const currentSeq = SALES_SEQUENCES_CATALOG.find(s => s.id === selectedSeqId) || SALES_SEQUENCES_CATALOG[0];
    selectedSeqId = currentSeq.id;

    for (const seq of SALES_SEQUENCES_CATALOG) {
      const active = seq.id === selectedSeqId;
      const card = create('div', '', 'tpl-card' + (active ? ' active' : ''));
      card.setAttribute('role', 'button');
      card.tabIndex = 0;
      card.setAttribute('aria-pressed', String(active));
      const choose = () => { selectedSeqId = seq.id; renderBroadcast(); };
      card.onclick = choose;
      card.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); } };
      const h = create('div', '', 'heading');
      h.style.margin = '0 0 6px';
      h.append(create('strong', seq.name), create('span', seq.badge, 'pill'));
      card.append(h, create('p', seq.targetFit, 'small'));
      const stepsWrap = create('div', '', 'stack');
      stepsWrap.style.gap = '6px';
      if (active) {
        for (const st of seq.steps) {
          const sr = create('div', '', 'seq-step-row');
          sr.append(
            create('span', String(st.step), 'seq-step-num'),
            create('div', `Day ${st.dayOffset} · [${st.channel.toUpperCase()}] ${st.title}`)
          );
          stepsWrap.append(sr);
        }
        card.append(stepsWrap);
      }
      seqCatalogCard.append(card);
    }

    // Right: Enroll Leads + Execute Due Multichannel Touchpoints
    const rightCol = create('div', '', 'stack');
    const enrollCard = create('article', '', 'surface card-pad stack');
    enrollCard.append(create('h2', `Enroll Leads in "${currentSeq.name}"`));

    const allContactable = leads.filter(l => sequenceEligible(l, blocked));
    const hotLeads = allContactable.filter(l => scoreLead(l, settings, getUserTierLevel()).score >= 68);
    const folderNames = [...new Set(leads.map(l => (l.folder || '').trim()).filter(Boolean))];
    const audOpts = {
      hot: `Hot & Warm Leads — AI Score 68+ (${hotLeads.length})`,
      all_contactable: `All Contactable Leads — Email or Phone (${allContactable.length})`,
      ...Object.fromEntries(folderNames.map(f => [`folder:${f}`, `Folder: ${f} (${allContactable.filter(l => (l.folder || '').trim() === f).length})`]))
    };
    const audSel = selectField('Target Prospect List', 'seqAud', audOpts, 'hot');
    const enrollBtn = btnWithIcon('zap', 'Enroll Prospects into Sequence', () => {
      if (getUserTierLevel() < 3 && !requireTier(3, 'Multichannel Automated & Call Sequences', 'Launch multi-step Email + Cold Call + Social DM sequences on Gold (Pro) and above.')) return;
      const val = audSel.lastChild.value;
      const chosen = val === 'hot'
        ? hotLeads
        : val === 'all_contactable'
          ? allContactable
          : allContactable.filter(l => (l.folder || '').trim() === val.slice(7));
      if (!chosen.length) { report('No eligible leads in the selected list.', true); return; }
      const count = enrollLeadsIntoSequence(currentSeq.id, chosen);
      renderBroadcast();
      report(count ? `Enrolled ${count} prospect(s) into "${currentSeq.name}". Review each due step manually.` : 'No new enrollments: selected prospects are already active or the 100-record sequence limit was reached.');
    });
    enrollCard.append(audSel, enrollBtn);

    // Active Touchpoint Execution Queue
    const queueCard = create('article', '', 'surface card-pad stack');
    const activeEnrollments = (settings.sequences || []).filter(e => e.status === 'active');
    const eligibleEnrollments = activeEnrollments.filter(e => !sequencePauseReason(leads.find(l => l.id === e.leadId), blocked));
    const dueEnrollments = eligibleEnrollments.filter(item => !item.nextDueAt || item.nextDueAt <= Date.now());
    const heldCount = activeEnrollments.length - eligibleEnrollments.length;
    queueCard.append(
      create('h2', `Due Touchpoints (${dueEnrollments.length})`),
      create('p', 'Review each email, phone call or DM step. Leads with replies, declined requests or invalid contacts are held back.', 'small'),
      ...(heldCount ? [create('p', `${heldCount} enrollment(s) held because the lead is unavailable or outreach has stopped.`, 'small')] : [])
    );
    if (dueEnrollments.length) {
      const qWrap = create('div', '', 'stack');
      for (const enr of dueEnrollments.slice(0, 25)) {
        const lead = leads.find(l => l.id === enr.leadId);
        const seq = SALES_SEQUENCES_CATALOG.find(s => s.id === enr.seqId) || SALES_SEQUENCES_CATALOG[0];
        if (!lead || !sequenceEligible(lead, blocked)) continue;
        const expectedStep = enr.currentStep;
        const stepObj = seq.steps.find(s => s.step === enr.currentStep) || seq.steps[0];
        const row = create('div', '', 'seq-step-row');
        row.style.justifyContent = 'space-between';
        row.style.alignItems = 'center';
        const info = create('div');
        info.append(
          create('strong', `${lead.name} — Step ${stepObj.step}/${seq.steps.length}: ${stepObj.title}`),
          create('div', `${seq.name} · Channel: ${stepObj.channel.toUpperCase()} · ${lead.email || lead.phone || 'No direct contact'}`, 'small')
        );
        const acts = create('div', '', 'actions');
        if (stepObj.channel === 'email') {
          const emailAction = btnWithIcon('mail', 'Review email', () => {
            if (!sequenceEligible(lead, blocked) || !campaignAudience([lead], 'contactable', blocked, leadStatus).length || !account.mailbox) {
              report('A usable saved email and connected Gmail account are required.', true); return;
            }
            const step = enr.currentStep;
            compose(lead, null, null, {
              subject: interpolateTemplate(stepObj.subject || '', lead),
              body: interpolateTemplate(stepObj.body || '', lead),
              onSent: () => {
                if (enr.status === 'active' && enr.currentStep === step) advanceSequenceEnrollment(enr, seq);
              }
            });
          }, 'btn-soft', 13);
          emailAction.disabled = !account.mailbox || !campaignAudience([lead], 'contactable', blocked, leadStatus).length;
          acts.append(emailAction);
        } else if (stepObj.channel === 'call') {
          const callAction = btnWithIcon('phone', 'Call & Script', () => {
            openColdCallCockpit(lead, code => {
              if (code === 'booked_meeting' || code === 'wrong_number' || code === 'connected_followup') {
                enr.status = 'paused_outcome';
                persist().catch(err => report(err.message, true));
              } else advanceSequenceEnrollment(enr, seq, expectedStep);
              renderBroadcast();
            });
          }, '', 13);
          callAction.disabled = !validCallPhone(lead.phone) || lead.phoneStatus === 'invalid_phone';
          acts.append(callAction);
        } else {
          acts.append(btnWithIcon('copy', 'Copy DM', async () => {
            try { await navigator.clipboard.writeText(interpolateTemplate(stepObj.body || '', lead)); }
            catch { report('Could not copy the message.', true); return; }
            report(`Draft copied for ${lead.name}. Mark sent only after you send it yourself.`);
          }, 'btn-soft', 13));
          acts.append(button('Mark DM sent', () => {
            if (!window.confirm('Confirm you sent this DM to the selected business.')) return;
            advanceSequenceEnrollment(enr, seq, expectedStep); renderBroadcast();
          }, true));
        }
        acts.append(button('Skip step', () => { if (window.confirm('Skip this touchpoint without contacting the business?')) { advanceSequenceEnrollment(enr, seq, expectedStep); renderBroadcast(); } }, true));
        row.append(info, acts);
        qWrap.append(row);
      }
      queueCard.append(qWrap);
    } else if (eligibleEnrollments.length) {
      queueCard.append(create('p', 'Your remaining eligible touchpoints are scheduled for a later date.', 'small'));
    } else if (heldCount) {
      queueCard.append(create('p', 'No eligible touchpoints are due. Held leads will not be contacted from this queue.', 'small'));
    } else {
      queueCard.append(empty('layers', 'No active sequence touchpoints yet', 'Enroll a folder or your Hot AI-Scored leads above to start booking meetings.'));
    }

    rightCol.append(enrollCard, queueCard);
    split.append(seqCatalogCard, rightCol);
    container.replaceChildren(top, viewTabs, split);
    return;
  }

  if (campaignView === 'playbook') {
    const sampleLead = leads[0] || { name: 'Bright Smile Dental', city: 'Austin', industry: 'Dentists', searchRank: 26 };
    const pb = generateColdCallPlaybook(sampleLead, settings);
    const wrap = create('div', '', 'stack');
    const tipsGrid = create('div', '', 'playbook-strip');
    for (const tip of STARTER_LEADGEN_TIPS) {
      const c = create('article', '', 'playbook-card');
      c.append(create('h3', tip.title), create('p', tip.summary));
      tipsGrid.append(c);
    }
    const callGuide = create('article', '', 'surface card-pad stack');
    callGuide.append(
      create('h2', `Sample Cold Calling Script (Previewing: ${sampleLead.name})`),
      create('p', 'Open any lead\'s Dossier or Sequence step and click "Call & Script" to generate a live script customized to their exact audit findings.', 'small')
    );
    const sBox = create('div', '', 'call-script-box');
    for (const [k, v] of [['Opener', pb.opener], ['Observation Hook', pb.hook], ['Discovery Question', pb.qualifyQuestion], ['10-Min Meeting Close', pb.closeCta]]) {
      const step = create('div', '', 'call-script-step');
      step.append(create('small', k), create('div', v));
      sBox.append(step);
    }
    const bGrid = create('div', '', 'battlecard-grid');
    for (const ob of pb.objections) {
      const bc = create('div', '', 'battlecard');
      bc.append(create('strong', ob.objection), create('div', ob.response));
      bGrid.append(bc);
    }
    callGuide.append(sBox, bGrid);
    wrap.append(tipsGrid, callGuide);
    container.replaceChildren(top, viewTabs, wrap);
    return;
  }

  const grid = create('div', '', 'broadcast-grid');

  // Left: Email Templates as rich interactive cards
  const leftCard = create('article', '', 'surface card-pad');
  const leftHead = create('div', '', 'heading');
  leftHead.style.margin = '0';
  leftHead.append(create('h2', `Email Templates (${settings.templates.length})`), btnWithIcon('plus', 'Add', () => editTemplateModal(null), 'btn-soft', 14));
  leftCard.append(leftHead);

  const tplList = create('div', '', 'stack');
  const currentTpl = settings.templates.find(t => t.id === selectedBroadcastTplId) || settings.templates[0];
  if (!currentTpl) {
    leftCard.append(empty('mail', 'No templates', 'Create a template before preparing a campaign.'));
    grid.append(leftCard);
    container.replaceChildren(top, viewTabs, grid);
    return;
  }
  selectedBroadcastTplId = currentTpl.id;
  const tplStyles = [
    ['fileText', 'mint'],
    ['sparkles', 'blue'],
    ['megaphone', 'amber']
  ];

  settings.templates.forEach((tpl, idx) => {
    const [icoName, colorClass] = tplStyles[idx % tplStyles.length];
    const isActive = tpl.id === selectedBroadcastTplId;
    const card = create('article', '', 'tpl-card' + (isActive ? ' active' : ''));
    card.onclick = () => { selectedBroadcastTplId = tpl.id; renderBroadcast(); };

    const head = create('div', '', 'tpl-card-head');
    const left = create('div', '', 'tpl-pick-left');
    const badge = create('div', '', `tpl-badge ${colorClass}`);
    badge.append(iconEl(icoName, 19));
    const textWrap = create('div');
    textWrap.style.minWidth = '0';
    textWrap.append(create('strong', tpl.name), create('div', tpl.subject, 'tpl-subj'));
    left.append(badge, textWrap);
    head.append(left);
    if (isActive) {
      const selPill = create('span', '', 'pill');
      selPill.append(iconEl('check', 12), document.createTextNode('Selected'));
      head.append(selPill);
    }

    const snippet = create('p', tpl.desc || tpl.body.replace(/\s+/g, ' ').slice(0, 130), 'tpl-snippet');

    const foot = create('div', '', 'tpl-card-foot');
    const footActs = create('div', '', 'actions');
    footActs.onclick = e => e.stopPropagation();
    footActs.append(
      button(isActive ? 'Active in Composer' : 'Use Template', () => { selectedBroadcastTplId = tpl.id; renderBroadcast(); }, isActive ? 'btn-soft' : true),
      button('Edit', () => editTemplateModal(tpl), true)
    );
    if (settings.templates.length > 1) {
      footActs.append(button('Delete', () => {
        if (!window.confirm(`Delete the template "${tpl.name}"?`)) return;
        settings.templates.splice(idx, 1);
        campaignDrafts.delete(campaignDraftKey(currentUser?.id, tpl.id));
        if (selectedBroadcastTplId === tpl.id) selectedBroadcastTplId = settings.templates[0]?.id || '';
        persist();
        report(`Deleted template "${tpl.name}".`);
      }, 'danger'));
    }
    foot.append(footActs);

    card.append(head, snippet, foot);
    tplList.append(card);
  });
  leftCard.append(tplList);

  // Right: Create Campaign
  const rightCard = create('article', '', 'surface card-pad');
  rightCard.append(create('h2', 'Create Campaign'));

  const tplSelect = selectField('Select Template', 'tpl', Object.fromEntries(settings.templates.map(t => [t.id, t.name])), selectedBroadcastTplId);
  tplSelect.lastChild.onchange = e => { selectedBroadcastTplId = e.target.value; renderBroadcast(); };

  const allVerified = getBroadcastAudienceLeads('verified');
  const newOnly = getBroadcastAudienceLeads('new');
  const dueOnly = getBroadcastAudienceLeads('due');
  const shopifyOnly = getBroadcastAudienceLeads('shopify');

  const audSelect = selectField('Recipients', 'audience', {
    verified: `Mail-domain or reply verified (${allVerified.length})`,
    new: `Ready to Email / Not Contacted (${newOnly.length})`,
    due: `Follow-up Due Leads (${dueOnly.length})`,
    shopify: `Shopify Stores with Email (${shopifyOnly.length})`
  }, broadcastAudience);
  audSelect.lastChild.onchange = e => { broadcastAudience = e.target.value; renderBroadcast(); };

  const targetLeads = getBroadcastAudienceLeads(broadcastAudience);
  const draftKey = campaignDraftKey(currentUser?.id, currentTpl.id);
  const draft = campaignDrafts.get(draftKey) || { subject: currentTpl.subject, body: currentTpl.body, attachments: [] };
  campaignDrafts.set(draftKey, draft);
  const subjectInput = field('Subject template', 'subj', draft.subject);
  const bodyInput = field('Message template', 'body', draft.body, { type: 'textarea', maxLength: 16000 });
  subjectInput.lastChild.oninput = e => { draft.subject = e.target.value; };
  bodyInput.lastChild.oninput = e => { draft.body = e.target.value; };
  bodyInput.lastChild.style.minHeight = '140px';
  const broadcastAtts = createAttachmentPicker(draft.attachments || (draft.attachments = []));
  const consentLabel = create('label', '', 'small');
  consentLabel.style.cssText = 'display:flex;align-items:flex-start;gap:8px;cursor:pointer';
  const consentCheck = create('input');
  consentCheck.type = 'checkbox';
  consentCheck.style.cssText = 'width:auto;flex:0 0 auto;margin-top:3px';
  consentLabel.append(consentCheck, document.createTextNode(' I confirm these recipients have given permission to receive this campaign.'));
  const templateHint = create('p', 'Use {{business_name}}, {{city}}, {{industry}}, {{your_name}} and {{your_service}} for recipient-specific content.', 'small');

  const progressText = create('p', '', 'small');
  const activeBroadcastTier = getActiveTier();
  const agentConfig = { ...defaultAgentConfig, ...(settings.agentConfig || {}) };
  const configuredMailCap = Math.max(1, Math.min(1000, Number(agentConfig.bulkMailLimit) || 1000));
  const planMailCap = activeBroadcastTier.maxBroadcastRecipients === null
    ? 1000
    : Math.max(0, Number(activeBroadcastTier.maxBroadcastRecipients) || 0);
  const emailLimit = currentUser?.usage?.dailyEmailLimit;
  const emailsRemaining = emailLimit == null ? 1000 : Math.max(0, Number(emailLimit) - (Number(currentUser?.usage?.emailsToday) || 0));
  const effectiveMailCap = Math.min(configuredMailCap, planMailCap, emailsRemaining);
  const cappedLeads = targetLeads.slice(0, effectiveMailCap);
  const cappedForPlan = targetLeads.length > cappedLeads.length;
  if (cappedForPlan) {
    const reason = emailsRemaining <= Math.min(configuredMailCap, planMailCap)
      ? 'your remaining daily email allowance'
      : planMailCap <= configuredMailCap
        ? 'your plan’s per-campaign recipient limit'
        : 'the campaign cap in Settings';
    progressText.textContent = `This run is capped at ${cappedLeads.length} of ${targetLeads.length} eligible recipients by ${reason}. The rest remain unsent; start another campaign when eligible.`;
  }
  const sendBtn = button(
    broadcastSending
      ? 'Sending Campaign…'
      : `Send Campaign (${cappedLeads.length} of ${targetLeads.length})${activeBroadcastTier.level < 3 ? ' · Pro+' : ''}`,
    async () => {
      if (broadcastSending) return;
      if (!requireTier(3, 'Email Broadcast Campaigns', 'Send personalized multi-recipient Gmail broadcast campaigns on Gold (Pro) and above.')) return;
      if (!account.mailbox) { report('Connect your Gmail account in Settings first.', true); return; }
      if (!cappedLeads.length) { report('No eligible recipients in this audience.', true); return; }
      if (!consentCheck.checked) { report('Confirm that each recipient has given permission before sending.', true); return; }
      const rawSubj = subjectInput.lastChild.value.trim();
      const rawBody = bodyInput.lastChild.value.trim();
      if (!rawSubj || !rawBody) { report('Enter a campaign subject and message.', true); return; }
      if (!window.confirm(`Send this campaign to ${cappedLeads.length} recipients using ${account.mailbox}? Only proceed for authorized recipients.`)) return;
      const runOwner = currentUser?.id;
      const runMailbox = account.mailbox;
      const runAudience = broadcastAudience;
      broadcastSending = true;
      sendBtn.disabled = true;
      let sentCount = 0;
      let failedCount = 0;
      let limitStopped = false;
      let pausedReason = '';
      let unknownCount = 0;
      const setProgress = text => {
        broadcastProgress = { userId: runOwner, text };
        progressText.textContent = text;
        const connectedProgress = $('#broadcast-content .campaign-progress');
        if (connectedProgress) connectedProgress.textContent = text;
      };
      const attachments = broadcastAtts.getAttachments();

      for (let i = 0; i < cappedLeads.length; i++) {
        if (currentUser?.id !== runOwner || account.mailbox !== runMailbox) {
          pausedReason = 'The active mailbox or workspace changed.';
          break;
        }
        const lead = cappedLeads[i];
        // Check eligibility again before a network operation; a reply or suppression may have arrived.
        if (!campaignAudience([lead], runAudience, blocked, leadStatus).length) {
          failedCount++;
          continue;
        }
        setProgress(`Sending ${i + 1} of ${cappedLeads.length}: ${lead.name}.`);
        const finalSubj = interpolateTemplate(rawSubj, lead);
        const finalBody = interpolateTemplate(rawBody, lead)
          .replace(/\[your name\]/gi, settings.senderName || 'Team')
          .replace(/\[your service\]/gi, settings.senderService || 'our services')
          .replace(/\[specific opportunity\]/gi, 'growing your online presence');
        try {
          const sent = await api('/api/send', {
            leadId: lead.id,
            to: lead.email,
            subject: finalSubj,
            body: finalBody,
            attachments,
            templateName: currentTpl.name,
            campaign: true,
            consentConfirmed: true,
            requestId: crypto.randomUUID()
          });
          if (currentUser?.id !== runOwner || account.mailbox !== runMailbox) {
            pausedReason = 'The active mailbox or workspace changed. Review Gmail Sent before continuing.';
            unknownCount++;
            break;
          }
          if (!lead.threads) lead.threads = [];
          lead.threads.push({ id: sent.threadId, mailbox: account.mailbox, subject: finalSubj, time: Date.now(), to: lead.email });
          if (!lead.due && settings.defaultFollowUpDays > 0) lead.due = futureDateString(settings.defaultFollowUpDays);
          if (currentUser?.usage) currentUser.usage.emailsToday = (currentUser.usage.emailsToday || 0) + 1;
          sentCount++;
        } catch (err) {
          const msg = String(err?.message || '');
          if (/limit|allowance|quota/i.test(msg)) {
            limitStopped = true;
            pausedReason = 'Daily email allowance reached.';
            break;
          }
          // Never equate a transport/unknown provider response with a failed delivery.
          unknownCount++;
          pausedReason = 'A send could not be confirmed. Review Gmail Sent and Settings before retrying.';
          report(msg || pausedReason, true);
          break;
        }
      }
      broadcastSending = false;
      broadcastAtts.clear();
      if (currentUser?.id !== runOwner) return;
      const remaining = Math.max(0, cappedLeads.length - sentCount - failedCount - unknownCount);
      const summary = `Campaign: ${sentCount} accepted by Gmail${failedCount ? `, ${failedCount} skipped` : ''}${unknownCount ? `, ${unknownCount} unconfirmed` : ''}${remaining ? `, ${remaining} not attempted` : ''}${cappedForPlan ? `, ${targetLeads.length - cappedLeads.length} held by plan/settings` : ''}.${pausedReason ? ' ' + pausedReason : ''}`;
      setProgress(summary);
      persist().catch(err => report('Campaign records were saved locally but sync failed: ' + err.message, true));
      pushNotification({icon: 'megaphone', tone: pausedReason || failedCount ? 'amber' : 'blue',
        title: limitStopped ? 'Campaign paused at plan limit' : pausedReason ? 'Campaign paused' : 'Campaign complete',
        sub: summary, targetHash: '#inbox'});
      report(summary, Boolean(pausedReason));
    }
  );
  progressText.classList.add('campaign-progress');
  progressText.setAttribute('aria-live', 'polite');
  if (broadcastProgress?.userId === currentUser?.id) progressText.textContent = broadcastProgress.text;
  sendBtn.disabled = broadcastSending || !cappedLeads.length || !account.mailbox || activeBroadcastTier.level < 3 || !consentCheck.checked;
  consentCheck.onchange = () => { sendBtn.disabled = broadcastSending || !cappedLeads.length || !account.mailbox || activeBroadcastTier.level < 3 || !consentCheck.checked; };
  if (!account.mailbox) {
    progressText.textContent = 'Connect your Gmail account in Settings to send campaigns.';
  }

  if (activeBroadcastTier.level < 3) rightCard.append(create('p', 'Email campaigns require the Gold (Pro) plan.', 'small'));
  rightCard.append(tplSelect, audSelect, subjectInput, bodyInput, templateHint, broadcastAtts.el, consentLabel, progressText, sendBtn);
  grid.append(leftCard, rightCard);
  container.replaceChildren(top, viewTabs, grid);
}

/* ---------------- SPLIT-PANE INBOX (Grouped by Email Address — Unified Chat History) ---------------- */
const threadKey = conversation => conversation.mailbox + ':' + conversation.id;
const outgoing = () => leads.flatMap(lead => (lead.threads || []).map(conversation => ({ lead, conversation })));

function getInboxGroups() {
  if (!account.mailbox) return [];
  const allItems = outgoing().filter(item => item.conversation.mailbox === account.mailbox);
  const byEmail = new Map();
  for (const entry of allItems) {
    const emailAddr = inboxGroupKey(entry.conversation, entry.lead);
    let group = byEmail.get(emailAddr);
    if (!group) {
      group = {
        key: emailAddr,
        email: entry.conversation.to || entry.lead.email || '',
        lead: entry.lead,
        entries: [],
        latestTime: 0,
        latestEntry: entry,
        hasReply: false,
        hasAutomatic: false,
        hasBounce: false,
        hasReview: false,
        sentCount: 0,
        unread: false,
        messages: []
      };
      byEmail.set(emailAddr, group);
    }
    group.entries.push(entry);
    const tMsgs = messages.get(threadKey(entry.conversation)) || [];
    const lastMsgTime = tMsgs.length ? Math.max(...tMsgs.map(m => Number(m.time) || 0)) : 0;
    const entryTime = Math.max(Number(entry.conversation.time) || 0, lastMsgTime);
    if (entryTime >= group.latestTime) {
      group.latestTime = entryTime;
      group.latestEntry = entry;
      group.lead = entry.lead;
    }
    const flags = messages.has(threadKey(entry.conversation)) ? inboxThreadFlags(tMsgs) : (entry.conversation.inboxFlags || {});
    if (entry.conversation.unread && flags.hasReply) group.unread = true;
    group.hasReply ||= Boolean(flags.hasReply);
    group.hasAutomatic ||= Boolean(flags.hasAutomatic);
    group.hasBounce ||= Boolean(flags.hasBounce);
    group.hasReview ||= Boolean(flags.hasReview);
    group.sentCount += flags.sentCount ?? 1;
  }

  // Merge and chronologically sort all messages per email address
  for (const group of byEmail.values()) {
    const seenIds = new Set();
    const merged = [];
    for (const { conversation } of group.entries) {
      const tMsgs = messages.get(threadKey(conversation)) || [];
      for (const m of tMsgs) {
        if (m.id && seenIds.has(m.id)) continue;
        if (m.id) seenIds.add(m.id);
        merged.push({ ...m, _conversation: conversation });
      }
    }
    merged.sort((a, b) => (Number(a.time) || 0) - (Number(b.time) || 0));
    group.messages = merged;
  }

  return [...byEmail.values()].sort((a, b) => b.latestTime - a.latestTime);
}

function renderInbox() {
  const container = $('#inbox-content');
  if (!container) return;

  const focusedReply = document.activeElement?.matches('#inbox-content .reply-input-row textarea') ? document.activeElement : null;
  const focusedDraftKey = focusedReply?.dataset.inboxDraftKey;
  const selection = focusedReply ? [focusedReply.selectionStart, focusedReply.selectionEnd, focusedReply.scrollTop] : null;
  const top = create('div', '', 'heading section-title inbox-page-header');
  const titleWrap = create('div');
  const statusPill = create('span', '', account.mailbox ? 'pill' : 'pill wait');
  statusPill.append(create('i', '', 'status-dot'), document.createTextNode(account.mailbox ? `Connected: ${account.mailbox}` : 'Gmail not connected'));
  const titleRow = create('div', '', 'actions');
  titleRow.append(create('h1', 'Outreach Inbox'), statusPill);
  titleWrap.append(titleRow);
  const topActions = create('div', '', 'actions');
  topActions.append(
    btnWithIcon('mail', 'Send Test Email', () => composeDirectEmail({
      defaultTo: account.mailbox || currentUser?.email || '',
      defaultSubject: 'Test email from Job Hunta',
      defaultBody: `Hi ${currentUser?.name || 'there'},\n\nThis is a test email sent from your Job Hunta outreach workspace to verify that Gmail sending and attachments are working properly.\n\nBest regards,\n${settings.senderName || currentUser?.name || 'Job Hunta'}`
    }), 'btn-soft'),
    btnWithIcon('plus', 'Compose Email', () => composeDirectEmail()),
    btnWithIcon('refresh', refreshing ? 'Refreshing…' : 'Refresh Inbox', () => refresh(true), true)
  );
  top.append(titleWrap, topActions);

  if (!account.mailbox) {
    container.classList.remove('mob-thread-active');
    for (const action of topActions.querySelectorAll('button')) action.disabled = true;
    const disconnected = empty('mail', 'Connect your Gmail account', 'Connect Gmail to view conversations, send emails and receive replies.');
    disconnected.append(btnWithIcon('settings', 'Connect Gmail in Settings', () => { settingsTab = 'integrations'; location.hash = '#settings'; }, 'btn-soft'));
    container.replaceChildren(top, disconnected);
    return;
  }
  if (refreshing) topActions.lastElementChild.disabled = true;
  if (inboxRefreshError) {
    const alert = create('p', inboxRefreshError, 'small');
    alert.setAttribute('role', 'status');
    alert.style.cssText = 'color:var(--muted);margin:0';
    titleWrap.append(alert);
  }

  const allGroups = getInboxGroups();
  const repliedCount = allGroups.filter(g => g.hasReply).length;
  const searchTerm = norm(inboxSearchQuery);
  const filteredGroups = allGroups.filter(g => {
    if (inboxFilter === 'replied' && !g.hasReply) return false;
    if (inboxFilter === 'sent' && g.hasReply) return false;
    if (searchTerm) {
      const hay = [
        g.lead?.name,
        g.email,
        g.latestEntry?.conversation?.subject,
        g.messages.at(-1)?.body
      ].map(norm).join(' ');
      if (!hay.includes(searchTerm)) return false;
    }
    return true;
  });

  // Resolve only visible groups. Never leave a composer attached to a hidden search result.
  const activeGroup = resolveInboxSelection(allGroups, filteredGroups, selectedInboxKey, inboxFilter === 'all' && !searchTerm);
  if (activeGroup) selectedInboxKey = activeGroup.key;
  else if (selectedInboxKey) {
    selectedInboxKey = null;
    mobileInboxView = 'list';
    mobileContextOpen = false;
  }

  const isThreadActive = mobileInboxView === 'thread' && Boolean(activeGroup);
  container.classList.toggle('mob-thread-active', isThreadActive);
  const shellClass = `surface inbox-shell ${isThreadActive ? 'mob-view-thread' : 'mob-view-list'}${mobileContextOpen ? ' mob-ctx-open' : ''}`;
  const shell = create('div', '', shellClass);

  // 1. LEFT PANE: Filterable Conversation List (1 unified row per email address)
  const listPane = create('div', '', 'inbox-list-pane');
  const searchWrap = create('div', '', 'inbox-search-wrap');
  const searchBox = create('div', '', 'inbox-search-box');
  const searchIco = create('span', '', 'search-ico');
  searchIco.append(iconEl('search', 14));
  const convSearchInput = create('input');
  convSearchInput.type = 'search';
  convSearchInput.placeholder = 'Filter conversations…';
  convSearchInput.value = inboxSearchQuery;
  convSearchInput.setAttribute('aria-label', 'Filter inbox conversations');
  convSearchInput.oninput = e => {
    inboxSearchQuery = e.target.value;
    const pos = e.target.selectionStart;
    renderInbox();
    const nextInp = $('#inbox-content .inbox-search-box input');
    if (nextInp) { nextInp.focus(); try { nextInp.setSelectionRange(pos, pos); } catch {} }
  };
  searchBox.append(searchIco, convSearchInput);
  searchWrap.append(searchBox);

  const tabsRow = create('div', '', 'inbox-tabs');
  [['all', `All (${allGroups.length})`], ['replied', `Replies (${repliedCount})`], ['sent', 'Sent']].forEach(([key, lbl]) => {
    const t = create('button', lbl, 'inbox-tab' + (inboxFilter === key ? ' active' : ''));
    t.type = 'button';
    t.onclick = () => { inboxFilter = key; renderInbox(); };
    tabsRow.append(t);
  });

  const itemsWrap = create('div', '', 'inbox-items');
  if (filteredGroups.length) {
    for (const group of filteredGroups) {
      const { lead, latestEntry } = group;
      const isSelected = activeGroup && activeGroup.key === group.key;
      const rowEl = create('div', '', 'inbox-item' + (isSelected ? ' active' : ''));
      const body = create('div', '', 'inbox-item-body');
      if (isSelected) body.append(create('div', 'SELECTED', 'inbox-item-selected-tag'));
      const rTop = create('div', '', 'inbox-item-top');
      rTop.append(
        create('strong', lead.name),
        create('small', formatRelativeTime(group.latestTime) || new Date(group.latestTime || Date.now()).toLocaleDateString())
      );
      const rSub = create('div', group.email || latestEntry.conversation.subject, 'inbox-item-sub');
      const lastMsg = group.messages.at(-1);
      const snippetText = (lastMsg?.body || latestEntry.conversation.subject || '').replace(/\s+/g, ' ').trim().slice(0, 72);
      const rPrev = create('div', snippetText, 'inbox-item-preview');

      const rBadges = create('div', '', 'actions');
      rBadges.style.marginTop = '5px';
      if (group.unread) rBadges.append(create('span', 'New reply', 'pill'));
      else if (group.hasReply) rBadges.append(create('span', 'Replied', 'pill'));
      if (group.hasBounce) rBadges.append(create('span', 'Delivery failure', 'pill warn'));
      if (group.hasAutomatic) rBadges.append(create('span', 'Automatic reply', 'pill neutral'));
      if (group.hasReview) rBadges.append(create('span', 'Unverified sender', 'pill wait'));
      if (!group.hasReply && !group.hasBounce && !group.hasAutomatic && !group.hasReview) rBadges.append(create('span', String(Math.max(1, group.sentCount)) + ' sent', 'pill neutral'));
      if (lead.platform && lead.platform !== 'Custom / Website') {
        rBadges.append(create('span', lead.platform, 'pill neutral'));
      }
      if (lead.due) rBadges.append(create('span', `Follow-up: ${lead.due}`, 'pill wait'));

      body.append(rTop, rSub, rPrev, rBadges);
      rowEl.append(makeAvatar(lead), body);
      rowEl.setAttribute('role', 'button');
      rowEl.tabIndex = 0;
      rowEl.setAttribute('aria-pressed', String(Boolean(isSelected)));
      rowEl.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); rowEl.click(); } };
      rowEl.onclick = async () => {
        selectedInboxKey = group.key;
        mobileInboxView = 'thread';
        mobileContextOpen = false;
        let clearedUnread = false;
        for (const e of group.entries) {
          if (e.conversation.unread) { e.conversation.unread = false; clearedUnread = true; }
        }
        if (clearedUnread) persist();
        renderInbox();
        const userId = currentUser?.id, mailbox = account.mailbox;
        const results = await Promise.allSettled(group.entries.map(e => syncThread(e.lead, e.conversation)));
        if (!sameInboxContext(currentUser?.id, account.mailbox, userId, mailbox)) return;
        if (results.some(result => result.status === 'rejected')) {
          inboxRefreshError = 'Could not refresh all messages. Check Gmail and retry.';
        }
        renderInbox();
      };
      itemsWrap.append(rowEl);
    }
  } else {
    itemsWrap.append(empty('mail', 'No conversations', searchTerm ? 'No conversations match your filter.' : 'Send an email to a lead or click "Send Test Email" above to start a thread.'));
  }
  listPane.append(searchWrap, tabsRow, itemsWrap);

  // 2. CENTER PANE: Unified Directional Chat-Style Thread & Docked Composer
  const threadPane = create('div', '', 'inbox-thread-pane');
  const contextPane = create('aside', '', 'inbox-context-pane');

  if (!activeGroup) {
    threadPane.append(empty('mail', 'Select a conversation', 'Pick a contact from the left to read messages and reply.'));
    contextPane.append(create('h3', 'Lead Context'), create('p', 'Select a conversation to view audit scores, persona pitch angles, and quick proposal actions.', 'small'));
  } else {
    const { lead, latestEntry, messages: unifiedMsgs } = activeGroup;
    const conversation = latestEntry.conversation;
    const { persona: activePersona, addedTools: activeAddedTools } = getCurrentPersonaState();
    const threadHead = create('div', '', 'inbox-thread-head');

    const headTopRow = create('div', '', 'inbox-thread-top');
    const mobBackBtn = create('button', '', 'inbox-mob-back');
    mobBackBtn.type = 'button';
    mobBackBtn.setAttribute('aria-label', 'Back to conversations');
    mobBackBtn.append(iconEl('chevronLeft', 18));
    mobBackBtn.onclick = () => {
      mobileInboxView = 'list';
      mobileContextOpen = false;
      renderInbox();
    };
    const headAvatar = makeAvatar(lead);
    const headTitle = create('div', '', 'inbox-thread-title');
    headTitle.append(
      create('h2', lead.name || conversation.subject),
      create('div', `${activeGroup.email} · ${conversation.subject}`, 'small')
    );
    const mobCtxBtn = create('button', mobileContextOpen ? 'Context ▲' : 'Context ▾', 'inbox-mob-ctx-btn');
    mobCtxBtn.type = 'button';
    mobCtxBtn.onclick = () => {
      mobileContextOpen = !mobileContextOpen;
      renderInbox();
    };
    headTopRow.append(mobBackBtn, headAvatar, headTitle, mobCtxBtn);

    const headControls = create('div', '', 'inbox-thread-controls');
    const dueInput = create('input');
    dueInput.type = 'date';
    dueInput.value = lead.due || '';
    dueInput.title = 'Schedule follow-up reminder';
    dueInput.setAttribute('aria-label', 'Follow-up date');
    dueInput.style.cssText = 'width:auto;padding:6px 10px;font-size:12.5px;border-radius:9px';
    dueInput.onchange = () => {
      lead.due = dueInput.value;
      persist();
      report(lead.due ? `Follow-up scheduled for ${lead.name} on ${lead.due}.` : `Cleared follow-up reminder for ${lead.name}.`);
    };
    const statusSelect = classify(lead, unifiedMsgs.at(-1)?._conversation || conversation);
    headControls.append(dueInput, statusSelect);
    threadHead.append(headTopRow, headControls);

    // Compact Mobile Diagnostic Strip (visible on <= 860px right below thread header)
    const mobStrip = create('div', '', 'inbox-mob-strip');
    const mobStripPills = create('div', '', 'inbox-mob-strip-pills');
    if (lead.website) {
      const perfScore = inboxAuditScore(lead);
      if (perfScore === null) mobStripPills.append(create('span', 'Not audited', 'pill neutral'));
      else mobStripPills.append(create('span', `Audit ${perfScore}/100`, perfScore < 60 ? 'pill warn' : perfScore < 78 ? 'pill wait' : 'pill'));
    } else {
      mobStripPills.append(create('span', 'No Website', 'pill warn'));
    }
    if (lead.searchRank) {
      mobStripPills.append(create('span', `Rank #${lead.searchRank}`, lead.searchRank >= 21 ? 'pill warn' : lead.searchRank >= 11 ? 'pill wait' : 'pill neutral'));
    }
    if (lead.platform && lead.platform !== 'Custom / Website') {
      mobStripPills.append(create('span', lead.platform, 'pill neutral'));
    }
    const mobPackLink = button('4-Phase Pack →', () => {
      if (isSolutionPackStale(lead.solutionPack, activePersona, activeAddedTools)) {
        lead.solutionPack = generateLeadSolutionPack(lead, settings, getUserTierLevel());
      }
      activeBusinessId = lead.id;
      dossierTab = 'solution';
      location.hash = '#business';
      renderBusinessPage();
    }, 'link-btn');
    mobStrip.append(mobStripPills, mobPackLink);

    const msgsWrap = create('div', '', 'inbox-messages');
    if (unifiedMsgs.length) {
      for (const m of unifiedMsgs) {
        const mail = create('article', '', 'mail' + (m.sent ? ' outgoing' : ''));
        const mHead = create('div', '', 'mail-head');
        const mSender = create('div', '', 'mail-sender');
        const senderMeta = create('div');
        senderMeta.append(
          create('h3', m.sent ? `You → ${m.to || activeGroup.email}` : (m.from || lead.name)),
          create('small', new Date(m.time).toLocaleString())
        );
        mSender.append(senderMeta);
        mHead.append(mSender);
        if (!m.sent) {
          mHead.append(create('span', inboxMessageLabel(m), m.kind === 'bounce' ? 'pill warn' : m.kind === 'reply' ? 'pill' : 'pill neutral'));
        }
        mail.append(mHead, create('p', m.body));
        msgsWrap.append(mail);
      }
    } else {
      if (refreshing) {
        msgsWrap.append(loadingSkeleton('Loading conversation messages', 2));
      } else {
        const messageState = empty(
          inboxRefreshError ? 'alertCircle' : 'mail',
          inboxRefreshError ? 'Could not refresh this conversation' : 'No messages loaded yet',
          inboxRefreshError || 'Check Gmail for this conversation to load its messages.'
        );
        messageState.append(button('Refresh conversation', () => refresh(true), 'btn-soft'));
        msgsWrap.append(messageState);
      }
    }

    const replyForm = create('form', '', 'reply-box-wrap');
    const draftStoreKey = inboxDraftKey(currentUser?.id, account.mailbox, activeGroup.key);
    const draft = getInboxDraft(inboxDrafts, draftStoreKey);
    const replyAtts = createAttachmentPicker(draft.attachments, () => { draft.requestId = null; draft.error = ''; });
    const attBar = replyAtts.el.querySelector('.attach-bar');
    const attBtn = attBar?.querySelector('button');
    const attInput = attBar?.querySelector('input[type="file"]');
    const attChips = replyAtts.el.querySelector('.attach-chips');

    const chipsRow = create('div', '', 'reply-chips-row');
    if (attBtn) {
      attBtn.replaceChildren(iconEl('paperclip', 13), document.createTextNode('Attach'));
      chipsRow.append(attBtn);
    }
    if (attInput) chipsRow.append(attInput);

    const loadSolutionBtn = btnWithIcon('sparkles', `Insert 4-Phase Pack${getUserTierLevel() < 4 ? ' [Agency+]' : ''}`, () => {
      if (!requireTier(4, 'One-Click Inbox Solution Pack Insertion', 'Insert a complete 4-phase turnaround proposal directly into any client reply thread on Premium (Agency) and Diamond plans.')) return;
      if (isSolutionPackStale(lead.solutionPack, activePersona, activeAddedTools)) {
        lead.solutionPack = generateLeadSolutionPack(lead, settings, getUserTierLevel());
      }
      if (draft.sending || (replyBox.value.trim() && !confirm('Replace the current reply with the proposal?'))) return;
      replyBox.value = lead.solutionPack.replyProposalBody;
      updateInboxDraft(draft, replyBox.value, { usedCopilot: false });
      replyBox.focus();
      report(`Loaded 4-phase Solution Pack proposal for ${lead.name} into reply box.`);
    }, 'btn-soft', 13);
    const attachProofBtn = btnWithIcon('fileText', 'Attach Research Proof', () => {
      if (!requireTier(2, 'Attach Visual Research Evidence Report', 'Attach visual research reports and files directly in Gmail on Silver (Starter) and above.')) return;
      const att = makeResearchHtmlAttachment(lead);
      if (draft.sending || !replyAtts.addFilePayload(att)) return;
      if (!replyBox.value.trim()) {
        replyBox.value = `Hi ${lead.name} team,\n\nI’ve attached our visual Research & Audit Evidence report (${att.filename}) showing the exact pages, links, and visuals we reviewed on your site.\n\nLet me know if you have any questions!\n\nBest,\n${settings.senderName || currentUser?.name || ''}`;
      }
      updateInboxDraft(draft, replyBox.value);
      replyBox.focus();
      report(`Attached ${att.filename} to reply.`);
    }, 'btn-soft', 13);
    chipsRow.append(loadSolutionBtn, attachProofBtn);

    const inputRow = create('div', '', 'reply-input-row');
    const replyBox = create('textarea');
    replyBox.placeholder = `Write a reply…`;
    replyBox.required = true;
    const latestMessage = unifiedMsgs.at(-1);
    const replyConversation = unifiedMsgs.findLast(m => m.kind === 'reply' || (m.sent && m.kind === 'sent'))?._conversation || conversation;
    const draftKey = JSON.stringify([threadKey(replyConversation), latestMessage?.id]); // Copilot metrics are message-scoped.
    replyBox.dataset.inboxDraftKey = draftStoreKey;
    replyBox.setAttribute('aria-label', 'Write a reply');
    replyBox.value = draft.text;
    replyBox.disabled = draft.sending;
    replyBox.addEventListener('input', () => { updateInboxDraft(draft, replyBox.value); });
    const sendReplyBtn = create('button', '', 'reply-send-btn');
    sendReplyBtn.type = 'submit';
    sendReplyBtn.disabled = draft.sending;
    sendReplyBtn.append(iconEl('send', 14), document.createTextNode(draft.sending ? 'Sending…' : 'Send'));
    if (draft.sending) {
      loadSolutionBtn.disabled = true;
      attachProofBtn.disabled = true;
      if (attBtn) attBtn.disabled = true;
      if (attInput) attInput.disabled = true;
      for (const b of attChips?.querySelectorAll('button') || []) b.disabled = true;
    }
    inputRow.append(replyBox, sendReplyBtn);

    if (latestMessage?.kind === 'reply' && !latestMessage.sent && latestMessage.body?.trim()) {
      const panel = create('section', '', 'inbox-copilot');
      const output = create('div', '', 'inbox-copilot-output');
      output.setAttribute('aria-live', 'polite');
      const resultKey = draftKey;
      function showSuggestion(suggestion) {
        if (!panel.isConnected) return;
        output.replaceChildren(create('p', suggestion.summary));
        if (suggestion.evidence) output.append(create('blockquote', suggestion.evidence));
        if (suggestion.nextAction) output.append(create('p', suggestion.nextAction));
        if (suggestion.draft) {
          const preview = create('details');
          preview.append(create('summary', 'Preview suggested reply'), create('p', suggestion.draft));
          output.append(preview, button('Use suggested reply', () => {
            if (replyBox.value.trim() && !confirm('Replace the current reply with this suggestion?')) return;
            if (draft.sending) return;
            replyBox.value = suggestion.draft;
            updateInboxDraft(draft, replyBox.value, { usedCopilot: true });
            replyBox.focus();
          }, true));
        }
        if (suggestion.intent === 'reconnect') {
          const reminder = create('input');
          reminder.type = 'date';
          reminder.setAttribute('aria-label', 'Suggested follow-up date');
          reminder.value = suggestion.reminderDate;
          output.append(reminder, button('Set follow-up reminder', () => {
            if (!reminder.value) return reminder.focus();
            dueInput.value = reminder.value;
            dueInput.onchange();
          }, true));
        }
        if (suggestion.intent === 'opt_out') {
          output.append(button('Confirm opt-out', () => {
            statusSelect.value = 'unsubscribe';
            statusSelect.onchange();
            dueInput.value = '';
            report(`Outreach stopped for ${lead.name}.`);
          }, true));
        }
      }
      function displayRequest(request) {
        analyze.disabled = true;
        output.replaceChildren(create('p', 'Reviewing the latest reply…', 'small'));
        request.then(showSuggestion, error => {
          output.replaceChildren(create('p', error.message, 'small'));
        }).finally(() => { analyze.disabled = false; });
      }
      const analyze = button('Analyze latest reply', () => {
        const userId = currentUser?.id;
        const request = api('/api/inbox/copilot', {
          id: replyConversation.id, mailbox: replyConversation.mailbox, messageId: latestMessage.id
        }).then(suggestion => {
          if (suggestion.draft && currentUser?.id === userId) {
            recordInboxActivity(draftKey, { suggested: true });
            localStorage.setItem(userSettingsKey(userId), JSON.stringify(settings));
            syncWorkspaceToServer();
            renderDashboard();
          }
          return suggestion;
        });
        inboxCopilotResults.set(resultKey, request);
        if (inboxCopilotResults.size > 30) inboxCopilotResults.delete(inboxCopilotResults.keys().next().value);
        request.catch(() => {
          if (inboxCopilotResults.get(resultKey) === request) inboxCopilotResults.delete(resultKey);
        });
        displayRequest(request);
      }, true);
      panel.append(create('h3', 'Inbox Copilot'),
        create('p', 'Gemini uses recent messages and lead context to suggest a reply.', 'small'), analyze, output);
      replyForm.append(panel);
      const cached = inboxCopilotResults.get(resultKey);
      if (cached) displayRequest(cached);
    }
    replyForm.append(chipsRow);
    if (attChips) replyForm.append(attChips);
    replyForm.append(inputRow);
    if (draft.error) { const notice = create('p', draft.error, 'small'); notice.setAttribute('role', 'alert'); replyForm.append(notice); }

    replyForm.onsubmit = async event => {
      event.preventDefault();
      const userId = currentUser?.id, mailbox = account.mailbox;
      if (!replyForm.isConnected || selectedInboxKey !== activeGroup.key || draft.sending || !mailbox || location.hash !== '#inbox') return;
      updateInboxDraft(draft, replyBox.value);
      const text = draft.text.trim();
      if (!text) return;
      const targetConv = replyConversation;
      const targetThreadMsgs = messages.get(threadKey(targetConv)) || [];
      const replyTarget = targetThreadMsgs.findLast(m => m.kind === 'reply' || (m.sent && m.kind === 'sent'));
      if (blocked(targetConv.to || activeGroup.email)) {
        report('Outreach is stopped for this email address.', true);
        return;
      }
      draft.sending = true;
      draft.error = '';
      const usedCopilot = draft.usedCopilot;
      const attachments = replyAtts.getAttachments();
      draft.requestId ||= crypto.randomUUID();
      renderInbox();
      try {
        await api('/api/send', {
          to: targetConv.to || activeGroup.email,
          subject: targetConv.subject,
          body: text,
          attachments,
          requestId: draft.requestId,
          threadId: targetConv.id,
          parentId: replyTarget?.id
        });
        if (!sameInboxContext(currentUser?.id, account.mailbox, userId, mailbox)) return;
        if (latestMessage?.kind === 'reply' && Number(latestMessage.time) > 0) {
          recordInboxActivity(draftKey, { responseMs: Math.max(0, Date.now() - Number(latestMessage.time)), used: usedCopilot });
        }
        clearInboxDraft(draft);
        if (lead.due && lead.due <= new Date().toLocaleDateString('en-CA')) lead.due = '';
        if (currentUser?.usage) currentUser.usage.emailsToday = (currentUser.usage.emailsToday || 0) + 1;
        persist();
        await syncThread(lead, targetConv).catch(() => { inboxRefreshError = 'Reply sent, but the conversation could not refresh yet.'; });
        if (sameInboxContext(currentUser?.id, account.mailbox, userId, mailbox)) report(`Reply sent to ${lead.name}.`);
      } catch (err) {
        draft.error = err?.message || 'Could not send this reply. Your draft is retained.';
        if (sameInboxContext(currentUser?.id, account.mailbox, userId, mailbox)) report(draft.error, true);
      } finally {
        draft.sending = false;
        if (sameInboxContext(currentUser?.id, account.mailbox, userId, mailbox)) renderInbox();
      }
    };

    threadPane.append(threadHead, mobStrip, msgsWrap, replyForm);
    requestAnimationFrame(() => { msgsWrap.scrollTop = msgsWrap.scrollHeight; });

    // 3. RIGHT PANE: Lead Context & Quick Proposal Actions Drawer
    contextPane.append(create('h3', 'Lead Context'));

    const ctxBiz = create('div', '', 'inbox-ctx-biz');
    const ctxBizCopy = create('div');
    ctxBizCopy.append(
      create('strong', lead.name),
      create('small', [lead.industry, lead.city].filter(Boolean).join(' · ') || activeGroup.email)
    );
    ctxBiz.append(makeAvatar(lead), ctxBizCopy);
    contextPane.append(ctxBiz);

    const ctxPills = create('div', '', 'inbox-ctx-pills');
    if (lead.website) {
      const perfScore = inboxAuditScore(lead);
      if (perfScore === null) ctxPills.append(create('span', 'Not audited', 'pill neutral'));
      else ctxPills.append(create('span', `Audit ${perfScore}/100`, perfScore < 60 ? 'pill warn' : perfScore < 78 ? 'pill wait' : 'pill'));
    } else {
      ctxPills.append(create('span', 'No Website', 'pill warn'));
    }
    if (lead.searchRank) {
      ctxPills.append(create('span', `Rank #${lead.searchRank}`, lead.searchRank >= 21 ? 'pill warn' : lead.searchRank >= 11 ? 'pill wait' : 'pill neutral'));
    }
    if (lead.platform && lead.platform !== 'Custom / Website') {
      ctxPills.append(create('span', lead.platform, 'pill neutral'));
    }
    if (lead.auditReport?.ttfbMs > 800) {
      ctxPills.append(create('span', `Slow ${lead.auditReport.ttfbMs}ms`, 'pill wait'));
    }
    contextPane.append(ctxPills);

    const ctxLens = create('div', '', 'inbox-ctx-section');
    ctxLens.append(create('strong', `Active Pitch Lens: ${activePersona.label}`));
    const ctxUl = create('ul', '', 'inbox-ctx-list');
    const lensPoints = (lead.aiBrief?.gaps?.length
      ? lead.aiBrief.gaps.slice(0, 3)
      : lead.auditReport?.findings?.length
        ? filterAuditFindingsForPersona(lead.auditReport.findings, settings, getUserTierLevel()).primary.slice(0, 3).map(f => f.title)
        : [
            !lead.website ? 'No official website linked' : (lead.signals?.https === false ? 'Missing HTTPS security' : 'Website ready for audit'),
            !hasLinkedSocials(lead) ? 'No social media profiles linked' : 'Social channels detected',
            lead.searchRank >= 11 ? `Low search rank (#${lead.searchRank})` : 'Open Dossier to run full audit'
          ]
    );
    for (const pt of lensPoints) {
      ctxUl.append(create('li', String(pt).replace(/^\[[^\]]+\]\s*/, '').slice(0, 78)));
    }
    ctxLens.append(ctxUl);
    contextPane.append(ctxLens);

    const ctxActs = create('div', '', 'inbox-ctx-actions');
    ctxActs.append(
      button('Open Full Dossier', () => openBusinessPage(lead), true),
      button('Open 4-Phase Solution Pack', () => {
        if (isSolutionPackStale(lead.solutionPack, activePersona, activeAddedTools)) {
          lead.solutionPack = generateLeadSolutionPack(lead, settings, getUserTierLevel());
        }
        activeBusinessId = lead.id;
        dossierTab = 'solution';
        location.hash = '#business';
        renderBusinessPage();
      }, 'btn-soft'),
      button(`Download Proposal (.html)${getUserTierLevel() < 4 ? ' [Agency+]' : ''}`, () => {
        if (!requireTier(4, 'Downloadable HTML Client Solution Pack', 'Export a standalone, client-ready HTML turnaround proposal on Premium (Agency) and Diamond plans.')) return;
        if (isSolutionPackStale(lead.solutionPack, activePersona, activeAddedTools)) {
          lead.solutionPack = generateLeadSolutionPack(lead, settings, getUserTierLevel());
        }
        const htmlDoc = buildSolutionPackHtml(lead.solutionPack, lead, settings);
        const url = URL.createObjectURL(new Blob([htmlDoc], { type: 'text/html;charset=utf-8' }));
        const a = create('a');
        const slug = (lead.name || 'client').toLowerCase().replace(/[^a-z0-9]+/g, '-');
        a.href = url;
        a.download = `${slug}-solution-pack.html`;
        document.body.append(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        report(`Downloaded ${slug}-solution-pack.html.`);
      }, true)
    );
    contextPane.append(ctxActs);
  }

  shell.append(listPane, threadPane, contextPane);
  container.replaceChildren(top, shell);
  const nextReply = container.querySelector('.reply-input-row textarea');
  if (focusedDraftKey && selection && nextReply?.dataset.inboxDraftKey === focusedDraftKey && !nextReply.disabled && location.hash === '#inbox') {
    nextReply.focus({ preventScroll: true });
    nextReply.setSelectionRange(selection[0], selection[1]);
    nextReply.scrollTop = selection[2];
  }
}

function classify(lead, conversation) {
  const select = create('select');
  select.style.width = 'auto';
  const options = { '': 'Status: Auto', ...statusNames };
  for (const [value, label] of Object.entries(options)) select.add(new Option(label, value));
  select.value = lead.classification || '';
  select.onchange = () => {
    lead.classification = select.value;
    if (['unsubscribe', 'bounced'].includes(select.value)) {
      lead.suppressed = [...new Set([...(lead.suppressed || []), norm(conversation.to || lead.email)])];
      lead.due = '';
      for (const enrollment of settings.sequences || []) {
        if (enrollment.leadId === lead.id && enrollment.status === 'active') {
          enrollment.status = select.value === 'bounced' ? 'bounced_stopped' : 'paused_outcome';
        }
      }
    }
    persist();
  };
  return select;
}

async function syncThread(lead, conversation) {
  const userId = currentUser?.id, mailbox = account.mailbox;
  const key = threadKey(conversation);
  const thread = await api('/api/thread', { id: conversation.id, mailbox: conversation.mailbox });
  if (!sameInboxContext(currentUser?.id, account.mailbox, userId, mailbox)) return [];
  if (!Array.isArray(thread)) throw new Error('Gmail returned an invalid conversation.');
  messages.set(key, thread);
  const flags = inboxThreadFlags(thread);
  const flagsChanged = JSON.stringify(conversation.inboxFlags) !== JSON.stringify(flags);
  conversation.inboxFlags = flags;
  const incoming = thread.filter(message => !message.sent);
  const seen = new Set(conversation.seen || []);
  const newBounce = incoming.some(m => m.kind === 'bounce' && !seen.has(m.id));
  if (newBounce) {
    lead.emailStatus = 'bounced';
    if (lead.classification !== 'unsubscribe') lead.classification = 'bounced';
    lead.suppressed = [...new Set([...(lead.suppressed || []), norm(conversation.to || lead.email)])];
    lead.due = '';
    for (const enr of settings.sequences || []) {
      if (enr.leadId === lead.id && enr.status === 'active') enr.status = 'bounced_stopped';
    }
  }
  const unseenReplies = incoming.filter(message => message.kind === 'reply' && !seen.has(message.id));
  const newestReply = unseenReplies.at(-1);
  if (unseenReplies.length) {
    lead.touchpoints ||= [];
    for (const message of unseenReplies) {
      const messageId = String(message.id || (conversation.id + ':' + (message.time || Date.now())));
      if (lead.touchpoints.some(item => item.type === 'reply' && String(item.messageId || item.id) === messageId)) continue;
      lead.touchpoints.push({
        id: 'reply:' + messageId, messageId, type: 'reply', from: message.from || '',
        subject: conversation.subject || '', snippet: String(message.body || '').replace(/\s+/g, ' ').trim().slice(0, 280),
        created_at: message.time || new Date().toISOString()
      });
    }
    lead.touchpoints = lead.touchpoints.slice(-100);
  }
  if (newestReply) {
    if (!newBounce && lead.emailStatus !== 'bounced') lead.emailStatus = 'verified_active';
    if (newestReply.signatureMeta) {
      if (newestReply.signatureMeta.roleTitle && !lead.roleTitle) lead.roleTitle = newestReply.signatureMeta.roleTitle;
      if (newestReply.signatureMeta.businessPhone && !lead.phone) lead.phone = newestReply.signatureMeta.businessPhone;
      if (newestReply.signatureMeta.jobChangeDetected) lead.jobChangeAlert = newestReply.signatureMeta.jobChangeSnippet || 'Contact changed jobs';
    }
    for (const enr of settings.sequences || []) if (enr.leadId === lead.id && enr.status === 'active') enr.status = 'replied_paused';
    lead.replied = true;
    lead.due = '';
    const viewing = location.hash === '#inbox' &&
      (selectedInboxKey === key || selectedInboxKey === inboxGroupKey(conversation,lead)) &&
      (mobileInboxView === 'thread' || window.innerWidth > 860);
    conversation.unread = !viewing;
    dismissedNotifs.delete('replied');
    pushNotification({
      icon: 'mail', tone: '', title: 'New reply from ' + lead.name,
      sub: (newestReply.body || conversation.subject || 'Open Inbox to view message').replace(/\s+/g, ' ').slice(0, 90),
      targetHash: '#inbox', inboxKey: inboxGroupKey(conversation, lead)
    });
    report('New reply received from ' + lead.name + '! Open Inbox to read and follow up.');
  }
  if (!flags.hasReply && conversation.unread) conversation.unread = false;
  const allSeen = incoming.map(message => message.id).filter(Boolean);
  const seenChanged = allSeen.some(id => !seen.has(id));
  conversation.seen = [...new Set([...(conversation.seen || []), ...allSeen])];
  if (newBounce || newestReply || flagsChanged || seenChanged) persist();
  return thread;
}

async function refresh(manual = false) {
  if (!account.mailbox || refreshing) return;
  const userId = currentUser?.id, mailbox = account.mailbox;
  const stillCurrent = () => sameInboxContext(currentUser?.id, account.mailbox, userId, mailbox);
  refreshing = true;
  inboxRefreshError = '';
  renderInbox();
  let failed = 0, hydrationFailed = false;
  try {
    try {
      const serverOutreach = await api('/api/outreach');
      if (!stillCurrent()) return;
      if (!Array.isArray(serverOutreach)) throw new Error('Invalid outreach response.');
      let hydratedNew = false;
      for (const item of serverOutreach) {
        if (!item?.id || item.mailbox !== mailbox) continue;
        const alreadyTracked = leads.some(l => (l.threads || []).some(t => t.id === item.id && t.mailbox === item.mailbox));
        if (alreadyTracked) continue;
        let targetLead = leads.find(l => (item.leadId && l.id === item.leadId) || (item.to && norm(l.email) === norm(item.to)));
        if (!targetLead) {
          targetLead = {
            id: crypto.randomUUID(), name: (item.to || 'Direct Contact').split('@')[0],
            email: item.to || '', folder: 'Direct Emails', savedAt: Number(item.time) || Date.now(), threads: []
          };
          leads.unshift(targetLead);
        }
        targetLead.threads ||= [];
        targetLead.threads.push({ id: item.id, mailbox: item.mailbox, subject: item.subject || '(No subject)',
          time: Number(item.time) || Date.now(), to: item.to || targetLead.email });
        hydratedNew = true;
      }
      if (hydratedNew) persist();
    } catch { hydrationFailed = true; }
    if (!stillCurrent()) return;
    const list = outgoing().filter(item => item.conversation.mailbox === mailbox);
    for (let index = 0; index < list.length && stillCurrent(); index += 4) {
      const batch = await Promise.allSettled(list.slice(index, index + 4).map(({ lead, conversation }) => syncThread(lead, conversation)));
      failed += batch.filter(result => result.status === 'rejected').length;
    }
    if (!stillCurrent()) return;
    const issues = [];
    if (hydrationFailed) issues.push('Could not load newly registered conversations.');
    if (failed) issues.push('Could not refresh ' + failed + ' conversation(s).');
    inboxRefreshError = issues.length ? issues.join(' ') + ' Check Gmail and retry.' : '';
    if (issues.length && manual) report(inboxRefreshError, true);
    else if (manual) report(list.length ? 'Inbox is up to date.' : 'There are no outreach conversations to refresh.');
  } catch (error) {
    if (!stillCurrent()) return;
    inboxRefreshError = error?.message || 'Gmail could not refresh this inbox. Try again.';
    if (manual) report(inboxRefreshError, true);
  } finally {
    refreshing = false;
    if (!account.mailbox || !currentUser) inboxRefreshError = '';
    renderInbox();
  }
}

/* ---------------- PROFILE & USAGE (Figma Profile & Plan Comparison) ---------------- */
function renderProfile() {
  const container = $('#profile-content');
  if (!container) return;
  const activeTier = getActiveTier();
  const usage = currentUser?.usage || {};
  const memberSince = currentUser?.createdAt
    ? new Date(currentUser.createdAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
    : null;
  const wrap = create('div', '', 'account-page');
  const pageTitle = create('h1', 'Profile & Usage', 'account-page-title');
  const header = create('header', '', 'account-page-head surface');
  const avatar = create('button', '', 'account-avatar');
  avatar.type = 'button';
  avatar.setAttribute('aria-label', 'Change profile photo');
  if (settings.avatarUrl) {
    const img = create('img');
    img.src = settings.avatarUrl; img.alt = '';
    avatar.append(img);
  } else avatar.textContent = getInitials(currentUser?.name || currentUser?.email || 'U');
  avatar.onclick = triggerProfilePhotoUpload;
  const identity = create('div', '', 'account-identity');
  identity.append(create('h2', currentUser?.name || settings.senderName || 'Your account'),
    create('p', currentUser?.email || 'Personal workspace'),
    ...(memberSince ? [create('small', 'Member since ' + memberSince)] : []));
  const profileActions = create('div', '', 'actions');
  profileActions.append(button('Change photo', triggerProfilePhotoUpload, 'btn-soft'));
  if (settings.avatarUrl) profileActions.append(button('Remove photo', () => {
    settings.avatarUrl = ''; persist(); report('Profile photo removed.');
  }, 'btn-soft'));
  profileActions.append(btnWithIcon('settings', 'Account settings', () => {
    settingsTab = 'account'; location.hash = '#settings';
  }, 'btn-soft'));
  header.append(avatar, identity, profileActions);

  const plan = create('section', '', 'surface account-plan');
  const planHead = create('div', '', 'account-plan-head');
  const planText = create('div', '', 'account-plan-title');
  planText.append(create('h2', 'Current subscription'));
  const planStatus = create('span', 'Current plan', 'pill account-plan-status');
  planHead.append(planText, planStatus);
  const tierLine = create('div', '', 'account-tier-line');
  const tierCopy = create('div');
  tierCopy.append(create('h3', activeTier.label || activeTier.displayLabel),create('p', activeTier.tagline || 'Your active workspace plan'));
  const billingStatus = create('small', '', 'account-billing-state');
  tierCopy.append(billingStatus);
  tierLine.append(planBadgeEl(activeTier.key, 48),tierCopy);
  const benefits = create('ul', '', 'account-benefits');
  const benefitsForTier = [
    'Business discovery and saved leads', 'Public website and contact research', 'Gmail outreach and AI pitch preparation',
    ...(activeTier.level >= 2 ? ['More saved folders and detailed website audits'] : []),
    ...(activeTier.level >= 3 ? ['Advanced audits and solution planning'] : [])
  ];
  benefitsForTier.forEach(text => { const li=create('li'); li.append(iconEl('check', 15), document.createTextNode(text)); benefits.append(li); });
  plan.append(planHead, tierLine, benefits);

  const history = create('section', '', 'surface account-history');
  const historyHead = create('div', '', 'account-section-head');
  const historyText = create('div');
  historyText.append(create('h2', 'Payment history'), create('p', 'Payments and refunds recorded for your account.'));
  const historyBody = create('div', '', 'account-history-body');
  historyBody.setAttribute('aria-live', 'polite');
  const reloadHistory = async () => {
    const userId = currentUser?.id;
    if (!userId) { historyBody.replaceChildren(create('p','Sign in to view your payment history.','small')); return; }
    historyBody.replaceChildren(create('p', 'Loading payment history…', 'small'));
    try {
      const data = await api('/api/billing/history');
      if (currentUser?.id !== userId || !historyBody.isConnected) return;
      const stateLabels = { active:'Active', payment_failed:'Payment needs attention', disabled:'Inactive', not_renewing:'Not renewing' };
      if (data.subscription?.billingType === 'trial') billingStatus.textContent = 'Trial';
      else if (data.subscription?.billingType === 'paid') billingStatus.textContent = stateLabels[data.subscription.status] || 'Paid plan';
      else if (data.subscription?.billingType === 'comped') billingStatus.textContent = 'Complimentary access';
      else if (data.subscription?.billingType === 'free') billingStatus.textContent = 'Free plan';
      const rows = Array.isArray(data.transactions) ? data.transactions : null;
      if (!rows) throw new Error('Payment history unavailable.');
      historyBody.replaceChildren();
      if (!rows.length) { historyBody.append(create('p', 'No payments recorded yet.', 'account-empty')); return; }
      const list = create('ul', '', 'account-payment-list');
      rows.forEach(tx => {
        const row = create('li', '', 'account-payment-row');
        const content = create('div');
        const day = tx.time && !Number.isNaN(Date.parse(tx.time)) ? new Date(tx.time).toLocaleDateString() : 'Date unavailable';
        content.append(create('strong', tx.kind === 'refund' ? 'Refund' : 'Payment'),
          create('small', [day, tx.tier, tx.provider].filter(Boolean).join(' · ')));
        const amount = create('div', '', 'account-payment-amount');
        amount.append(create('strong', tx.amountUsd == null ? 'Amount unavailable' : new Intl.NumberFormat(undefined,{style:'currency',currency:'USD'}).format(tx.amountUsd)),
          create('small', tx.currency && tx.currency !== 'USD' ? 'USD equivalent · ' + tx.currency + ' charge' : 'USD'));
        row.append(content, amount); list.append(row);
      });
      historyBody.append(list);
      if (data.truncated) historyBody.append(create('p', 'Showing the most recent transactions available.', 'small'));
    } catch {
      if (currentUser?.id === userId && historyBody.isConnected) historyBody.replaceChildren(create('p','Payment history could not be loaded. Try refreshing.','account-empty'));
    }
  };
  historyHead.append(historyText, btnWithIcon('refresh', 'Refresh', reloadHistory, 'btn-soft'));
  history.append(historyHead, historyBody);

  // The reference keeps usage alongside the plan, with actual plan allowances.
  const activity = create('section', '', 'surface account-usage-card');
  const usageHeading = create('div','', 'account-section-head');
  const usageHeadingText = create('div');
  usageHeadingText.append(create('h2','Daily usage'),create('p','Track your activity today.'));
  usageHeading.append(usageHeadingText);
  activity.append(usageHeading);
  const usageList = create('div', '', 'account-usage-list');
  const allowance = (key, fallback) => Object.hasOwn(usage,key) ? usage[key] : fallback;
  [['Business searches',usage.searchesToday,allowance('dailySearchLimit',activeTier.dailySearchLimit)],
   ['Businesses found',usage.resultsToday,allowance('dailyResultLimit',activeTier.dailyResultLimit)],
   ['Outreach emails',usage.emailsToday,allowance('dailyEmailLimit',activeTier.dailyEmailLimit)]].forEach(([label,used,limit]) => {
    const count = Math.max(0,Number(used)||0);
    const unlimited = limit == null;
    const max = unlimited ? null : Math.max(0,Number(limit)||0);
    const row = create('div','', 'account-usage-item');
    const rowLabel=create('div','', 'account-usage-label');
    rowLabel.append(create('span',label),create('strong',unlimited ? count + ' used · Unlimited' : count + ' / ' + max));
    row.append(rowLabel);
    if (!unlimited) {
      const progress=create('progress','', 'account-usage-progress');
      progress.max=Math.max(1,max);progress.value=Math.min(count,max);
      progress.setAttribute('aria-label',label+' usage');
      progress.setAttribute('aria-valuetext',count+' of '+max);
      row.append(progress);
    } else row.append(create('span','No daily limit','account-usage-unlimited'));
    usageList.append(row);
  });
  const reset=create('p','','account-usage-reset');
  reset.append(iconEl('clock',14),document.createTextNode('Resets at midnight UTC'));
  activity.append(usageList,reset);

  let profileSeasonalBanner = null;
  const bannerCfg = account?.billing?.activePromoBanner;
  const bannerDismissKey = bannerCfg?.code ? `jh_dismissed_promo_${bannerCfg.code}_${bannerCfg.endsAt || 'active'}` : '';
  const endMs = Date.parse(bannerCfg?.endsAt || '');
  const offerIsCurrent = !Number.isFinite(endMs) || endMs > Date.now();
  let bannerDismissed = false;
  if (bannerDismissKey) {
    try { bannerDismissed = localStorage.getItem(bannerDismissKey) === '1'; } catch {}
  }
  if (bannerCfg?.enabled && bannerCfg?.code && offerIsCurrent && !bannerDismissed) {
    profileSeasonalBanner = create('aside', '', 'promo-banner-app profile-promo-ad');
    const bCopy = create('div', '', 'promo-banner-app-copy');
    bCopy.append(
      create('span', bannerCfg.badgeText || 'Seasonal Offer', 'pill'),
      create('strong', bannerCfg.headline || `${bannerCfg.discountPct}% off upgrade`),
      create('span', bannerCfg.code, 'promo-banner-app-code')
    );
    if (Number.isFinite(endMs)) bCopy.append(create('small', 'Offer ends ' + new Date(endMs).toLocaleDateString(undefined, {month:'short', day:'numeric', year:'numeric'}), 'profile-promo-expiry'));
    const bActs = create('div', '', 'actions');
    const isApplied = activeCheckoutVoucher && activeCheckoutVoucher.code === bannerCfg.code;
    const applyBannerBtn = button(
      isApplied ? `Applied (${activeCheckoutVoucher.discountPct}% Off)` : `Apply ${bannerCfg.discountPct}% Off`,
      async ev => {
        const btn = ev.currentTarget; btn.disabled = true;
        try {
          const res = await applyCheckoutVoucherCode(bannerCfg.code);
          if (res.valid && !res.isTrialCode) { report('Promotion applied for your next eligible checkout.'); renderProfile(); }
        } catch (error) { report(error.message, true); }
        finally { if (btn.isConnected) btn.disabled = false; }
      },
      isApplied ? 'btn-soft' : ''
    );
    if (isApplied) applyBannerBtn.disabled = true;
    const dismissBannerBtn = button('Dismiss', () => {
      if (bannerDismissKey) {
        try { localStorage.setItem(bannerDismissKey, '1'); } catch {}
      }
      renderProfile();
    }, 'btn-soft');
    bActs.append(applyBannerBtn, dismissBannerBtn);
    profileSeasonalBanner.append(bCopy, bActs);
  }

  const promoBar = create('section', '', 'promo-redeem-bar profile-promo-code');
  const promoCopy = create('div');
  promoCopy.append(
    create('strong', 'Have a promo code?'),
    create(
      'div',
      activeCheckoutVoucher
        ? `Active Paystack voucher: ${activeCheckoutVoucher.code} (${activeCheckoutVoucher.discountPct}% off ${activeCheckoutVoucher.targetTier === 'all' ? 'all plans' : activeCheckoutVoucher.targetTier}).`
        : 'Redeem a trial offer or save a discount for your next eligible checkout.',
      'small'
    )
  );
  const promoForm = create('form', '', 'promo-redeem-form');
  const promoInput = create('input');
  promoInput.placeholder = 'Enter promo code';
  promoInput.setAttribute('aria-label', 'Promo code');
  promoInput.autocomplete = 'off';
  promoInput.maxLength = 24;
  if (activeCheckoutVoucher?.code) promoInput.value = activeCheckoutVoucher.code;
  const promoBtn = btnWithIcon('sparkles', 'Apply / Redeem', null, 'btn-soft', 14);
  promoBtn.type = 'submit';
  promoForm.append(promoInput, promoBtn);
  if (activeCheckoutVoucher) {
    const removeVoucherBtn = button('Remove', () => {
      clearCheckoutVoucher();
      renderProfile();
      report('Discount voucher removed.');
    }, 'btn-soft');
    removeVoucherBtn.type = 'button';
    promoForm.append(removeVoucherBtn);
  }
  promoForm.onsubmit = async e => {
    e.preventDefault();
    const code = promoInput.value.trim();
    if (!code) return;
    promoBtn.disabled = true;
    try {
      const checkRes = await applyCheckoutVoucherCode(code);
      if (checkRes.valid && !checkRes.isTrialCode) {
        renderProfile();
        report(`Discount voucher ${checkRes.voucher.code} applied: ${checkRes.voucher.discountPct}% off at Paystack checkout!`);
        return;
      }
      const res = await api('/api/billing/redeem', { code });
      if (res.user) {
        currentUser = res.user;
        account.user = res.user;
        updateHeaderBadges();
        syncDiscoverTierControls();
        renderProfile();
      }
      report(`Promo code ${code.toUpperCase()} redeemed! Your workspace is now on ${getActiveTier().displayLabel}.`);
    } catch (err) {
      report(err.message, true);
    } finally {
      promoBtn.disabled = false;
    }
  };
  promoBar.append(promoCopy, promoForm);

  const planGrid = create('div', '', 'account-overview-grid');
  planGrid.append(plan, activity);
  wrap.append(pageTitle, header);
  if (profileSeasonalBanner) wrap.append(profileSeasonalBanner);
  wrap.append(planGrid, history, promoBar);
  container.replaceChildren(wrap);
  if (location.hash === '#profile') void reloadHistory();

}

/* ---------------- SETTINGS (Modern SaaS Categorized Settings, Auto-Saving) ---------------- */
function renderSettings() {
  const container = $('#settings-content');
  if (!container) return;

  const autoSaveBadge = create('span', '', 'pill');
  autoSaveBadge.append(iconEl('check', 13), document.createTextNode('Auto-saves on change'));

  const topHeader = create('div', '', 'heading section-title');
  const titleWrap = create('div');
  titleWrap.append(
    create('h1', 'Settings'),
    create('p', 'Manage the essentials for your workspace.')
  );
  const topActs = create('div', '', 'actions');
  topActs.append(
    autoSaveBadge
  );
  topHeader.append(titleWrap, topActs);

  const shell = create('div', '', 'settings-shell');

  // Left vertical category nav on desktop; horizontally scrollable with ‹ / › arrows on tablet/mobile
  const navShell = create('div', '', 'settings-nav-shell');
  const navLeftBtn = create('button', '', 'tabs-scroll-btn');
  navLeftBtn.type = 'button';
  navLeftBtn.setAttribute('aria-label', 'Scroll settings tabs left');
  navLeftBtn.append(iconEl('chevronLeft', 15));

  const nav = create('nav', '', 'settings-nav');
  nav.setAttribute('aria-label', 'Settings sections');
  const sections = [
    ['account', 'user', 'Account'],
    ['integrations', 'mail', 'Connections'],
    ['outreach', 'sparkles', 'Sender & Outreach'],
    ['research', 'search', 'Research'],
    ['data', 'database', 'Data']
  ];
  let activeSettingsTabEl = null;
  for (const [key, ico, lbl] of sections) {
    const b = create('button', '', 'settings-nav-btn' + (settingsTab === key ? ' active' : ''));
    b.type = 'button';
    if (settingsTab === key) b.setAttribute('aria-current', 'page');
    b.append(iconEl(ico, 17), document.createTextNode(lbl));
    b.onclick = () => { settingsTab = key; renderSettings(); };
    if (settingsTab === key) activeSettingsTabEl = b;
    nav.append(b);
  }

  const navRightBtn = create('button', '', 'tabs-scroll-btn');
  navRightBtn.type = 'button';
  navRightBtn.setAttribute('aria-label', 'Scroll settings tabs right');
  navRightBtn.append(iconEl('chevronRight', 15));

  navLeftBtn.onclick = () => { nav.scrollBy({ left: -160, behavior: 'smooth' }); };
  navRightBtn.onclick = () => { nav.scrollBy({ left: 160, behavior: 'smooth' }); };
  navShell.append(navLeftBtn, nav, navRightBtn);
  requestAnimationFrame(() => {
    if (activeSettingsTabEl && window.innerWidth <= 1040) {
      activeSettingsTabEl.scrollIntoView({ behavior: 'instant', inline: 'center', block: 'nearest' });
    }
  });

  const panel = create('div', '', 'settings-panel');

  const cardHead = (icoName, icoTone, title, subtitle, rightBadge = null) => {
    const h = create('div', '', 'setting-card-head');
    const left = create('div', '', 'setting-card-title');
    const ico = create('div', '', `setting-ico ${icoTone}`);
    ico.append(iconEl(icoName, 19));
    const txt = create('div');
    txt.append(create('h2', title), create('p', subtitle));
    left.append(ico, txt);
    h.append(left);
    if (rightBadge) h.append(rightBadge);
    return h;
  };

  const actionRow = (title, desc, ...btns) => {
    const row = create('div', '', 'setting-row');
    const copy = create('div', '', 'setting-row-copy');
    copy.append(create('strong', title), create('small', desc));
    const acts = create('div', '', 'actions');
    acts.append(...btns);
    row.append(copy, acts);
    return row;
  };

  const flashSaved = () => {
    autoSaveBadge.replaceChildren(iconEl('check', 13), document.createTextNode('Saved just now'));
    setTimeout(() => {
      autoSaveBadge.replaceChildren(iconEl('check', 13), document.createTextNode('Auto-saves on change'));
    }, 2000);
  };

  const autoSaveSettings = () => {
    if (currentUser?.id) {
      localStorage.setItem(userSettingsKey(currentUser.id), JSON.stringify(settings));
      syncWorkspaceToServer();
    }
    renderDashboard();
    flashSaved();
  };

  if (settingsTab === 'integrations') {
    // 1. Gmail OAuth Integration
    const gmailCard = create('article', '', 'surface card-pad');
    const gPill = create('span', '', account.mailbox ? 'pill' : 'pill wait');
    gPill.append(create('i', '', 'status-dot'), document.createTextNode(account.mailbox ? 'Connected' : 'Not Connected'));
    gmailCard.append(cardHead('mail', '', 'Gmail Integration', 'Send 1-to-1 outreach emails and track replies directly from Job Hunta.', gPill));
    const sendRecoveryCard = create('article', '', 'surface card-pad');
    sendRecoveryCard.append(cardHead(
      'alertCircle', 'wait', 'Send requests needing review',
      'If Gmail timed out, check Sent before resolving. Job Hunta blocks uncertain requests from being sent again automatically.'
    ));
    const sendRecoveryList = create('div', '', 'stack');
    sendRecoveryList.setAttribute('aria-live', 'polite');
    sendRecoveryList.append(loadingSkeleton('Checking for unresolved sends', 2));
    const refreshSendRecovery = async () => {
      sendRecoveryList.replaceChildren(loadingSkeleton('Checking for unresolved sends', 2));
      try {
        const data = await api('/api/send/operations');
        if (!data || !Array.isArray(data.operations)) throw new Error('Could not load send status. Retry this check.');
        sendRecoveryList.replaceChildren();
        if (!data.operations.length) {
          sendRecoveryList.append(create('p', 'No email sends need review.', 'small'));
          return;
        }
        for (const operation of data.operations) {
          const row = create('div', '', 'setting-row');
          const details = create('div', '', 'setting-row-copy');
          details.append(
            create('strong', `${operation.recipient} · ${operation.status === 'unknown' ? 'Gmail outcome unknown' : 'Send interrupted'}`),
            create('small', `${operation.mailbox} · ${new Date(operation.updated_at).toLocaleString()}${operation.message_id_header ? ` · Message ID ${operation.message_id_header}` : ''}`)
          );
          const actions = create('div', '', 'actions');
          const resolve = async action => {
            if (action === 'sent' && !confirm(`Confirm ${operation.recipient} appears in Gmail Sent?`)) return;
            if (action === 'not_sent' && !confirm(`Confirm ${operation.recipient} does not appear in Gmail Sent? You can then send a new request.`)) return;
            try {
              await api(`/api/send/operations/${operation.id}/resolve`, { action });
              refreshSendRecovery();
            } catch (error) { report(error.message || 'Could not save the send resolution.', true); }
          };
          actions.append(
            button('Confirm sent', () => resolve('sent'), 'btn-soft'),
            button('Confirm not sent', () => resolve('not_sent'), 'btn-soft')
          );
          row.append(details, actions);
          sendRecoveryList.append(row);
        }
      } catch (error) {
        sendRecoveryList.replaceChildren(create('p', error.message || 'Could not load send status. Retry this check.', 'small'));
        sendRecoveryList.append(button('Check again', refreshSendRecovery, 'btn-soft'));
      }
    };
    sendRecoveryCard.append(sendRecoveryList);
    refreshSendRecovery();

    const expectedUri = account.redirectUri || (location.origin + '/oauth/callback');
    if (account.mailbox) {
      gmailCard.append(
        kvItem('Connected Mailbox', account.mailbox),
        actionRow(
          'Inbox Sync & Test Email',
          'Send yourself a test email to verify Gmail delivery, refresh threads, or disconnect.',
          btnWithIcon('send', 'Send Test Email', () => composeDirectEmail({
            defaultTo: account.mailbox || currentUser?.email || '',
            defaultSubject: 'Test email from Job Hunta',
            defaultBody: `Hi ${currentUser?.name || 'there'},\n\nThis is a test email sent from your Job Hunta outreach workspace to confirm Gmail delivery is working.\n\nBest regards,\n${settings.senderName || currentUser?.name || 'Job Hunta'}`
          }), 'btn-soft'),
          btnWithIcon('refresh', 'Sync Inbox', () => { location.hash = '#inbox'; refresh(true); }, true),
          button('Disconnect Gmail', async () => {
            try {
              await clearGmailToken();
              await api('/api/disconnect', {});
              account.mailbox = null;
              messages.clear();
              renderAccount();
              report('Disconnected Gmail.');
            } catch (e) { report(e.message, true); }
          }, 'danger')
        )
      );
    } else {
      const connectBtn = createGoogleSignInButton('Sign in with Google', async event => {
        const btn = event.currentTarget;
        const label = btn.querySelector('.gsi-material-button-contents');
        btn.disabled = true;
        if (label) label.textContent = 'Connecting…';
        try {
          await connectGmailPopup();
          const verified = await api('/api/gmail/verify', {});
          account.mailbox = verified.mailbox;
          renderAccount();
          renderDashboard();
          report(`Connected Gmail: ${verified.mailbox}`);
          refresh(true);
        } catch (e) {
          forgetGmailTokenOnly();
          btn.disabled = false;
          if (label) label.textContent = 'Sign in with Google';
          const msg = /popup-blocked|popup-closed-by-user/i.test(e?.code || e?.message || '')
            ? 'Google sign-in was cancelled or blocked. Please allow pop-ups and try again.'
            : (e.message || 'Could not connect Gmail. Please try again.');
          report(msg, true);
        }
      });
      gmailCard.append(
        actionRow(
          'Connect Your Gmail Account',
          'Sign in with Google to read inbox replies and send 1-to-1 outreach emails from Job Hunta. Access is cleared automatically when you disconnect or sign out.',
          connectBtn
        )
      );
    }

    // 2. Supabase Cloud Sync
    const sbCard = create('article', '', 'surface card-pad');
    const sbPill = create('span', '', account.supabase?.connected ? 'pill' : 'pill wait');
    sbPill.append(create('i', '', 'status-dot'), document.createTextNode(account.supabase?.connected ? 'Cloud Synced' : 'Local Mode'));
    sbCard.append(
      cardHead('database', 'blue', 'Supabase Cloud Sync', 'Per-user isolated Postgres storage for leads, AI briefs, templates, and quotas.', sbPill),
      actionRow(
        `${leads.length} Leads · ${settings.templates.length} Templates`,
        account.supabase?.connected
          ? 'Everything syncs automatically to your isolated Supabase workspace.'
          : (account.supabase?.error || 'Add SUPABASE_URL and SUPABASE_ANON_KEY to enable cloud sync.'),
        btnWithIcon('refresh', 'Sync Now', async e => {
          const b = e.currentTarget; b.disabled = true; b.textContent = 'Syncing…';
          try {
            await syncWorkspaceToServer();
            report('Workspace synced with Supabase.');
          } catch (err) { report(err.message, true); }
          finally { b.disabled = false; b.replaceChildren(iconEl('refresh', 15), document.createTextNode('Sync Now')); }
        }, 'btn-soft')
      )
    );

    // 3. Website Visitor Tracking Pixel (/pixel.js)
    const pixelCard = create('article', '', 'surface card-pad stack');
    const visitors = Array.isArray(settings.visitorFeed) ? settings.visitorFeed : [];
    pixelCard.append(cardHead(
      'eye',
      'amber',
      'Website Visitor Tracking Pixel',
      'Identify companies and outreach prospects visiting your agency or portfolio website in real time.',
      create('span', `${visitors.length} tracked visit(s)`, 'pill')
    ));
    const pixelSnippet = `<script src="${location.origin}/pixel.js" data-ws="${currentUser?.id || 'default'}" async></script>`;
    const codeEl = create('div', pixelSnippet, 'pixel-code-box');
    pixelCard.append(
      codeEl,
      actionRow(
        'Install on Your Website (<head>)',
        'Automatically reveals corporate visitor networks and exact outreach prospects who click your audit/portfolio links (?jh_lid=<leadId>).',
        btnWithIcon('copy', 'Copy Pixel Snippet', async () => {
          try { await navigator.clipboard.writeText(pixelSnippet); report('Copied Website Visitor Pixel snippet!'); } catch {}
        }, 'btn-soft')
      )
    );
    if (visitors.length) {
      const vList = create('div', '', 'stack');
      for (const v of visitors.slice(0, 8)) {
        vList.append(actionRow(
          `${v.companyName}${v.location ? ` (${v.location})` : ''} · ${v.matchKind}`,
          `Viewed ${v.pageUrl || '/'} · ${new Date(v.time).toLocaleString()}`,
          button('Add / View Lead', () => {
            const existing = v.leadId ? leads.find(l => l.id === v.leadId) : leads.find(l => l.name === v.companyName);
            if (existing) { openBusinessPage(existing); return; }
            const created = {
              id: crypto.randomUUID(),
              savedAt: Date.now(),
              folder: 'Website Visitors',
              name: v.companyName,
              industry: 'Website Visitor',
              city: v.location || 'Online',
              website: v.companyDomain ? `https://${v.companyDomain}` : '',
              visitorHits: [{ pageUrl: v.pageUrl, time: v.time }],
              threads: []
            };
            leads.unshift(created);
            persist();
            openBusinessPage(created);
          }, 'btn-soft')
        ));
      }
      pixelCard.append(vList);
    }

    // 4. Optional Twilio Cold-Call Click-to-Dial Bridge
    const twCfg = settings.twilioConfig || { accountSid: '', authToken: '', fromNumber: '', agentPhone: '' };
    const twilioCard = create('article', '', 'surface card-pad stack');
    twilioCard.append(cardHead(
      'phone',
      '',
      'Cold Calling & Optional Twilio Dialer Bridge',
      '1-Click Device/Softphone dialing works out-of-the-box with zero setup. Optionally add Twilio credentials below for local caller-ID bridge dialing.',
      create('span', twCfg.accountSid ? 'Twilio Configured' : 'Device Dial Active', 'pill neutral')
    ));
    const twGrid = create('div', '', 'grid-2');
    const twSid = field('Twilio Account SID', 'twSid', twCfg.accountSid || '', { placeholder: 'ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' });
    const twTok = field('Twilio Auth Token', 'twTok', twCfg.authToken || '', { type: 'password', placeholder: '••••••••••••••••' });
    const twFrom = field('Twilio Local Caller ID Number', 'twFrom', twCfg.fromNumber || '', { placeholder: '+14155550100' });
    const twAgent = field('Your Phone Number (Rings You First)', 'twAgent', twCfg.agentPhone || '', { placeholder: '+2348000000000 or +1...' });
    const syncTwilio = () => {
      settings.twilioConfig = {
        accountSid: twSid.lastChild.value.trim(),
        authToken: twTok.lastChild.value.trim(),
        fromNumber: twFrom.lastChild.value.trim(),
        agentPhone: twAgent.lastChild.value.trim()
      };
      autoSaveSettings();
    };
    for (const f of [twSid, twTok, twFrom, twAgent]) f.lastChild.onchange = syncTwilio;
    twGrid.append(twSid, twTok, twFrom, twAgent);
    twilioCard.append(twGrid);

    // 5. Gemini API Status & Live Validation (server-side secret only; never collects raw keys in UI)
    const geminiCard = create('article', '', 'surface card-pad');
    const geminiPill = create('span', '', 'pill neutral');
    geminiPill.append(create('i', '', 'status-dot'), document.createTextNode('Checking…'));
    const geminiRowDesc = 'Verify your configured CUSTOM_GEMINI_API_KEY or GEMINI_API_KEY live against gemini-helium and the gemini-2.5-flash fallback.';
    const applyGeminiBadge = (pillEl, data) => {
      let cls = 'pill neutral';
      let label = 'Checking…';
      if (!data) {
        cls = 'pill neutral';
        label = 'Status unavailable';
      } else if (!data.configured) {
        cls = 'pill warn';
        label = 'Not Configured';
      } else if (data.lastValidation?.overallOk === true || data.overallOk === true) {
        cls = 'pill';
        label = 'Active & Validated';
      } else if (data.lastValidation?.overallOk === false || data.overallOk === false) {
        cls = 'pill warn';
        label = 'Validation Failed';
      } else {
        cls = 'pill wait';
        label = 'Configured · Unverified';
      }
      pillEl.className = cls;
      pillEl.replaceChildren(create('i', '', 'status-dot'), document.createTextNode(label));
    };
    const geminiMetaLine = create('p', 'Active source: checking server secret…', 'small');
    geminiCard.append(
      cardHead('sparkles', 'amber', 'Gemini API (Agent Studio)', 'Managed securely via server-side CUSTOM_GEMINI_API_KEY or GEMINI_API_KEY in AI Studio Settings → Secrets.', geminiPill),
      actionRow(
        'Live Endpoint Validation',
        geminiRowDesc,
        btnWithIcon('check', 'Validate & View Status', () => openGeminiStatusModal(data => {
          applyGeminiBadge(geminiPill, data);
          geminiMetaLine.textContent = data?.source ? `Active source: ${data.source}${data.lastValidation?.checkedAt ? ` · Last validated ${new Date(data.lastValidation.checkedAt).toLocaleString()}` : ''}` : 'Active source: unknown';
        }), 'btn-soft')
      ),
      geminiMetaLine
    );
    if (currentUser?.isAdmin) api('/api/settings/gemini-validate').then(data => {
      if (!geminiPill.isConnected) return;
      applyGeminiBadge(geminiPill, data);
      geminiMetaLine.textContent = `Active source: ${data.source || 'GEMINI_API_KEY'}${data.lastValidation?.checkedAt ? ` · Last validated ${new Date(data.lastValidation.checkedAt).toLocaleString()}` : ' · Click "Validate & View Status" to verify live.'}`;
    }).catch(() => {
      if (!geminiPill.isConnected) return;
      applyGeminiBadge(geminiPill, null);
      geminiMetaLine.textContent = 'Could not reach server to check Gemini API status.';
    });

    panel.append(gmailCard, sendRecoveryCard);
    const additional = create('details', '', 'account-disclosure settings-disclosure');
    additional.append(create('summary', 'Additional connections'), pixelCard, twilioCard);
    panel.append(additional);
    if (currentUser?.isAdmin) {
      const diagnostics = create('details', '', 'account-disclosure settings-disclosure');
      diagnostics.append(create('summary', 'Administrator diagnostics'), geminiCard, sbCard);
      panel.append(diagnostics);
    }
  } else if (settingsTab === 'outreach') {
    // 1. Sender Identity Card
    const idCard = create('article', '', 'surface card-pad');
    idCard.append(cardHead('user', '', 'Sender Identity', 'Used automatically in drafted emails, sign-offs, templates, and AI pitch generation.'));

    const fieldsGrid = create('div', '', 'grid-2');
    const sName = field('Your Display Name', 'senderName', settings.senderName, { placeholder: 'e.g. Ayoola Adebisi' });
    const sCompany = field('Your Business / Company Name', 'senderCompany', settings.senderCompany || '', { placeholder: 'e.g. Job Hunta Studio' });
    const sService = field('Your Service / Offer', 'senderService', settings.senderService, { placeholder: 'e.g. Shopify CRO, web design & local SEO' });
    fieldsGrid.append(sName, sCompany);

    const sigBox = create('div', '', 'sig-preview');
    const updateSig = () => {
      const nm = settings.senderName || currentUser?.name || 'Your Name';
      const co = settings.senderCompany || '';
      const srv = settings.senderService || 'your core service offer';
      sigBox.replaceChildren(
        create('small', 'Live Outreach Preview'),
        document.createTextNode(`“Hi team, I’m ${nm}${co ? ` from ${co}` : ''}. I help businesses with ${srv} and put together a quick idea for your website. Best, ${nm}${co ? `, ${co}` : ''}”`)
      );
    };
    updateSig();

    sName.lastChild.oninput = () => { settings.senderName = sName.lastChild.value.trim(); updateSig(); };
    sCompany.lastChild.oninput = () => { settings.senderCompany = sCompany.lastChild.value.trim(); updateSig(); };
    sService.lastChild.oninput = () => { settings.senderService = sService.lastChild.value.trim(); updateSig(); };
    sName.lastChild.onchange = autoSaveSettings;
    sCompany.lastChild.onchange = autoSaveSettings;
    sService.lastChild.onchange = autoSaveSettings;

    idCard.append(
      actionRow(
        'Profile Picture',
        settings.avatarUrl ? 'Custom profile photo is active across your workspace.' : 'Upload a headshot or brand logo for your Job Hunta profile.',
        btnWithIcon('camera', settings.avatarUrl ? 'Change Photo' : 'Upload Photo', triggerProfilePhotoUpload, 'btn-soft', 14),
        ...(settings.avatarUrl ? [button('Remove', () => {
          settings.avatarUrl = '';
          autoSaveSettings();
          renderSettings();
          updateHeaderBadges();
          report('Removed profile picture.');
        }, 'danger')] : [])
      ),
      fieldsGrid,
      sService,
      sigBox
    );

    // 2. Outreach Automation & Follow-up Cadence
    const autoCard = create('article', '', 'surface card-pad');
    autoCard.append(cardHead('sparkles', 'amber', 'Outreach Automation', 'Configure default follow-up reminders and access your email template cards.'));

    const presetWrap = create('div', '', 'preset-pills');
    const presets = [
      [0, 'Off'],
      [2, '2 days'],
      [4, '4 days'],
      [7, '7 days'],
      [14, '14 days']
    ];
    const currentDays = Number(settings.defaultFollowUpDays ?? 4);
    presets.forEach(([d, label]) => {
      const p = create('button', label, 'preset-pill' + (currentDays === d ? ' active' : ''));
      p.type = 'button';
      p.onclick = () => {
        settings.defaultFollowUpDays = d;
        autoSaveSettings();
        renderSettings();
      };
      presetWrap.append(p);
    });

    const autoSendEnabled = Boolean(settings.agentConfig?.autoSendAfterQa);
    const autoSendToggleWrap = create('label', '', 'toggle-switch');
    const autoSendInp = create('input');
    autoSendInp.type = 'checkbox';
    autoSendInp.checked = autoSendEnabled;
    autoSendInp.onchange = () => {
      settings.agentConfig = { ...defaultAgentConfig, ...(settings.agentConfig || {}), autoSendAfterQa: Boolean(autoSendInp.checked) };
      autoSaveSettings();
      renderSettings();
      report(autoSendInp.checked
        ? 'Auto-approve & send enabled: finished agent emails that pass QA will send automatically via Gmail.'
        : 'Auto-approve & send disabled: drafts will wait for your manual approval.');
    };
    autoSendToggleWrap.append(autoSendInp, create('span', '', 'toggle-slider'), create('span', autoSendEnabled ? 'ON' : 'OFF'));

    const autoSendDelaySlider = buildAutoSendDelayControl(val => {
      settings.agentConfig = { ...defaultAgentConfig, ...(settings.agentConfig || {}), autoSendDelayMinutes: val };
      autoSaveSettings();
      report(`Auto-send grace period set to ${formatDelayLabel(val)}.`);
    });

    autoCard.append(
      actionRow(
        'Auto-approve & send after agent finishes',
        account.mailbox
          ? `Connected as ${account.mailbox}. When ON, completed investigations that pass QA with a valid, uncontacted recipient email will send automatically.`
          : 'Connect Gmail in Integrations first. When ON, completed investigations that pass QA with a valid, uncontacted recipient email will send automatically.',
        autoSendToggleWrap
      ),
      actionRow(
        'Auto-send grace period',
        'Pause after an investigation finishes before sending so you have time to review or cancel.',
        autoSendDelaySlider
      ),
      actionRow('Default Follow-up Reminder', 'Automatically sets a follow-up due date after sending an initial outreach email.', presetWrap),
      actionRow(
        `Email Template Cards (${settings.templates.length} saved)`,
        'Create, edit, and preview your outreach templates directly on the Broadcast page.',
        btnWithIcon('send', 'Manage Templates', () => { location.hash = '#broadcast'; }, 'btn-soft')
      )
    );

    const personaCard = buildPersonaAndAddedToolsCard(() => {
      autoSaveSettings();
      renderSettings();
    });
    panel.append(personaCard, idCard, autoCard);
  } else if (settingsTab === 'research') {
    const rCfg = getResearchConfig();
    const agentCfg = { ...defaultAgentConfig, ...(settings.agentConfig || {}) };
    const saveResearchCfg = async (patch = {}, reRender = false) => {
      const next = { ...getResearchConfig(), ...patch };
      settings.researchConfig = next;
      autoSaveSettings();
      try {
        await api('/api/research/jobs', { action: 'save_config', ...next });
      } catch (err) {
        report(err.message, true);
      }
      if (reRender) renderSettings();
    };
    const saveAgentCfg = (patch = {}, reRender = false) => {
      settings.agentConfig = { ...agentCfg, ...patch };
      autoSaveSettings();
      if (reRender) renderSettings();
    };

    const makeToggle = (checked, onChange) => {
      const wrap = create('label', '', 'toggle-switch');
      const inp = create('input');
      inp.type = 'checkbox';
      inp.checked = Boolean(checked);
      inp.onchange = () => onChange(Boolean(inp.checked));
      wrap.append(inp, create('span', '', 'toggle-slider'), create('span', checked ? 'ON' : 'OFF'));
      return wrap;
    };

    // 1. Schedule, Worker Pause & Daily Research Capacity
    const capCard = create('article', '', 'surface card-pad stack');
    const workerPill = create('span', rCfg.paused ? 'Worker Paused' : `Active · ${rCfg.dailyLimit}/day`, rCfg.paused ? 'pill wait' : 'pill');
    capCard.append(cardHead(
      'clock',
      '',
      'Schedule & Daily Research Capacity',
      'Control when background folder research runs, how many businesses drain per day (processing in batches), and pause/resume scheduling.',
      workerPill
    ));

    const schedGrid = create('div', '', 'grid-2');
    const rTimeField = field('Daily Scheduled Start Time', 'runTime', (rCfg.runTime || '11:00').slice(0, 5), { type: 'time' });
    const rZoneField = field('Time Zone (IANA)', 'timeZone', rCfg.timeZone || 'Africa/Lagos', { placeholder: 'e.g. Africa/Lagos, America/New_York, UTC' });
    const tzDatalist = create('datalist');
    tzDatalist.id = 'settings-research-tz';
    for (const tz of [...new Set(['Africa/Lagos', 'UTC', ...(Intl.supportedValuesOf?.('timeZone') || [])])]) {
      tzDatalist.append(new Option(tz, tz));
    }
    rZoneField.lastChild.setAttribute('list', tzDatalist.id);
    rTimeField.lastChild.onchange = () => {
      if (/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(rTimeField.lastChild.value)) {
        saveResearchCfg({ runTime: rTimeField.lastChild.value }, true);
      }
    };
    rZoneField.lastChild.onchange = () => {
      const val = rZoneField.lastChild.value.trim();
      if (val) saveResearchCfg({ timeZone: val }, true);
    };
    schedGrid.append(rTimeField, rZoneField);

    const limitPresets = create('div', '', 'preset-pills');
    for (const lim of [10, 20, 40, 75, 150]) {
      const p = create('button', `${lim}/day`, 'preset-pill' + (Number(rCfg.dailyLimit) === lim ? ' active' : ''));
      p.type = 'button';
      p.onclick = () => saveResearchCfg({ dailyLimit: lim }, true);
      limitPresets.append(p);
    }
    const customLimitField = field('Custom Daily Business Limit (1–500)', 'dailyLimit', String(rCfg.dailyLimit || 20), { type: 'number' });
    customLimitField.lastChild.min = '1';
    customLimitField.lastChild.max = '500';
    customLimitField.lastChild.onchange = () => {
      const n = Math.max(1, Math.min(500, Math.round(Number(customLimitField.lastChild.value) || 20)));
      saveResearchCfg({ dailyLimit: n }, true);
    };

    const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    capCard.append(
      actionRow(
        'Pause Background Research Worker',
        'Stops new queued jobs from starting on cron ticks while keeping all completed dossiers and ready drafts available to review and send.',
        makeToggle(rCfg.paused, val => saveResearchCfg({ paused: val }, true))
      ),
      schedGrid,
      tzDatalist,
      actionRow(
        'Detected Browser Time Zone',
        `Your device is currently in ${browserTz}.`,
        button(`Use ${browserTz}`, () => saveResearchCfg({ timeZone: browserTz }, true), 'btn-soft')
      ),
      actionRow(
        'Daily Research Limit Presets',
        `Caps daily background research cost. A folder of 100 businesses takes ~${Math.ceil(100 / Math.max(1, rCfg.dailyLimit))} scheduled day(s) at ${rCfg.dailyLimit}/day.`,
        limitPresets
      ),
      customLimitField
    );

    // 2. Research Mode, Contact Verification & Folder Intake Rules
    const qualityCard = create('article', '', 'surface card-pad stack');
    qualityCard.append(cardHead(
      'sparkles',
      'amber',
      'Research Depth, Contact Verification & Folder Intake',
      'Set default Standard vs Deep multi-run mode, contact quality gates for ready drafts, and folder intake exclusion rules.'
    ));

    const modePills = create('div', '', 'preset-pills');
    for (const [mKey, mLbl] of [
      ['standard', 'Standard (Fast · 1 pass)'],
      ['deep', 'Deep Research (Multi-run · Web + MX)']
    ]) {
      const b = create('button', mLbl, 'preset-pill' + (rCfg.defaultMode === mKey ? ' active' : ''));
      b.type = 'button';
      b.onclick = () => saveResearchCfg({ defaultMode: mKey }, true);
      modePills.append(b);
    }

    const excludeField = field('Default Folder Exclude Terms (comma-separated)', 'defaultExcludeTerms', rCfg.defaultExcludeTerms || '', {
      placeholder: 'e.g. directory, wikipedia, association, gov, aggregator',
      maxLength: 300
    });
    excludeField.lastChild.onchange = () => saveResearchCfg({ defaultExcludeTerms: excludeField.lastChild.value.trim() });
    const crawlPagesField = selectField('Maximum business website pages to crawl', 'websiteCrawlMaxPages', {
      '10': '10 pages (quick)',
      '25': '25 pages (recommended)',
      '50': '50 pages (deep)',
      '100': '100 pages (maximum)'
    }, String(rCfg.websiteCrawlMaxPages || 25));
    crawlPagesField.lastChild.onchange = () => saveResearchCfg({ websiteCrawlMaxPages: Number(crawlPagesField.lastChild.value) || 25 }, true);

    qualityCard.append(
      actionRow(
        'Default Research Mode',
        'Deep Research continues its Crawlee website crawl across worker runs, then gathers external web/reviews/news and checks email domains before citing pitch sources.',
        modePills
      ),
      actionRow(
        'Auto-Skip Previously Contacted & Suppressed Leads',
        'Automatically excludes businesses with existing Gmail threads, unsubscribed, declined, or bounced status when starting folder research.',
        makeToggle(rCfg.autoSkipContacted, val => saveResearchCfg({ autoSkipContacted: val }, true))
      ),
      actionRow(
        'Require DNS MX-Valid Domain Email for Ready Drafts',
        'When ON, discovered emails whose domain has no valid MX mail server records are routed to Needs Attention instead of Drafts to Review.',
        makeToggle(rCfg.requireMxValid, val => saveResearchCfg({ requireMxValid: val }, true))
      ),
      actionRow(
        'Allow Generic Role Inboxes (info@, hello@, contact@)',
        'When OFF, generic role addresses are held in Needs Attention so you can verify a founder or named contact before approving outreach.',
        makeToggle(rCfg.allowGenericEmails, val => saveResearchCfg({ allowGenericEmails: val }, true))
      ),
      actionRow(
        'Deep Website Crawl Limit',
        'Crawlee follows same-site links and sitemap pages, respects robots.txt, and extracts contact details and business evidence up to this page limit.',
        crawlPagesField.lastChild
      ),
      excludeField
    );

    // 3. Retry Policy & Queue Shortcut
    const retryCard = create('article', '', 'surface card-pad stack');
    retryCard.append(cardHead(
      'refresh',
      'blue',
      'Worker Retries & Error Backoff',
      'Configure how many times the worker retries unreachable websites or transient AI errors before moving a job to Needs Attention.'
    ));
    const retryGrid = create('div', '', 'grid-2');
    const maxRetriesField = selectField('Max Automatic Retries', 'maxRetries', {
      '1': '1 attempt (Fail fast)',
      '2': '2 attempts',
      '3': '3 attempts (Recommended)',
      '5': '5 attempts',
      '8': '8 attempts'
    }, String(rCfg.maxRetries || 3));
    const backoffField = selectField('Retry Backoff Base Interval', 'retryBackoffMinutes', {
      '5': '5 minutes',
      '15': '15 minutes (Recommended)',
      '30': '30 minutes',
      '60': '60 minutes',
      '120': '2 hours'
    }, String(rCfg.retryBackoffMinutes || 15));
    maxRetriesField.lastChild.onchange = () => saveResearchCfg({ maxRetries: Number(maxRetriesField.lastChild.value) || 3 });
    backoffField.lastChild.onchange = () => saveResearchCfg({ retryBackoffMinutes: Number(backoffField.lastChild.value) || 15 });
    retryGrid.append(maxRetriesField, backoffField);

    retryCard.append(
      retryGrid,
      actionRow(
        'Open scheduled research & folder batches',
        'View live batch progress, tend to Needs Attention leads, and approve Gmail drafts.',
        btnWithIcon('search', 'Open scheduled research', () => openResearchQueue(), 'btn-soft')
      )
    );

    const agentCard = create('article', '', 'surface card-pad stack');
    agentCard.append(cardHead(
      'sparkles', 'blue', 'Agent Studio Settings',
      'Set daily investigation capacity, per-batch investigation and mailing caps, auto-send behavior, competitor research, retry count, and pause controls.'
    ));
    const agentMode = selectField('Default investigation depth', 'defaultMode', {
      deep: 'Deep research (recommended)', standard: 'Standard research'
    }, agentCfg.defaultMode);
    agentMode.lastChild.onchange = () => saveAgentCfg({ defaultMode: agentMode.lastChild.value }, true);
    const agentLimit = field('Maximum new investigations per day (1–100)', 'dailyRunLimit', String(agentCfg.dailyRunLimit), { type: 'number' });
    agentLimit.lastChild.min = '1';
    agentLimit.lastChild.max = '100';
    agentLimit.lastChild.onchange = () => saveAgentCfg({ dailyRunLimit: Math.max(1, Math.min(100, Math.round(Number(agentLimit.lastChild.value) || 10))) }, true);
    const bulkInvestigationLimit = field('Maximum businesses per bulk investigation (1–100)', 'bulkInvestigationLimit', String(agentCfg.bulkInvestigationLimit), { type: 'number' });
    bulkInvestigationLimit.lastChild.min = '1';
    bulkInvestigationLimit.lastChild.max = '100';
    bulkInvestigationLimit.lastChild.onchange = () => saveAgentCfg({ bulkInvestigationLimit: Math.max(1, Math.min(100, Math.round(Number(bulkInvestigationLimit.lastChild.value) || 100))) }, true);
    const agentConcurrency = selectField('Maximum active investigations', 'maxConcurrentRuns', {'1':'1 at a time','2':'2 at a time (recommended)','3':'3 at a time'}, String(agentCfg.maxConcurrentRuns || 2));
    agentConcurrency.lastChild.onchange = async () => {
      const previous = Number(settings.agentConfig?.maxConcurrentRuns) || 2;
      agentConcurrency.lastChild.disabled = true;
      try {
        const res=await api('/api/agents/runs',{action:'set_concurrency',maxConcurrentRuns:Number(agentConcurrency.lastChild.value)});
        settings.agentConfig={...defaultAgentConfig,...settings.agentConfig,maxConcurrentRuns:res.maxConcurrentRuns};
        if (currentUser?.id) localStorage.setItem(userSettingsKey(currentUser.id),JSON.stringify(settings));
        flashSaved();
        renderSettings();
      } catch(error) { agentConcurrency.lastChild.value=String(previous); report(error.message,true); }
      finally { agentConcurrency.lastChild.disabled=false; }
    };
    const bulkMailLimit = field('Maximum recipients per bulk campaign (1–1,000; plan cap applies)', 'bulkMailLimit', String(agentCfg.bulkMailLimit), { type: 'number' });
    bulkMailLimit.lastChild.min = '1';
    bulkMailLimit.lastChild.max = '1000';
    bulkMailLimit.lastChild.onchange = () => saveAgentCfg({ bulkMailLimit: Math.max(1, Math.min(1000, Math.round(Number(bulkMailLimit.lastChild.value) || 1000))) }, true);
    const agentRetries = selectField('Maximum attempts per agent step', 'maxRetries', {
      '1': '1 attempt', '2': '2 attempts', '3': '3 attempts', '5': '5 attempts', '8': '8 attempts'
    }, String(agentCfg.maxRetries));
    agentRetries.lastChild.onchange = () => saveAgentCfg({ maxRetries: Number(agentRetries.lastChild.value) || 3 }, true);
    agentCard.append(
      agentMode,
      agentLimit,
      agentConcurrency,
      create('small','New businesses wait for a free slot. Existing running investigations finish safely.'),
      bulkInvestigationLimit,
      bulkMailLimit,
      agentRetries,
      actionRow(
        'Auto-approve & send email after agent finishes',
        account.mailbox
          ? `Automatically send verified drafts via ${account.mailbox} once all 7 steps finish, QA passes, and the recipient has no prior outreach.`
          : 'Connect Gmail in Integrations to enable automatic sending. Once enabled, finished runs that pass QA send automatically.',
        makeToggle(agentCfg.autoSendAfterQa, value => {
          saveAgentCfg({ autoSendAfterQa: value }, true);
          report(value
            ? 'Auto-approve & send enabled: finished agent emails that pass QA will send automatically via Gmail.'
            : 'Auto-approve & send disabled: drafts will wait for your manual approval.');
        })
      ),
      actionRow(
        'Auto-send grace period',
        'Wait 0–10 minutes after an investigation finishes before auto-sending so you can review or cancel.',
        buildAutoSendDelayControl(val => {
          saveAgentCfg({ autoSendDelayMinutes: val }, false);
          report(`Auto-send grace period set to ${formatDelayLabel(val)}.`);
        })
      ),
      actionRow('Competitor research', 'Search for public competitor references and include them in the strategy dossier.', makeToggle(agentCfg.includeCompetitors, value => saveAgentCfg({ includeCompetitors: value }, true))),
      actionRow('Pause new Agent Studio runs', 'Stops new investigations. Existing runs remain available to the background worker.', makeToggle(agentCfg.pauseNewRuns, value => saveAgentCfg({ pauseNewRuns: value }, true))),
      actionRow('Open Agent Studio', 'Launch investigations and review completed dossiers and outreach drafts.', btnWithIcon('sparkles', 'Open Agent Studio', () => { location.hash = '#agents'; }, 'btn-soft'))
    );

    const scheduled = create('details', '', 'account-disclosure settings-disclosure');
    scheduled.append(create('summary', 'Scheduled research preferences'), capCard, qualityCard, retryCard);
    panel.append(agentCard, scheduled);
  } else if (settingsTab === 'data') {
    const scraperCard = create('article', '', 'surface card-pad');
    const tierLevel = getUserTierLevel();
    const autoBadge = create('span', settings.autoEnrichDiscovery ? 'Enabled' : 'Off by default', settings.autoEnrichDiscovery ? 'pill' : 'pill neutral');
    scraperCard.append(cardHead(
      'sparkles',
      '',
      'Discovery Scraper & Auto-Enrichment',
      'Control automatic background website combing for emails, Cloudflare-protected addresses, logos, and ESP tech stacks during live discovery.',
      autoBadge
    ));

    const toggleWrap = create('label', '', 'toggle-switch');
    const toggleInput = create('input');
    toggleInput.type = 'checkbox';
    toggleInput.checked = Boolean(settings.autoEnrichDiscovery);
    toggleInput.onchange = () => {
      if (toggleInput.checked && tierLevel < 3) {
        toggleInput.checked = false;
        requireTier(3, 'Auto-Comb Websites During Discovery', 'Automatically crawl discovered websites for Cloudflare-decoded emails, JSON-LD contacts, business logos, and email-marketing stacks on Gold (Pro), Premium, and Diamond plans.');
        return;
      }
      settings.autoEnrichDiscovery = Boolean(toggleInput.checked);
      autoSaveSettings();
      syncDiscoverTierControls();
      renderSettings();
      report(settings.autoEnrichDiscovery
        ? 'Enabled Auto-Comb Websites during live discovery.'
        : 'Disabled Auto-Comb Websites (leads will scrape fast; enrich on demand anytime).');
    };
    const slider = create('span', '', 'toggle-slider');
    const toggleTxt = create('span', settings.autoEnrichDiscovery ? 'ON' : 'OFF');
    toggleWrap.append(toggleInput, slider, toggleTxt);

    scraperCard.append(
      actionRow(
        'Auto-Comb Websites During Discovery (Gold+)',
        'Off by default. Turn ON to automatically extract obfuscated/Cloudflare emails, social links, logos, and Klaviyo/Mailchimp/Shopify stacks as leads stream in.',
        toggleWrap
      )
    );

    const dataCard = create('article', '', 'surface card-pad');
    dataCard.append(cardHead('folder', 'blue', 'Lead Data & Enrichment', 'Import, export, or bulk-enrich your saved business leads.'));

    const missingCount = leads.filter(l => !l.email && l.website).length;
    const dlTpl = create('a', 'Download Template');
    dlTpl.href = '/business-import.csv';
    dlTpl.download = 'business-import.csv';
    dlTpl.className = 'secondary';
    dlTpl.style.cssText = 'text-decoration:none;padding:9px 14px;border-radius:10px;border:1px solid var(--line);font-size:13.5px;font-weight:600;color:var(--ink)';

    dataCard.append(
      actionRow('Import Businesses (CSV)', 'Upload a Job Hunta or Bing Maps Scraper CSV file into your workspace.', btnWithIcon('plus', 'Import CSV', importLeads, 'btn-soft'), dlTpl),
      actionRow('Export Saved Leads', `Download all ${leads.length} saved business lead(s) as a clean CSV spreadsheet.`, btnWithIcon('fileText', 'Export CSV', exportLeads, 'btn-soft')),
      actionRow('Bulk Website Email Combing', missingCount ? `${missingCount} saved business(es) have websites without an email address yet.` : 'All saved businesses with websites already have emails or were combed.', btnWithIcon('sparkles', enrichingAll ? 'Combing…' : `Enrich Missing (${missingCount})`, enrichMissingEmails, 'btn-soft'))
    );

    const toolsCard = create('article', '', 'surface card-pad');
    toolsCard.append(cardHead('settings', 'slate', 'Workspace Tools', 'Quick shortcuts and local cache controls.'));
    toolsCard.append(
      actionRow('Business Discovery', 'Jump straight to the multi-engine, store/ESP & Reddit scraper to find new leads.', btnWithIcon('search', 'Find Businesses', () => { location.hash = '#discover'; })),
      actionRow('Reset Local Browser Cache', 'Clears cached browser data and reloads your latest workspace from Supabase.', button('Clear Local Cache', () => {
        if (!window.confirm('Clear the local browser cache? Unsynced changes may be lost.')) return;
        if (currentUser?.id) {
          localStorage.removeItem(userLeadsKey(currentUser.id));
          localStorage.removeItem(userSettingsKey(currentUser.id));
        }
        report('Local browser cache cleared. Reloading workspace…');
        setTimeout(() => location.reload(), 600);
      }, true))
    );

    // Buyer-Intent Surge & Bombora CSV Importer
    const intentCard = create('article', '', 'surface card-pad stack');
    intentCard.append(cardHead(
      'trendingUp',
      'amber',
      'Buyer-Intent Signals (Bombora & External Intent Import)',
      'Upload a Bombora Company Surge CSV (columns: Company, Domain, Topic, Surge Score) to boost AI Lead Scores and prioritize surging accounts.'
    ));
    intentCard.append(
      actionRow(
        'Import Bombora / Intent CSV',
        'Enriches both your Saved Leads and the Job Hunta B2B Contact Database with Surge Topics.',
        btnWithIcon('plus', 'Upload Intent CSV', () => {
          const inp = document.createElement('input');
          inp.type = 'file';
          inp.accept = '.csv,text/csv';
          inp.onchange = async () => {
            const file = inp.files?.[0];
            if (!file) return;
            const text = await file.text();
            const lines = text.split(/\r?\n/).filter(Boolean);
            if (lines.length < 2) { report('CSV needs a header row and at least 1 intent record.', true); return; }
            const hdr = lines[0].split(',').map(h => h.replace(/^"|"$/g, '').trim().toLowerCase());
            const domIdx = hdr.findIndex(h => /domain|website|url/.test(h));
            const nameIdx = hdr.findIndex(h => /company|name|business/.test(h));
            const topIdx = hdr.findIndex(h => /topic|intent|category/.test(h));
            const scIdx = hdr.findIndex(h => /score|surge/.test(h));
            const signals = lines.slice(1, 350).map(ln => {
              const cols = ln.split(',').map(c => c.replace(/^"|"$/g, '').trim());
              return {
                domain: domIdx >= 0 ? cols[domIdx] : '',
                companyName: nameIdx >= 0 ? cols[nameIdx] : '',
                topic: topIdx >= 0 ? cols[topIdx] : 'Bombora Company Surge',
                surgeScore: scIdx >= 0 ? Number(cols[scIdx]) || 80 : 80
              };
            }).filter(r => r.domain || r.companyName);
            try {
              const res = await api('/api/intent/ingest', { signals });
              report(`Imported ${res.indexedCompanies} intent records (${res.enrichedLeads} saved leads boosted)!`);
            } catch (err) { report(err.message, true); }
          };
          inp.click();
        }, 'btn-soft')
      )
    );

    const advanced = create('details', '', 'account-disclosure settings-disclosure');
    advanced.append(create('summary', 'Advanced data tools'), intentCard, toolsCard);
    panel.append(dataCard, advanced);
  } else if (settingsTab === 'account') {
    const tierLabel = currentUser?.usage?.label || 'Basic';
    const accCard = create('article', '', 'surface card-pad');
    const tierPill = create('span', '', 'pill');
    tierPill.append(planBadgeEl(getActiveTier().key, 24), document.createTextNode(`${tierLabel} Plan`));
    accCard.append(cardHead('crown', 'amber', 'Account & Subscription', 'Your account details and current plan.', tierPill));

    accCard.append(
      kvItem('Account Name', currentUser?.name || settings.senderName || 'Job Hunta User'),
      kvItem('Email Address', currentUser?.email || '—'),
      actionRow('Subscription and payments', 'View your current plan and recorded payment history.', btnWithIcon('barChart', 'Open profile', () => { location.hash = '#profile'; }, 'btn-soft'))
    );

    const secCard = create('article', '', 'surface card-pad');
    secCard.append(
      cardHead('lock', 'slate', 'Session & Security', 'Manage your active login session on this device.'),
      actionRow('Sign Out of Job Hunta', 'Securely end your current session and return to the sign-in screen.', btnWithIcon('logOut', 'Log Out', async () => {
        try { await api('/api/auth/logout', {}); } catch {}
        showAuthScreen();
      }, 'danger'))
    );

    const support = create('details', '', 'account-disclosure');
    support.append(create('summary', 'Support information'), kvItem('Workspace ID', currentUser?.id || '-'));
    const category=create('select'); category.setAttribute('aria-label','Inquiry category');
    for(const [value,label] of [['technical','Technical issue'],['billing','Billing'],['account','Account'],['feedback','Feedback'],['other','Other']]){
      const opt=create('option',label);opt.value=value;category.append(opt);
    }
    const message=create('textarea');message.maxLength=2000;message.rows=4;message.placeholder='Tell us how we can help. Do not include passwords or API keys.';message.setAttribute('aria-label','Support message');
    const supportStatus=create('p','','small');supportStatus.setAttribute('aria-live','polite');
    const submit=btnWithIcon('mail','Submit inquiry',async()=>{
      if(message.value.trim().length<10){supportStatus.textContent='Please provide at least 10 characters.';return;}
      submit.disabled=true;
      try{const result=await api('/api/support/inquiries',{category:category.value,message:message.value.trim()});message.value='';supportStatus.textContent='Inquiry received. Reference: '+result.id;}
      catch(error){supportStatus.textContent=error.message||'Could not submit inquiry. Try again.';}finally{submit.disabled=false;}
    },'btn-soft');
    const supportForm=create('div','','stack');supportForm.append(create('p','Contact Jobhunta support. Only authorized admins can view your inquiry.','small'),category,message,submit,supportStatus);support.append(supportForm);
    panel.append(accCard, secCard, support);
  }

  shell.append(navShell, panel);
  container.replaceChildren(topHeader, shell);
}

async function openGeminiStatusModal(onStatusChange = null) {
  const content = create('div', '', 'stack');
  const note = create('p', 'To use your own Gemini API key without linking a project, add a secret named CUSTOM_GEMINI_API_KEY in AI Studio → Settings → Secrets (it automatically overrides GEMINI_API_KEY). Keys stay strictly on the server and are never stored in the browser.', 'small');
  const modalBadgeRow = create('div', '', 'actions');
  const modalBadge = create('span', '', 'pill neutral');
  modalBadge.append(create('i', '', 'status-dot'), document.createTextNode('Checking…'));
  modalBadgeRow.append(modalBadge);
  const configSummary = create('div', '', 'surface card-pad stack');
  configSummary.append(create('p', 'Checking server configuration…', 'small'));
  const resultsWrap = create('div', '', 'stack');
  const statusLine = create('p', '', 'small');
  statusLine.setAttribute('role', 'status');

  const syncModalBadge = data => {
    let cls = 'pill neutral';
    let label = 'Status unavailable';
    if (data) {
      if (!data.configured) { cls = 'pill warn'; label = 'Not Configured'; }
      else if (data.overallOk === true || data.lastValidation?.overallOk === true) { cls = 'pill'; label = 'Active & Validated'; }
      else if (data.overallOk === false || data.lastValidation?.overallOk === false) { cls = 'pill warn'; label = 'Validation Failed'; }
      else { cls = 'pill wait'; label = 'Configured · Unverified'; }
    }
    modalBadge.className = cls;
    modalBadge.replaceChildren(create('i', '', 'status-dot'), document.createTextNode(label));
    if (typeof onStatusChange === 'function' && data) onStatusChange(data);
  };

  const renderChecks = data => {
    syncModalBadge(data);
    const checksList = Array.isArray(data.checks) ? data.checks : data.lastValidation?.checks;
    configSummary.replaceChildren(
      kvItem('Secret Name', data.source || 'GEMINI_API_KEY (Settings → Secrets)'),
      kvItem('Server Status', data.configured ? 'Configured' : 'Missing'),
      ...(data.lastValidation?.checkedAt
        ? [kvItem('Last Verified', new Date(data.lastValidation.checkedAt).toLocaleString())]
        : []),
      ...(data.hadSurroundingQuotes
        ? [kvItem('Formatting Warning', 'Surrounding quotes detected around your key — remove quotes in Settings → Secrets.')]
        : [])
    );
    if (Array.isArray(checksList)) {
      if (!checksList.length) {
        resultsWrap.replaceChildren(create('p', 'Add CUSTOM_GEMINI_API_KEY or GEMINI_API_KEY in AI Studio → Settings → Secrets, then click "Validate Live Connection".', 'small'));
        return;
      }
      const wrap = create('div', '', 'agent-table-scroll');
      const table = document.createElement('table');
      table.className = 'agent-data-table';
      const thead = document.createElement('thead');
      const hRow = document.createElement('tr');
      for (const col of ['Model', 'Status', 'Latency', 'Result']) {
        const th = document.createElement('th');
        th.scope = 'col';
        th.textContent = col;
        if (col === 'Latency') th.className = 'num';
        hRow.append(th);
      }
      thead.append(hRow);
      const tbody = document.createElement('tbody');
      for (const check of checksList) {
        const tr = document.createElement('tr');
        tr.append(
          create('td', check.model, 'mono-cell'),
          create('td', `${check.ok ? 'PASS' : 'FAIL'} (${check.status})`, check.ok ? 'agent-state-ok nowrap-cell' : 'agent-state-bad nowrap-cell'),
          create('td', `${check.latencyMs}ms`, 'num'),
          create('td', check.message, 'small')
        );
        tbody.append(tr);
      }
      table.append(thead, tbody);
      wrap.append(table);
      resultsWrap.replaceChildren(wrap);
    }
  };

  const validateBtn = btnWithIcon('sparkles', 'Validate Live Connection', async () => {
    validateBtn.disabled = true;
    statusLine.textContent = 'Testing live Gemini endpoints…';
    try {
      const data = await api('/api/settings/gemini-validate', {});
      renderChecks(data);
      statusLine.textContent = data.overallOk
        ? 'Live Gemini connection verified. Agent Studio is ready.'
        : data.configured
          ? 'Validation failed — review the error details above and update CUSTOM_GEMINI_API_KEY or GEMINI_API_KEY in AI Studio → Settings → Secrets.'
          : 'No Gemini API key is configured yet in AI Studio → Settings → Secrets.';
    } catch (error) {
      statusLine.textContent = error.message;
    } finally {
      validateBtn.disabled = false;
    }
  });
  validateBtn.type = 'button';

  const acts = create('div', '', 'actions');
  acts.append(validateBtn);
  content.append(note, modalBadgeRow, configSummary, acts, statusLine, resultsWrap);
  show('Gemini API Status & Live Validation', content);

  try {
    const initial = await api('/api/settings/gemini-validate');
    renderChecks(initial);
  } catch (error) {
    syncModalBadge(null);
    configSummary.replaceChildren(create('p', error.message, 'small'));
  }
}

/* ---------------- SHARED HELPERS & MODALS ---------------- */
function field(label, name, value = '', { type = 'text', required = false, maxLength = 160, placeholder = '' } = {}) {
  const wrapper = create('label', label);
  const input = create(type === 'textarea' ? 'textarea' : 'input');
  if (type !== 'textarea') input.type = type;
  input.name = name;
  input.value = value || '';
  input.required = required;
  if (placeholder) input.placeholder = placeholder;
  if (type !== 'date' && type !== 'number') input.maxLength = maxLength;
  wrapper.append(input);
  return wrapper;
}

function selectField(label, name, optionsMap, currentValue = '') {
  const wrapper = create('label', label);
  const select = create('select');
  select.name = name;
  for (const [value, text] of Object.entries(optionsMap)) select.add(new Option(text, value));
  select.value = currentValue || '';
  wrapper.append(select);
  return wrapper;
}

function show(title, ...content) {
  $('#dialog-title').textContent = title;
  $('#dialog-body').replaceChildren(...content);
  if (!dialog.open) dialog.showModal();
}

function editLead(lead) {
  const form = create('form', '', 'stack');
  const submit = create('button', 'Save Lead');
  const feedback = create('div', '', 'small');
  const statusSelect = selectField('Lead status', 'classification', { '': 'Automatic', ...statusNames }, lead?.classification || '');
  const actions = create('div', '', 'actions');
  actions.append(submit);
  if (lead) actions.append(button('Delete', () => { dialog.close(); deleteLead(lead); }, 'danger'));

  const allTags = getCustomTags();
  const selectedTagIds = new Set(normalizeLeadTagIds(lead?.tags, new Set(allTags.map(t => t.id))));
  const tagsSection = create('div', '', 'stack');
  tagsSection.style.gap = '6px';
  const tagsHead = create('div', '', 'agent-history-head');
  tagsHead.append(create('small', 'Custom tags (priority / campaign)', 'small'));
  const manageLink = button('Manage tags', () => openTagManagerModal(), 'btn-soft');
  manageLink.type = 'button';
  tagsHead.append(manageLink);
  const tagPickerWrap = create('div', '', 'tag-picker-grid');
  const renderFormTags = () => {
    tagPickerWrap.replaceChildren();
    if (!allTags.length) {
      tagPickerWrap.append(create('small', 'No custom tags yet — click Manage tags to add one.', 'small'));
      return;
    }
    for (const tag of allTags) {
      const p = getTagPalette(tag.color);
      const isSel = selectedTagIds.has(tag.id);
      const opt = create('button', '', `tag-picker-opt${isSel ? ' is-selected' : ''}`);
      opt.type = 'button';
      opt.style.setProperty('--tag-bg', p.bg);
      opt.style.setProperty('--tag-dot', p.dot);
      opt.style.setProperty('--tag-text', p.text);
      const dot = create('span', '', 'lead-tag-dot');
      dot.setAttribute('aria-hidden', 'true');
      opt.append(dot, document.createTextNode(tag.name));
      if (isSel) opt.append(create('span', '✓', 'tag-picker-check'));
      opt.onclick = () => {
        if (selectedTagIds.has(tag.id)) selectedTagIds.delete(tag.id);
        else selectedTagIds.add(tag.id);
        renderFormTags();
      };
      tagPickerWrap.append(opt);
    }
  };
  renderFormTags();
  tagsSection.append(tagsHead, tagPickerWrap);

  form.append(
    field('Business name', 'name', lead?.name, { required: true }),
    field('Industry', 'industry', lead?.industry),
    field('City', 'city', lead?.city),
    field('Business email', 'email', lead?.email, { type: 'email', maxLength: 254 }),
    field('Phone number', 'phone', lead?.phone, { type: 'tel', maxLength: 80 }),
    field('Website', 'website', lead?.website, { type: 'url', maxLength: 1024 }),
    field('Address', 'address', lead?.address, { maxLength: 400 }),
    field('Notes', 'about', lead?.about, { type: 'textarea', maxLength: 6000 }),
    statusSelect,
    field('Follow-up date', 'due', lead?.due, { type: 'date' }),
    tagsSection,
    feedback,
    actions
  );
  form.onsubmit = event => {
    event.preventDefault();
    const values = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, v.trim()]));
    if (!values.name) { feedback.textContent = 'Enter a business name.'; return; }
    if (duplicate(values, lead?.id)) { feedback.textContent = 'This business is already saved.'; return; }
    values.tags = [...selectedTagIds];
    if (lead) Object.assign(lead, values);
    else leads.unshift({ ...values, id: crypto.randomUUID(), savedAt: Date.now(), threads: [] });
    persist();
    if (results.length) renderResults();
    dialog.close();
  };
  show(lead ? 'Edit ' + lead.name : 'Add a Lead', form);
}

function importLeads() {
  if (!requireTier(3, 'CSV Import & Export', 'Import external Job Hunta or Bing Maps Scraper CSV files on Gold (Pro) and above.')) return;
  const form = create('form', '', 'stack');
  const label = create('label', 'Business CSV (Job Hunta or Bing Maps Scraper format)');
  const file = create('input');
  file.type = 'file'; file.accept = '.csv,text/csv'; file.required = true;
  label.append(file);
  const template = create('a', 'Download CSV template');
  template.href = '/business-import.csv'; template.download = 'business-import.csv';
  const feedback = create('div', '', 'small');
  const mappingPanel = create('div', '', 'stack');
  const submit = create('button', 'Import Businesses');
  submit.disabled = true;
  let inspected = null;
  let csvText = '';
  let mapSelects = [];
  const renderMapping = () => {
    mappingPanel.replaceChildren();
    if (!inspected) return;
    mappingPanel.append(create('strong', `${inspected.rowCount} data row(s) found. Match each CSV column to a lead field.`));
    mapSelects = inspected.headers.map((header, column) => {
      const wrap = create('label', '', 'stack');
      wrap.append(create('span', header));
      const select = create('select');
      select.append(new Option('Ignore column', ''));
      for (const [field, title] of BUSINESS_IMPORT_FIELDS) select.append(new Option(title, field));
      select.value = inspected.mappings[column] || '';
      select.onchange = () => { inspected.mappings[column] = select.value; renderMapping(); };
      const samples = inspected.sampleRows.map(row => row[column] || '').filter(Boolean).slice(0, 2);
      wrap.append(select, create('small', samples.length ? `Sample: ${samples.join(' · ')}` : 'No sample value', 'small'));
      return wrap;
    });
    const grid = create('div', '', 'grid-2');
    mapSelects.forEach(select => grid.append(select.parentElement));
    mappingPanel.append(grid);
    const mapped = inspected.mappings.filter(Boolean);
    const hasName = mapped.includes('name');
    const duplicateFields = mapped.some((field, i) => mapped.indexOf(field) !== i);
    submit.disabled = !hasName || duplicateFields;
    feedback.textContent = !hasName ? 'Map a column to Business name to continue.' : duplicateFields ? 'Each lead field can only be mapped once.' : '';
  };
  file.onchange = async () => {
    inspected = null;
    csvText = '';
    submit.disabled = true;
    try {
      csvText = await file.files[0].text();
      inspected = inspectBusinessCsv(csvText);
      renderMapping();
    } catch (error) { feedback.textContent = error.message; mappingPanel.replaceChildren(); }
  };
  form.append(template, label, mappingPanel, feedback, submit);
  form.onsubmit = event => {
    event.preventDefault();
    if (!inspected) return;
    submit.disabled = true;
    try {
      const { businesses, errors } = readBusinessCsv(csvText, inspected.mappings);
      let added = 0, skipped = 0;
      for (const b of businesses) {
        if (duplicate(b)) skipped++;
        else { leads.unshift({ ...b, id: crypto.randomUUID(), savedAt: Date.now(), threads: [] }); added++; }
      }
      persist();
      feedback.textContent = `${added} imported, ${skipped} duplicates skipped, ${errors.length} invalid rows.`;
      if (errors.length) feedback.title = errors.slice(0, 20).join('\n');
      if (added && typeof renderResults === 'function') renderResults();
    } catch (e) { feedback.textContent = e.message; }
    finally { submit.disabled = false; }
  };
  show('Import Businesses', form);
}

function exportLeads() {
  if (!requireTier(3, 'CSV Import & Export', 'Export your enriched business leads and audit scores to CSV on Gold (Pro) and above.')) return;
  if (!leads.length) return;
  const csv = writeBusinessCsv(leads);
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = create('a');
  link.href = url; link.download = `jobhunta-leads-${new Date().toLocaleDateString('en-CA')}.csv`;
  document.body.append(link); link.click(); link.remove(); URL.revokeObjectURL(url);
  report(`Exported ${leads.length} lead(s) to CSV.`);
}

function openBatchDiscoveryCsvExport() {
  if (!requireTier(3, 'CSV Import & Export', 'Export discovered businesses with canonical root domains and verified email addresses on Gold (Pro) and above.')) return;
  const visible = getVisibleSearchResults();
  if (!visible.length && !results.length && !leads.length) {
    report('Run a discovery search or save leads before exporting CSV.', true);
    return;
  }

  const form = create('form', '', 'stack');
  form.append(create('p', 'Download a spreadsheet-ready CSV containing canonical root domains, resolved URLs, page relations, and verified email status.', 'small'));

  const scopeLabel = create('label', 'Export scope');
  const scopeSelect = create('select');
  if (visible.length) scopeSelect.add(new Option(`Current filtered results (${visible.length})`, 'visible'));
  if (results.length) scopeSelect.add(new Option(`All discovered results in this session (${results.length})`, 'all_results'));
  if (leads.length) scopeSelect.add(new Option(`Saved workspace leads (${leads.length})`, 'leads'));
  scopeLabel.append(scopeSelect);

  const optionsWrap = create('div', '', 'csv-export-options');

  const onlyVerifiedLabel = create('label', '', 'csv-export-check');
  const onlyVerifiedInput = create('input');
  onlyVerifiedInput.type = 'checkbox';
  onlyVerifiedInput.checked = false;
  const onlyVerifiedCopy = create('span');
  onlyVerifiedCopy.append(
    create('strong', 'Verified email addresses only'),
    create('small', 'Include only businesses with an MX-verified or domain/source-verified valid email.')
  );
  onlyVerifiedLabel.append(onlyVerifiedInput, onlyVerifiedCopy);

  const dedupeLabel = create('label', '', 'csv-export-check');
  const dedupeInput = create('input');
  dedupeInput.type = 'checkbox';
  dedupeInput.checked = true;
  const dedupeCopy = create('span');
  dedupeCopy.append(
    create('strong', 'Deduplicate by canonical root domain'),
    create('small', 'Merge multiple landing/sub-pages under one root domain while keeping separate Etsy/Shopify shops distinct.')
  );
  dedupeLabel.append(dedupeInput, dedupeCopy);

  optionsWrap.append(onlyVerifiedLabel, dedupeLabel);

  const summary = create('div', '', 'csv-export-summary');
  const statRows = create('div', '', 'csv-export-stat');
  const statDomains = create('div', '', 'csv-export-stat');
  const statVerified = create('div', '', 'csv-export-stat');
  summary.append(statRows, statDomains, statVerified);

  const actions = create('div', '', 'actions');
  const downloadBtn = button('Download CSV', null, 'btn-primary');
  downloadBtn.type = 'submit';
  const cancelBtn = button('Cancel', () => dialog.close(), 'secondary');
  actions.append(downloadBtn, cancelBtn);

  const getDataset = () => {
    if (scopeSelect.value === 'all_results') return results;
    if (scopeSelect.value === 'leads') return leads;
    return visible;
  };

  const refreshPreview = () => {
    const out = writeDiscoveredBusinessCsv(getDataset(), {
      onlyVerifiedEmails: onlyVerifiedInput.checked,
      dedupeByCanonicalDomain: dedupeInput.checked
    });
    statRows.replaceChildren(create('strong', String(out.count)), create('span', 'Businesses to export'));
    statDomains.replaceChildren(create('strong', String(out.uniqueRootDomains)), create('span', 'Canonical root domains'));
    statVerified.replaceChildren(create('strong', String(out.verifiedEmailCount)), create('span', 'Verified emails'));
    downloadBtn.disabled = out.count === 0;
    downloadBtn.textContent = out.count ? `Download CSV (${out.count})` : 'No matching rows';
    return out;
  };

  scopeSelect.onchange = refreshPreview;
  onlyVerifiedInput.onchange = refreshPreview;
  dedupeInput.onchange = refreshPreview;
  refreshPreview();

  form.onsubmit = event => {
    event.preventDefault();
    const out = refreshPreview();
    if (!out.count) {
      report('No businesses matched your export filters.', true);
      return;
    }
    const url = URL.createObjectURL(new Blob(['\uFEFF' + out.csv], { type: 'text/csv;charset=utf-8' }));
    const link = create('a');
    const suffix = onlyVerifiedInput.checked ? '-verified-emails' : '';
    link.href = url;
    link.download = `jobhunta-discovered${suffix}-${new Date().toLocaleDateString('en-CA')}.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    dialog.close();
    report(`Exported ${out.count} business(es) (${out.uniqueRootDomains} root domains, ${out.verifiedEmailCount} verified emails) to CSV.`);
  };

  form.append(scopeLabel, optionsWrap, summary, actions);
  show('Batch Export Discovered Businesses (CSV)', form);
}

async function enrichMissingEmails() {
  if (!requireTier(4, 'Bulk Website Email & Audit Combing', 'Batch-crawl all saved leads lacking email addresses in one click on Premium (Agency) and Diamond plans.')) return;
  const targets = leads.filter(lead => !lead.email && lead.website);
  if (!targets.length || enrichingAll) return;
  enrichingAll = true;
  renderLeads();
  let foundCount = 0;
  let pythonFailures = 0;
  let scanFailures = 0;
  let processed = 0;
  let cursor = 0;
  const concurrency = Math.min(4, targets.length);
  const enrichBtn = $('#enrich-all');
  try {
    await Promise.all(Array.from({ length: concurrency }, async () => {
      while (cursor < targets.length) {
        const lead = targets[cursor++];
        if (!lead) break;
        try {
          const res = await api('/api/enrich', emailEnrichmentPayload(lead));
          delete lead.websiteScanError;
          lead.scanned = true;
          applyEnrichmentToItem(lead, res);
          if (res.email) foundCount++;
          if (res.emailResearchError) pythonFailures++;
        } catch (error) {
          lead.scanned = false;
          lead.websiteScanError = error.message;
          scanFailures++;
        }
        processed++;
        if (enrichBtn) {
          enrichBtn.textContent = `Combing ${processed}/${targets.length} (${foundCount} found)…`;
        }
        if (processed % 8 === 0 && currentUser?.id) {
          notifyLocalLeadCacheFallback(writeLocalLeadCache(currentUser.id, leads));
        }
      }
    }));
    try {
      await persist({ syncWorkspace: false });
      await persistLeadEnrichment(targets);
      const summary = [
        `Scanned ${targets.length - scanFailures} of ${targets.length} websites and found ${foundCount} email addresses.`,
        scanFailures ? `${scanFailures} scans failed and can be retried.` : '',
        pythonFailures ? `Python contact research could not finish for ${pythonFailures} businesses.` : ''
      ].filter(Boolean).join(' ');
      report(summary, scanFailures > 0 || pythonFailures > 0);
    } catch (error) {
      report(`Enrichment finished, but saved leads could not sync to Supabase: ${error.message}. Results remain in this browser.`, true);
    }
  } finally {
    enrichingAll = false;
    renderLeads();
  }
}

function interpolateTemplate(text = '', lead = {}) {
  const activePersona = getCurrentPersonaState().persona;
  const fallbackService = settings.senderService || activePersona.defaultService || 'digital growth and conversion optimization';
  const fallbackOpp = !lead.website
    ? 'launching a modern conversion-ready website'
    : lead.searchRank >= 11
      ? `moving ${lead.name || 'your business'} higher in ${lead.city || 'local'} search results`
      : `improving ${lead.name || 'your'} website conversions and client inquiries`;
  return text
    .replace(/\{\{\s*business_name\s*\}\}/gi, lead.name || 'there')
    .replace(/\{\{\s*city\s*\}\}/gi, lead.city || 'your area')
    .replace(/\{\{\s*industry\s*\}\}/gi, lead.industry || 'local')
    .replace(/\{\{\s*your_name\s*\}\}/gi, settings.senderName || currentUser?.name || 'Team')
    .replace(/\{\{\s*your_service\s*\}\}/gi, fallbackService)
    .replace(/\{\{\s*specific_opportunity\s*\}\}/gi, fallbackOpp)
    .replace(/\[your service\]/gi, fallbackService)
    .replace(/\[your name\]/gi, settings.senderName || currentUser?.name || 'Team');
}

function futureDateString(days) {
  if (!days || days <= 0) return '';
  const date = new Date(); date.setDate(date.getDate() + days);
  return date.toLocaleDateString('en-CA');
}

function formatBytes(bytes = 0) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

async function compressImageIfNeeded(file, dataUrl) {
  if (!file.type.startsWith('image/') || file.type === 'image/gif' || file.size <= 600 * 1024) {
    return { dataUrl, mimeType: file.type || 'application/octet-stream', size: file.size, filename: file.name };
  }
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = dataUrl;
    });
    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const compressedUrl = canvas.toDataURL('image/jpeg', 0.82);
    const b64Len = compressedUrl.length - compressedUrl.indexOf(',') - 1;
    const approxBytes = Math.floor((b64Len * 3) / 4);
    if (approxBytes < file.size) {
      const baseName = file.name.replace(/\.[^.]+$/, '') || 'image';
      return { dataUrl: compressedUrl, mimeType: 'image/jpeg', size: approxBytes, filename: `${baseName}.jpg` };
    }
  } catch {}
  return { dataUrl, mimeType: file.type || 'application/octet-stream', size: file.size, filename: file.name };
}

function createAttachmentPicker(attached = [], onChanged = () => {}) {
  const MAX_TOTAL_BYTES = 3 * 1024 * 1024; // Keeps base64 + JSON safely under Vercel's 4.5 MB limit
  const box = create('div', '', 'attach-box');
  const bar = create('div', '', 'attach-bar');
  const input = create('input');
  input.type = 'file';
  input.multiple = true;
  input.accept = 'image/*,.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.csv,.txt,.zip';
  input.hidden = true;

  const pickBtn = btnWithIcon('paperclip', `Attach Images / Files${getUserTierLevel() < 2 ? ' [Starter+]' : ''}`, () => {
    if (!requireTier(2, 'Email File & Image Attachments', 'Attach screenshots, audit graphics, and proposal PDFs to your outreach emails on Silver (Starter) and above.')) return;
    input.click();
  }, 'btn-soft', 14);
  const note = create('small', 'Max 5 files · 3 MB total (large images auto-compress)', 'small');
  bar.append(pickBtn, note, input);

  const chips = create('div', '', 'attach-chips');
  const renderChips = () => {
    chips.replaceChildren();
    attached.forEach((item, idx) => {
      const chip = create('div', '', 'attach-chip');
      if (item.previewUrl) {
        const img = create('img', '', 'attach-thumb');
        img.src = item.previewUrl;
        img.alt = item.filename;
        chip.append(img);
      } else {
        chip.append(iconEl('fileText', 15));
      }
      chip.append(create('span', item.filename), create('small', formatBytes(item.size)));
      const rm = create('button', '', 'attach-rm');
      rm.type = 'button';
      rm.setAttribute('aria-label', `Remove ${item.filename}`);
      rm.append(iconEl('x', 13));
      rm.onclick = () => { attached.splice(idx, 1); renderChips(); onChanged(); };
      chip.append(rm);
      chips.append(chip);
    });
  };

  input.onchange = async () => {
    const files = [...(input.files || [])];
    input.value = '';
    for (const file of files) {
      if (attached.length >= 5) { report('You can attach up to 5 files per email.', true); break; }
      const rawDataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Could not read file.'));
        reader.readAsDataURL(file);
      });
      const processed = await compressImageIfNeeded(file, rawDataUrl);
      const currentTotal = attached.reduce((s, a) => s + a.size, 0);
      if (currentTotal + processed.size > MAX_TOTAL_BYTES) {
        report(`"${processed.filename}" exceeds the 3 MB total attachment limit (${formatBytes(processed.size)}). Try a smaller file.`, true);
        continue;
      }
      const commaIdx = processed.dataUrl.indexOf(',');
      const dataBase64 = commaIdx !== -1 ? processed.dataUrl.slice(commaIdx + 1) : '';
      attached.push({
        filename: processed.filename,
        mimeType: processed.mimeType,
        size: processed.size,
        dataBase64,
        previewUrl: processed.mimeType.startsWith('image/') ? processed.dataUrl : ''
      });
    }
    renderChips();
    onChanged();
  };

  box.append(bar, chips);
  renderChips();
  return {
    el: box,
    getAttachments: () => attached.map(({ filename, mimeType, dataBase64 }) => ({ filename, mimeType, dataBase64 })),
    addFilePayload: ({ filename, mimeType, dataBase64, size }) => {
      const payloadSize = size || Math.round((dataBase64.length * 3) / 4);
      if (attached.length >= 5 || attached.reduce((sum,a)=>sum+a.size,0) + payloadSize > MAX_TOTAL_BYTES) {
        report('Attachment exceeds the 5-file / 3 MB total limit.', true);
        return false;
      }
      attached.push({
        filename,
        mimeType,
        size: size || Math.round((dataBase64.length * 3) / 4),
        dataBase64,
        previewUrl: mimeType.startsWith('image/') ? `data:${mimeType};base64,${dataBase64}` : ''
      });
      renderChips();
      onChanged();
      return true;
    },
    clear: () => { attached.length = 0; renderChips(); onChanged(); }
  };
}

function composeDirectEmail({ defaultTo = '', defaultSubject = '', defaultBody = '' } = {}) {
  const form = create('form', '', 'stack');
  const to = field('To (any email address)', 'to', defaultTo, { type: 'email', required: true, maxLength: 254, placeholder: 'you@example.com' });
  const subject = field('Subject', 'subject', defaultSubject, { required: true, maxLength: 160, placeholder: 'e.g. Test email from Job Hunta' });
  const body = field('Message', 'body', defaultBody, { type: 'textarea', required: true, maxLength: 16000, placeholder: 'Write your message here…' });
  body.lastChild.style.minHeight = '160px';
  const picker = createAttachmentPicker();
  const feedback = create('div', '', 'small');
  const submit = create('button', 'Send via Gmail');
  submit.disabled = !account.mailbox;
  const requestId = crypto.randomUUID();
  if (!account.mailbox) feedback.textContent = 'Connect your Gmail account in Settings → Integrations before sending.';

  form.append(to, subject, body, picker.el, feedback, submit);
  form.onsubmit = async event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    if (!values.to.trim() || !values.subject.trim() || !values.body.trim()) {
      feedback.textContent = 'Enter a recipient email, subject, and message.';
      return;
    }
    submit.disabled = true;
    feedback.textContent = 'Sending…';
    try {
      const toAddr = values.to.trim();
      const subj = values.subject.trim();
      const sent = await api('/api/send', {
        to: toAddr,
        subject: subj,
        body: values.body.trim(),
        attachments: picker.getAttachments(),
        direct: true,
        requestId
      });
      let targetLead = leads.find(l => norm(l.email) === norm(toAddr));
      if (!targetLead) {
        targetLead = {
          id: crypto.randomUUID(),
          name: toAddr.split('@')[0],
          email: toAddr,
          folder: 'Direct Emails',
          savedAt: Date.now(),
          threads: []
        };
        leads.unshift(targetLead);
      }
      if (!targetLead.threads) targetLead.threads = [];
      const conv = { id: sent.threadId, mailbox: account.mailbox, subject: subj, time: Date.now(), to: toAddr };
      if (!targetLead.threads.some(t => t.id === sent.threadId)) targetLead.threads.push(conv);
      if (!targetLead.due && settings.defaultFollowUpDays > 0) targetLead.due = futureDateString(settings.defaultFollowUpDays);
      selectedInboxKey = threadKey(conv);
      if (currentUser?.usage) currentUser.usage.emailsToday = (currentUser.usage.emailsToday || 0) + 1;
      pushNotification({
        icon: 'send',
        tone: '',
        title: `Email sent to ${toAddr}`,
        sub: subj,
        targetHash: '#inbox',
        inboxKey: norm(toAddr)
      });
      persist();
      dialog.close();
      report(`Email sent to ${toAddr}! It is now tracked in your Inbox for replies and follow-ups.`);
      syncThread(targetLead, conv).then(() => renderInbox()).catch(() => {});
    } catch (e) {
      feedback.textContent = e.message;
      submit.disabled = false;
    }
  };
  show(defaultTo ? 'Send Test Email' : 'Compose Direct Email', form);
}

function compose(lead, conversation, parent, customPitch = null) {
  const form = create('form', '', 'stack');
  const recipient = parent
    ? (parent.sent ? (parent.to || conversation?.to || lead.email) : (parent.replyTo || parent.from))
        .match(/<([^>]+)>/)?.[1] || (parent.sent ? (parent.to || conversation?.to || lead.email) : (parent.replyTo || parent.from))
    : customPitch?.to || lead.email;

  const defaultTpl = parent ? (settings.templates.find(t => t.id === 'followup') || settings.templates[0]) : settings.templates[0];
  const tplWrapper = create('label', 'Template');
  const tplSelect = create('select');
  tplSelect.add(new Option(customPitch ? 'AI Generated Pitch' : 'Select a template…', ''));
  for (const tpl of settings.templates) tplSelect.add(new Option(tpl.name, tpl.id));
  if (!parent && !customPitch && defaultTpl) tplSelect.value = defaultTpl.id;
  tplWrapper.append(tplSelect);

  const to = field('To', 'to', recipient, { type: 'email', required: true, maxLength: 254 });
  if (customPitch?.to) to.lastChild.readOnly = true;
  const subject = field('Subject', 'subject', customPitch?.subject || interpolateTemplate(defaultTpl?.subject || 'Quick introduction to {{business_name}}', lead), { required: true });
  const body = field('Message', 'body', customPitch?.body || interpolateTemplate(defaultTpl?.body || '', lead), { type: 'textarea', required: true, maxLength: 16000 });
  body.lastChild.style.minHeight = '190px';
  const picker = createAttachmentPicker();
  if (Array.isArray(customPitch?.attachments)) {
    for (const att of customPitch.attachments) picker.addFilePayload(att);
  }

  // AI Research Proof, Pictures & Documents Quick-Bundle Bar inside Composer
  const proofBar = create('div', '', 'composer-proof-bar');
  const proofHead = create('div', '', 'composer-proof-head');
  const richCbLabel = create('label', '', 'evidence-select-row');
  const richCb = create('input');
  richCb.type = 'checkbox';
  richCb.checked = Boolean(customPitch?.richProofDefault);
  richCbLabel.append(richCb, document.createTextNode('Embed Rich Clickable Links & Visual Proof Card inside Email (HTML)'));
  proofHead.append(create('strong', 'AI Research Proof & Attachments'), richCbLabel);

  const proofBtns = create('div', '', 'composer-proof-btns');
  proofBtns.append(
    btnWithIcon('fileText', '+ Research Doc (.html)', () => {
      if (!requireTier(2, 'Attach Visual Research Evidence Report', 'Attach visual research reports and files directly in Gmail on Silver (Starter) and above.')) return;
      const att = makeResearchHtmlAttachment(lead);
      if (picker.addFilePayload(att)) report(`Attached ${att.filename}.`);
    }, 'btn-soft', 12),
    btnWithIcon('camera', '+ Captured Pictures', async e => {
      if (!requireTier(2, 'Attach Captured Website Pictures', 'Attach captured site visuals and files directly in Gmail on Silver (Starter) and above.')) return;
      const btn = e.currentTarget;
      const prev = [...btn.childNodes];
      btn.disabled = true;
      btn.textContent = 'Fetching pictures…';
      try {
        const { chosenImages, images } = getSelectedEvidenceForLead(lead);
        const targets = (chosenImages.length ? chosenImages : images).slice(0, 3);
        if (!targets.length) {
          report('No website pictures captured yet — scan the business website first.', true);
          return;
        }
        const res = await api('/api/evidence-assets', {
          items: targets.map(i => ({ url: i.url, label: i.label }))
        });
        let added = 0;
        for (const att of res.attachments || []) {
          if (picker.addFilePayload(att)) added++;
        }
        report(added ? `Attached ${added} captured picture(s) to email.` : 'Could not fetch downloadable image files from this site; inline links will still work.');
      } catch (err) {
        report(err.message, true);
      } finally {
        btn.disabled = false;
        btn.replaceChildren(...prev);
      }
    }, 'btn-soft', 12),
    btnWithIcon('folder', '+ 4-Phase Solution Pack', () => {
      if (!requireTier(4, 'Attach 4-Phase Client Solution Pack', 'Attach standalone 4-phase turnaround proposals on Premium (Agency) and Diamond plans.')) return;
      const att = makeSolutionPackAttachment(lead);
      if (picker.addFilePayload(att)) report(`Attached ${att.filename}.`);
    }, 'btn-soft', 12),
    btnWithIcon('globe', '+ Insert Verified Links', () => {
      const { chosenLinks, links } = getSelectedEvidenceForLead(lead);
      const list = (chosenLinks.length ? chosenLinks : links).slice(0, 6);
      if (!list.length) {
        report('No verified links recorded for this lead yet.', true);
        return;
      }
      const block = `\n\nVERIFIED PAGES & LINKS REVIEWED:\n` + list.map(l => `• ${l.category}: ${l.url}${l.note ? ` (${l.note})` : ''}`).join('\n');
      body.lastChild.value = body.lastChild.value.trimEnd() + block;
      richCb.checked = true;
      report('Inserted verified links into email message.');
    }, 'btn-soft', 12)
  );
  proofBar.append(proofHead, proofBtns);

  tplSelect.onchange = () => {
    const chosen = settings.templates.find(t => t.id === tplSelect.value);
    if (!chosen) return;
    if (!parent) subject.lastChild.value = interpolateTemplate(chosen.subject, lead);
    body.lastChild.value = interpolateTemplate(chosen.body, lead);
  };
  const feedback = create('div', '', 'small');
  const submit = create('button', 'Send via Gmail');
  submit.disabled = !account.mailbox;
  const requestId = crypto.randomUUID();
  if (!account.mailbox) feedback.textContent = 'Connect Gmail in Settings before sending.';
  form.append(tplWrapper, to, subject, body, proofBar, picker.el, feedback, submit);
  form.onsubmit = async event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    if (!values.body.trim() || !values.subject.trim() || /\[(?:your |specific )|\{\{[^}]+\}\}/.test(values.body)) {
      feedback.textContent = 'Complete the subject and replace any template placeholders.'; return;
    }
    if (blocked(values.to)) { feedback.textContent = 'Address is unsubscribed or bounced.'; return; }
    submit.disabled = true; feedback.textContent = 'Sending…';
    try {
      const htmlBody = richCb.checked ? buildRichHtmlEmailWithEvidence(values.body, lead, true) : '';
      if (customPitch?.researchFingerprint) await workspaceWrite;
      const sent = await api('/api/send', {
        ...values,
        ...(htmlBody ? { htmlBody } : {}),
        leadId: lead.id,
        researchFingerprint: customPitch?.researchFingerprint,
        attachments: picker.getAttachments(),
        requestId,
        threadId: conversation?.id,
        parentId: parent?.id
      });
      if (!conversation && !lead.threads.some(i => i.id === sent.threadId)) {
        lead.threads.push({ id: sent.threadId, mailbox: account.mailbox, subject: values.subject, time: Date.now(), to: values.to });
      }
      if (!lead.email) lead.email = values.to;
      if (!lead.due && settings.defaultFollowUpDays > 0) lead.due = futureDateString(settings.defaultFollowUpDays);
      customPitch?.onSent?.(sent);
      if (currentUser?.usage) currentUser.usage.emailsToday = (currentUser.usage.emailsToday || 0) + 1;
      pushNotification({
        icon: 'send',
        tone: '',
        title: `Email sent to ${lead.name}`,
        sub: `${values.subject} (${values.to})`,
        targetHash: '#inbox',
        inboxKey: norm(values.to)
      });
      persist(); dialog.close();
      report(sent.trackingError ? 'Email sent, but Inbox tracking could not be saved.' : 'Email sent to ' + values.to + '.', sent.trackingError);
    } catch (e) { feedback.textContent = e.message; submit.disabled = false; }
  };
  show('Email ' + lead.name, form);
}

function renderAccount() {
  updateHeaderBadges();
  renderDashboard();
  renderInbox();
  renderSettings();
}

const dismissedNotifs = new Set();
let notificationEvents = [];
const userNotifsKey = userId => `jobhunta.notifs.v1.${userId}`;

function loadUserNotifications(userId) {
  if (!userId) return [];
  try {
    const raw = JSON.parse(localStorage.getItem(userNotifsKey(userId)) || '[]');
    return Array.isArray(raw) ? raw.slice(0, 30) : [];
  } catch {
    return [];
  }
}

function saveUserNotifications() {
  if (!currentUser?.id) return;
  try {
    localStorage.setItem(userNotifsKey(currentUser.id), JSON.stringify(notificationEvents.slice(0, 30)));
  } catch {}
}

function formatRelativeTime(ts) {
  if (!ts) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - Number(ts)) / 1000));
  if (diffSec < 45) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(Number(ts)).toLocaleDateString();
}

function pushNotification({ icon = 'bell', tone = '', title = '', sub = '', targetHash = '', folder = '', inboxKey = '' }) {
  if (!title) return;
  const ev = {
    id: 'ev_' + crypto.randomUUID(),
    icon,
    tone,
    title,
    sub,
    targetHash,
    folder,
    inboxKey,
    time: Date.now(),
    unread: true
  };
  notificationEvents.unshift(ev);
  if (notificationEvents.length > 30) notificationEvents.length = 30;
  saveUserNotifications();
  updateHeaderBadges();
}

function buildNotifications() {
  const items = [];

  // 1. Live Real-Time Events (Inbox messages, Search discovery, Combing, Quota Limit hits)
  for (const ev of notificationEvents) {
    items.push({
      id: ev.id,
      isEvent: true,
      unread: Boolean(ev.unread),
      time: ev.time,
      icon: ev.icon || 'bell',
      tone: ev.tone || '',
      title: ev.title,
      sub: ev.sub || '',
      action: () => {
        ev.unread = false;
        saveUserNotifications();
        if (ev.folder) { selectedLeadFolder = ev.folder; leadsPage = 1; }
        if (ev.inboxKey) { selectedInboxKey = ev.inboxKey; }
        if (ev.targetHash) location.hash = ev.targetHash;
        updateHeaderBadges();
      }
    });
  }

  // 2. Active Workspace Alerts & Quota Monitors
  const dueLeads = leads.filter(l => leadStatus(l) === 'Follow-up due');
  const repliedLeads = leads.filter(l => leadStatus(l) === 'Replied' || leadStatus(l) === 'Interested');
  const missingEmailLeads = leads.filter(l => !l.email && l.website);

  if (dueLeads.length && !dismissedNotifs.has('due')) {
    items.push({
      id: 'due',
      unread: true,
      icon: 'bell',
      tone: 'amber',
      title: `${dueLeads.length} follow-up${dueLeads.length === 1 ? '' : 's'} due`,
      sub: dueLeads.slice(0, 2).map(l => l.name).join(', ') + (dueLeads.length > 2 ? ` +${dueLeads.length - 2} more` : ''),
      action: () => jumpToLeadsFilter('Follow-up due')
    });
  }
  if (repliedLeads.length && !dismissedNotifs.has('replied') && !notificationEvents.some(e => e.icon === 'mail' && e.unread)) {
    items.push({
      id: 'replied',
      unread: true,
      icon: 'mail',
      tone: '',
      title: `${repliedLeads.length} warm repl${repliedLeads.length === 1 ? 'y' : 'ies'} in Inbox`,
      sub: 'Open Outreach Inbox to respond while interest is fresh.',
      action: () => { location.hash = '#inbox'; }
    });
  }
  const usage = currentUser?.usage;
  if (usage?.dailySearchLimit && (usage.searchesToday || 0) >= Math.ceil(usage.dailySearchLimit * 0.8) && !dismissedNotifs.has('quota_search')) {
    const reached = (usage.searchesToday || 0) >= usage.dailySearchLimit;
    items.push({
      id: 'quota_search',
      unread: reached,
      icon: 'barChart',
      tone: reached ? 'warn' : 'amber',
      title: reached ? 'Daily search limit reached!' : `Search quota at ${Math.min(100, Math.round(((usage.searchesToday || 0) / usage.dailySearchLimit) * 100))}%`,
      sub: `${usage.searchesToday || 0} of ${usage.dailySearchLimit} searches used today.`,
      action: () => { location.hash = '#profile'; }
    });
  }
  if (usage?.dailyEmailLimit && (usage.emailsToday || 0) >= Math.ceil(usage.dailyEmailLimit * 0.8) && !dismissedNotifs.has('quota_email')) {
    const reached = (usage.emailsToday || 0) >= usage.dailyEmailLimit;
    items.push({
      id: 'quota_email',
      unread: reached,
      icon: 'mail',
      tone: reached ? 'warn' : 'amber',
      title: reached ? 'Daily email limit reached!' : `Email quota at ${Math.min(100, Math.round(((usage.emailsToday || 0) / usage.dailyEmailLimit) * 100))}%`,
      sub: `${usage.emailsToday || 0} of ${usage.dailyEmailLimit} emails sent today.`,
      action: () => { location.hash = '#profile'; }
    });
  }
  if (!account.mailbox && !dismissedNotifs.has('gmail')) {
    items.push({
      id: 'gmail',
      icon: 'mail',
      tone: 'amber',
      title: 'Connect Gmail to send outreach',
      sub: 'Link your Google account in Settings to unlock Broadcast & Inbox.',
      action: () => { settingsTab = 'integrations'; location.hash = '#settings'; }
    });
  }
  if (missingEmailLeads.length && !dismissedNotifs.has('missing')) {
    items.push({
      id: 'missing',
      icon: 'sparkles',
      tone: 'blue',
      title: `${missingEmailLeads.length} lead${missingEmailLeads.length === 1 ? '' : 's'} ready for email combing`,
      sub: 'Click to scan their websites for public email addresses.',
      action: () => { location.hash = '#leads'; enrichMissingEmails(); }
    });
  }
  return items;
}

function setNotificationsOpen(open) {
  const pop = $('#notif-popover');
  const btn = $('#header-bell-btn');
  if (!pop || !btn) return;
  pop.hidden = !open;
  btn.setAttribute('aria-expanded', String(open));
  if (open) {
    renderNotificationsPopover();
    // Mark live events as read once viewed
    let changed = false;
    for (const ev of notificationEvents) {
      if (ev.unread) { ev.unread = false; changed = true; }
    }
    if (changed) {
      saveUserNotifications();
      updateHeaderBadges();
    }
  }
}

function renderNotificationsPopover() {
  const pop = $('#notif-popover');
  if (!pop) return;
  const items = buildNotifications();
  const head = create('div', '', 'notif-head');
  const h3 = create('h3');
  h3.append(document.createTextNode('Notifications'));
  if (items.length) h3.append(create('span', String(items.length), 'pill'));
  const headActs = create('div', '', 'notif-head-actions');
  if (items.length) {
    headActs.append(button('Clear all', () => {
      items.forEach(i => dismissedNotifs.add(i.id));
      notificationEvents = [];
      saveUserNotifications();
      updateHeaderBadges();
      renderNotificationsPopover();
    }, 'link-btn'));
  }
  const closeNotifBtn = create('button', '', 'notif-close-btn');
  closeNotifBtn.type = 'button';
  closeNotifBtn.setAttribute('aria-label', 'Close notifications');
  closeNotifBtn.append(iconEl('x', 14));
  closeNotifBtn.onclick = () => setNotificationsOpen(false);
  headActs.append(closeNotifBtn);
  head.append(h3, headActs);

  const body = create('div', '', 'notif-list');
  if (items.length) {
    for (const item of items) {
      const row = create('button', '', 'notif-item' + (item.unread ? ' unread' : ''));
      row.type = 'button';
      const ico = create('div', '', `notif-ico ${item.tone}`);
      ico.append(iconEl(item.icon, 16));
      const txt = create('div', '', 'notif-body');
      const topLine = create('div', '', 'notif-top-line');
      topLine.append(create('strong', item.title));
      if (item.time) topLine.append(create('span', formatRelativeTime(item.time), 'notif-time'));
      txt.append(topLine, create('small', item.sub));
      row.append(ico, txt, iconEl('chevronRight', 15));
      row.onclick = () => {
        setNotificationsOpen(false);
        item.action();
      };
      body.append(row);
    }
  } else {
    const emptyEl = create('div', '', 'notif-empty');
    const ic = create('div', '', 'empty-ico');
    ic.style.margin = '0 auto 10px';
    ic.append(iconEl('checkCircle', 22));
    emptyEl.append(ic, create('strong', 'All caught up!'), create('p', 'Live inbox replies, search discoveries, and quota alerts will appear here.', 'small'));
    body.append(emptyEl);
  }
  pop.replaceChildren(head, body);
}

/* ---------------- EVENT WIRING & NAVIGATION ---------------- */
if ($('#header-persona-select')) {
  $('#header-persona-select').onchange = e => {
    switchActivePersona(e.target.value, { keepAddedTools: false });
  };
}
$('#header-settings-btn').onclick = () => { setNotificationsOpen(false); location.hash = '#settings'; };
$('#header-avatar-btn').onclick = () => { setNotificationsOpen(false); location.hash = '#profile'; };
$('#header-bell-btn').onclick = e => {
  e.stopPropagation();
  const pop = $('#notif-popover');
  setNotificationsOpen(pop ? pop.hidden : false);
};
document.addEventListener('click', e => {
  const wrap = document.querySelector('.notif-wrap');
  const pop = $('#notif-popover');
  if (pop && !pop.hidden && wrap && !wrap.contains(e.target)) setNotificationsOpen(false);
});
window.addEventListener('keydown', e => {
  if (e.key === 'Escape') setNotificationsOpen(false);
});
$('#global-search').oninput = e => {
  const q = e.target.value.trim();
  if ($('#filter-query')) $('#filter-query').value = q;
  if (q && location.hash !== '#leads') location.hash = '#leads';
  renderLeads();
};

for (const chip of document.querySelectorAll('.chip-pill')) {
  chip.onclick = () => {
    $('#industry-input').value = chip.dataset.industry || '';
    $('#city-input').focus();
  };
}

function stopActiveSearch() {
  if (activeBackgroundRunId && activeBackgroundOwner===currentUser?.id) {
    api('/api/search/run',{id:activeBackgroundRunId,action:'cancel'}).then(()=>pollBackgroundSearch()).catch(error=>report(error.message||'Could not stop your search.',true));
    return;
  }
  searchGeneration++;
  if (searchController) { searchController.abort(); searchController = null; }
  streamActive = false;
  activeWorkers = 0;
  for (const item of results) { item.scanning = false; item.scanned = true; }
  const submitBtn = $('#search-submit-btn');
  if (submitBtn) submitBtn.disabled = false;
  if (results.length) {
    scheduleAutoPersist(true);
    scheduleDiscoveryPersist(true);
    report('Search stopped. Kept ' + results.length + ' businesses in Saved Leads.');
  }
  renderResults();
  if (!results.length) $('#results').replaceChildren(empty('search', 'Search stopped', 'Start a new search when you are ready.'));
  updateScrapeBanner();
}

$('#stop-search').onclick = stopActiveSearch;
if ($('#banner-stop-search')) {
  $('#banner-stop-search').onclick = stopActiveSearch;
}
if ($('#autocomb-toggle')) {
  $('#autocomb-toggle').onchange = e => {
    settings.autoEnrichDiscovery = Boolean(e.target.checked);
    scheduleAutoPersist(false);
    if (e.target.checked && results.length) triggerEnrichmentWorkers(searchGeneration);
  };
}

if ($('#clear-results')) {
  $('#clear-results').onclick = clearSearchResults;
}
if ($('#export-results-csv')) {
  $('#export-results-csv').onclick = openBatchDiscoveryCsvExport;
}

window.addEventListener('beforeunload', () => {
  if (currentUser?.id && results.length) {
    saveDiscoverySession();
  }
});

function syncDiscoverModeUi() {
  discoverMode = 'live';
  if ($('#discover-live-wrap')) $('#discover-live-wrap').hidden = false;
  if ($('#inspect-url')) $('#inspect-url').hidden = false;
  const resultsPanel = document.querySelector('#discover .results-panel');
  if (resultsPanel) resultsPanel.hidden = false;
}

async function runB2bDatabaseSearch(filters = {}) {
  if (b2bLoading) return;
  b2bLoading = true;
  renderB2bBuilderPanel();
  try {
    const res = await api('/api/b2b/search', filters);
    b2bResults = Array.isArray(res.items) ? res.items : [];
    b2bTotalIndexed = Number(res.totalIndexed) || 0;
    b2bSelectedIds.clear();
  } catch (err) {
    report(err.message, true);
  } finally {
    b2bLoading = false;
    renderB2bBuilderPanel();
  }
}

function renderB2bBuilderPanel() {
  const panel = $('#b2b-builder-panel');
  if (!panel) return;

  const head = create('div', '', 'heading');
  head.style.margin = '0';
  head.append(
    create('h2', `List Builder — B2B Contact & Tech Index (${b2bTotalIndexed || 'Auto-Indexed'} Companies)`),
    create('span', `Plan Cap: ${getActiveTier().level >= 5 ? 'Unlimited' : ({ 1: 15, 2: 100, 3: 500, 4: 2500 }[getActiveTier().level] || 15)} records / query`, 'pill')
  );

  const form = create('form', '', 'stack');
  const fGrid = create('div', '', 'b2b-filter-grid');
  const fQuery = field('Company, Domain or Role', 'q', panel.dataset.q || '', { placeholder: 'e.g. dental, glow, founder' });
  const fInd = field('Industry', 'ind', panel.dataset.ind || '', { placeholder: 'e.g. Skincare, Dentists' });
  const fCity = field('City or Country', 'city', panel.dataset.city || '', { placeholder: 'e.g. New York, Lagos, London' });
  const fTech = field('Installed Tech Stack', 'tech', panel.dataset.tech || '', { placeholder: 'e.g. Shopify, Klaviyo, WordPress' });
  fGrid.append(fQuery, fInd, fCity, fTech);

  const checksRow = create('div', '', 'b2b-checks-row');
  const leftChecks = create('div', '', 'actions');
  const mkCheck = (lbl, key) => {
    const l = create('label', '', 'b2b-check');
    const c = create('input');
    c.type = 'checkbox';
    c.checked = panel.dataset[key] === '1';
    l.append(c, document.createTextNode(lbl));
    return { wrap: l, input: c };
  };
  const chkVer = mkCheck('Verified / Active Email Only', 'ver');
  const chkPhone = mkCheck('Has Direct Phone', 'ph');
  const chkIntent = mkCheck('Buyer-Intent Surge (40+)', 'int');
  const minScoreSel = create('select', '', 'inline-select');
  minScoreSel.append(new Option('Min AI Score: Any', '0'), new Option('AI Score 50+ (Qualified)', '50'), new Option('AI Score 68+ (Warm)', '68'), new Option('AI Score 82+ (Hot A+)', '82'));
  minScoreSel.value = panel.dataset.minScore || '0';
  leftChecks.append(chkVer.wrap, chkPhone.wrap, chkIntent.wrap, minScoreSel);

  const searchDbBtn = btnWithIcon('search', b2bLoading ? 'Searching B2B Index…' : 'Search B2B Database', null);
  searchDbBtn.type = 'submit';
  searchDbBtn.disabled = b2bLoading;
  checksRow.append(leftChecks, searchDbBtn);

  form.append(fGrid, checksRow);
  form.onsubmit = e => {
    e.preventDefault();
    panel.dataset.q = fQuery.lastChild.value.trim();
    panel.dataset.ind = fInd.lastChild.value.trim();
    panel.dataset.city = fCity.lastChild.value.trim();
    panel.dataset.tech = fTech.lastChild.value.trim();
    panel.dataset.ver = chkVer.input.checked ? '1' : '';
    panel.dataset.ph = chkPhone.input.checked ? '1' : '';
    panel.dataset.int = chkIntent.input.checked ? '1' : '';
    panel.dataset.minScore = minScoreSel.value;
    runB2bDatabaseSearch({
      query: panel.dataset.q,
      industry: panel.dataset.ind,
      city: panel.dataset.city,
      tech: panel.dataset.tech,
      verifiedOnly: chkVer.input.checked,
      hasPhone: chkPhone.input.checked,
      intentOnly: chkIntent.input.checked,
      minScore: Number(minScoreSel.value) || 0
    });
  };

  const resultsBox = create('div', '', 'stack');
  if (b2bResults.length) {
    const bulkBar = create('div', '', 'promo-redeem-bar');
    const folderIn = create('input');
    folderIn.placeholder = 'Target List / Folder name…';
    folderIn.value = panel.dataset.ind ? `B2B List · ${panel.dataset.ind}` : 'B2B Targeted List';
    folderIn.style.maxWidth = '240px';
    const saveListBtn = btnWithIcon('plus', `Add ${b2bSelectedIds.size || b2bResults.length} to List & Open Sequences`, () => {
      const chosen = b2bSelectedIds.size ? b2bResults.filter(r => b2bSelectedIds.has(r.id)) : b2bResults;
      const folder = folderIn.value.trim() || 'B2B Targeted List';
      let added = 0;
      for (const item of chosen) {
        if (upsertLeadIntoFolder({ ...item, savedAt: Date.now(), threads: [] }, folder)) added++;
      }
      persist();
      selectedLeadFolder = folder;
      report(`Saved ${chosen.length} B2B contacts into folder "${folder}"!`);
      location.hash = '#leads';
    });
    bulkBar.append(create('strong', `${b2bResults.length} matching B2B companies ready for list building`), folderIn, saveListBtn);
    resultsBox.append(bulkBar);

    const tWrap = create('div', '', 'data-table-wrap');
    const tbl = create('table', '', 'data-table');
    tbl.innerHTML = '<thead><tr><th>Select</th><th>Company &amp; Role</th><th>AI Score &amp; Intent</th><th>Tech Stack</th><th>Verified Contact</th><th>Action</th></tr></thead>';
    const tb = create('tbody');
    for (const item of b2bResults.slice(0, 60)) {
      const tr = create('tr');
      const tdChk = create('td');
      const cb = create('input');
      cb.type = 'checkbox';
      cb.checked = b2bSelectedIds.has(item.id);
      cb.onchange = () => {
        if (cb.checked) b2bSelectedIds.add(item.id);
        else b2bSelectedIds.delete(item.id);
      };
      tdChk.append(cb);

      const tdCo = create('td');
      tdCo.append(
        create('strong', item.name),
        create('div', [item.industry, item.city, item.roleTitle].filter(Boolean).join(' · ') || 'Indexed Business', 'small')
      );

      const tdSc = create('td');
      const { pill } = makeLeadScorePill(item);
      const scGroup = create('div', '', 'actions');
      scGroup.append(pill);
      if (item.aiScore?.intent?.surgeLevel !== 'Baseline') {
        scGroup.append(create('span', item.aiScore.intent.surgeLevel, 'intent-pill'));
      }
      tdSc.append(scGroup);

      const tdTech = create('td', [item.platform !== 'Custom / Website' ? item.platform : '', ...(item.techStack || []).slice(0, 3)].filter(Boolean).join(', ') || '—');

      const tdCon = create('td');
      tdCon.append(
        create('div', item.email || 'No email'),
        create('small', [item.emailStatus === 'verified_active' ? 'Reply-Verified' : item.mxValid ? 'MX Valid' : '', item.phone].filter(Boolean).join(' · '))
      );

      const tdAct = create('td');
      tdAct.append(button('Save & Open', () => openBusinessPage(item), 'btn-soft'));
      tr.append(tdChk, tdCo, tdSc, tdTech, tdCon, tdAct);
      tb.append(tr);
    }
    tbl.append(tb);
    tWrap.append(tbl);
    resultsBox.append(tWrap);
  } else if (!panel.dataset.autoLoaded && currentUser) {
    panel.dataset.autoLoaded = '1';
    runB2bDatabaseSearch({});
  } else if (!b2bLoading) {
    resultsBox.append(empty('database', 'No matching B2B companies', 'Broaden your filters or run a Live Web Omnichannel search to index new businesses automatically.'));
  }

  panel.replaceChildren(head, form, resultsBox);
}

function initDiscoverControls() {
  const advToggle = $('#discover-advanced-toggle');
  const advPanel = $('#discover-advanced-panel');
  if (advToggle && advPanel && !advToggle.dataset.wired) {
    advToggle.dataset.wired = '1';
    advToggle.onclick = () => {
      const willOpen = advPanel.hidden;
      advPanel.hidden = !willOpen;
      advToggle.setAttribute('aria-expanded', String(willOpen));
    };
  }
  syncDiscoverTierControls();
  syncDiscoverModeUi();
  loadPopularSearches();
  setTimeout(resumeBackgroundSearch, 0);
}

function syncDiscoverTierControls() {
  const tier = getActiveTier();
  const level = getUserTierLevel();
  const coverage = level >= 4 ? 'Comprehensive' : level >= 2 ? 'Expanded' : 'Essential';
  for (const card of document.querySelectorAll('[data-coverage]')) {
    const current = card.dataset.coverage === coverage;
    card.classList.toggle('active', current);
    const state = card.querySelector('.coverage-state');
    if (state) state.textContent = current ? 'Your coverage' : '';
  }
  const note = $('#search-coverage-note');
  if (note) note.textContent = tier.displayLabel + ' · ' + coverage + ' coverage. Search runs automatically within your daily allowance.';
}

function normalizeClientDomainKey(urlStr = '') {
  if (!urlStr) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(urlStr) ? urlStr : 'https://' + urlStr);
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

let activeBackgroundRunId = '';
let activeBackgroundOwner = '';
let backgroundSearchTimer = null;
let backgroundSearchPolling = false;
let activeRunPhase = '';
let popularSearchOwner = '';
let popularSearchLoadedAt = 0;
function backgroundRunStorageKey(owner) { return 'jobhunta.background-search.' + owner; }
function setActiveBackgroundRun(id, owner = currentUser?.id) {
  clearTimeout(backgroundSearchTimer);
  activeBackgroundRunId = id || ''; activeBackgroundOwner = owner || '';
  if (owner) try {
    if (id) localStorage.setItem(backgroundRunStorageKey(owner), id);
    else localStorage.removeItem(backgroundRunStorageKey(owner));
  } catch {}
}
async function loadPopularSearches() {
  const owner = currentUser?.id, row = $('#popular-chips-row');
  if (!row || !owner || (popularSearchOwner === owner && Date.now() - popularSearchLoadedAt < 300000)) return;
  popularSearchOwner = owner; popularSearchLoadedAt = Date.now();
  try {
    const data = await api('/api/search/popular');
    if (currentUser?.id !== owner) return;
    const categories = Array.isArray(data?.industries) ? data.industries : [];
    row.replaceChildren(); row.hidden = !categories.length;
    if (categories.length) {
      row.append(create('span','Popular searches:'));
      for (const category of categories) {
        const chip = create('button', category, 'chip-pill'); chip.type='button';
        chip.onclick = () => { $('#industry-input').value=category; $('#city-input').focus(); };
        row.append(chip);
      }
    }
  } catch { row.hidden = true; }
}
function resumeBackgroundSearch() {
  const owner=currentUser?.id;
  if (!owner || activeBackgroundRunId) return;
  let id; try { id=localStorage.getItem(backgroundRunStorageKey(owner)); } catch {}
  if (id) { setActiveBackgroundRun(id,owner); pollBackgroundSearch(); }
}
function mergeBackgroundSearchLeads(items) {
  let changed=false;
  for (const item of items) {
    if (!item?.id) continue;
    const existing=leads.find(lead=>String(lead.id)===String(item.id));
    if (!existing) { leads.unshift(item); markLeadSynced(item); changed=true; }
    else if (workspaceSyncBaseline.leads.get(String(existing.id))===snapshotLead(existing) && snapshotLead(existing)!==snapshotLead(item)) {
      Object.assign(existing,item); markLeadSynced(existing); changed=true;
    }
  }
  if (changed) {
    writeLocalLeadCache(currentUser.id,leads); updateHeaderBadges(); renderLeads();
    if (location.hash==='#dashboard') renderDashboard();
    if (activeBusinessId && location.hash==='#business') renderBusinessPage();
  }
}
async function pollBackgroundSearch() {
  const owner=activeBackgroundOwner, id=activeBackgroundRunId;
  if (!owner || !id || currentUser?.id!==owner || backgroundSearchPolling) return;
  backgroundSearchPolling=true;
  let continuePolling=false;
  try {
    let offset=0, state=null, items=[];
    do {
      const page=await api('/api/search/run?id='+encodeURIComponent(id)+'&offset='+offset);
      if (currentUser?.id!==owner || activeBackgroundRunId!==id) return;
      state=page; items.push(...(Array.isArray(page.leads)?page.leads:[])); offset=page.nextOffset;
    } while (offset!=null);
    await workspaceWrite.catch(()=>{});
    if (currentUser?.id!==owner || activeBackgroundRunId!==id) return;
    mergeBackgroundSearchLeads(items); results=items;
    activeSearchFolder=state.folder||''; activeRunPhase=state.phase||'discover';
    streamActive=['queued','running','continuing'].includes(state.status);
    if (state.usage && currentUser.usage) currentUser.usage={...currentUser.usage,...state.usage};
    syncDiscoverTierControls(); renderResults();
    if (!items.length) {
      const title=streamActive?'Finding businesses…':state.status==='cancelled'?'Search stopped':state.status==='failed'?'Search could not finish':state.status==='limited'?'Daily result limit reached':'No matching businesses';
      const detail=streamActive?'Results appear here as they are found. You can leave this page.':state.status==='failed'?'Try again when you are ready.':'Try another niche or location.';
      $('#results').replaceChildren(empty('search',title,detail));
    }
    updateScrapeBanner(); saveDiscoverySession();
    const submit=$('#search-submit-btn'); if(submit)submit.disabled=streamActive;
    continuePolling=streamActive;
    if (!streamActive) {
      setActiveBackgroundRun('',owner);
      if (location.hash==='#discover' && items.length) report(state.status==='failed'?'Search ended early. The results found so far are saved.':state.status==='cancelled'?'Search stopped. Results found so far are saved.':items.length+' businesses saved to your leads.');
    }
  } catch(error) {
    if (currentUser?.id===owner && activeBackgroundRunId===id) {
      continuePolling=error?.status!==404 && error?.status!==401;
      if (!continuePolling) { setActiveBackgroundRun('',owner); streamActive=false; updateScrapeBanner(); $('#search-submit-btn').disabled=false; }
      if (location.hash==='#discover') report('Could not refresh search results. '+(continuePolling?'Your search may still be running; retrying shortly.':'Open Search history to check its status.'),true);
    }
  } finally {
    backgroundSearchPolling=false;
    if (continuePolling && activeBackgroundRunId===id && currentUser?.id===owner) backgroundSearchTimer=setTimeout(pollBackgroundSearch,7000);
  }
}
$('#search').onsubmit = async event => {
  event.preventDefault();
  const owner=currentUser?.id, form=event.currentTarget, submit=$('#search-submit-btn');
  if (!owner || activeBackgroundRunId || submit.disabled) return;
  const data=new FormData(form),industry=String(data.get('industry')||'').trim(),country=String(data.get('country')||'').trim(),state=String(data.get('city')||'').trim();
  if (!industry || !country || !state) return report('Enter an industry, country and region or city.',true);
  const city=state.toLowerCase().includes(country.toLowerCase())?state:state+', '+country;
  submit.disabled=true; report();
  try {
    const run=await api('/api/search/background',{industry,country,state,city});
    if (currentUser?.id!==owner) return;
    results=[];resultsPage=1;activeSearchFolder='';activeRunPhase='discover';
    setActiveBackgroundRun(run.id,owner);streamActive=true;
    renderResults();
    $('#results').replaceChildren(empty('search','Finding businesses…','Results appear here as they are found. Your search continues if you leave this page.'));
    updateScrapeBanner(); await pollBackgroundSearch();
  } catch (error) {
    if(currentUser?.id===owner) report(error.message||'Could not start the search.',true);
  } finally {
    if(currentUser?.id===owner) submit.disabled=Boolean(activeBackgroundRunId);
  }
};

if ($('#inspect-url')) $('#inspect-url').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('button');
  const formData = new FormData(form);
  let rawUrl = (formData.get('website') || '').trim();
  const cityVal = (formData.get('city') || '').trim();
  if (!rawUrl) return;
  if (!/^https?:\/\//i.test(rawUrl)) rawUrl = 'https://' + rawUrl;
  submit.disabled = true; submit.textContent = 'Combing URL…'; report();
  try {
    const enriched = await api('/api/enrich', {
      website: rawUrl,
      business: { name: '', website: rawUrl, city: cityVal, industry: '' }
    });
    const parsedHost = new URL(enriched.website || rawUrl).hostname.replace(/^www\./, '');
    const newItem = {
      id: crypto.randomUUID(), savedAt: Date.now(),
      folder: 'Direct URL · ' + (cityVal || 'Online'),
      name: enriched.brandName || parsedHost,
      industry: enriched.platform === 'Shopify' ? 'Shopify Store' : (enriched.platform || 'Online Business'),
      city: cityVal || 'Online', address: '', website: enriched.website || rawUrl,
      phone: '', email: enriched.email || '', source: enriched.website || rawUrl,
      about: [enriched.platform, enriched.shopifyMeta?.themeName && `Theme: ${enriched.shopifyMeta.themeName}`].filter(Boolean).join(' · '),
      scanned: true, threads: []
    };
    applyEnrichmentToItem(newItem, enriched);
    form.reset();
    openBusinessPage(newItem);
    pushNotification({
      icon: 'sparkles',
      tone: 'blue',
      title: `Combed ${newItem.name}`,
      sub: `${newItem.platform || 'Website'}${newItem.email ? ` · Found ${newItem.email}` : ' · Dossier ready'}`,
      targetHash: '#business'
    });
    report(`Combed ${newItem.name} (${newItem.platform || 'Website'}) and opened its dossier.`);
  } catch (error) { report(error.message, true); }
  finally {
    submit.disabled = false;
    submit.replaceChildren(iconEl('sparkles', 15), document.createTextNode('Comb URL & Open Dossier'));
  }
};

$('#save-all').onclick = () => {
  let added = 0;
  for (const item of getVisibleSearchResults()) {
    if (!duplicate(item)) {
      const copy = { ...item, savedAt: Date.now(), threads: [] };
      delete copy.scanning; delete copy.scanned;
      leads.unshift(copy); added++;
    }
  }
  if (added) { persist(); renderResults(); report(`Saved ${added} business(es) to your leads.`); }
};

$('#results-filter').onchange = () => {
  resultsPage = 1;
  renderResults();
  scheduleDiscoveryPersist(true);
};
$('#discovery-history')?.addEventListener('click', async event => {
  const historyButton = event.currentTarget;
  const owner = currentUser?.id;
  if (!owner) return;
  historyButton.disabled = true;
  try {
    const { history = [] } = await api('/api/search/history');
    if (currentUser?.id !== owner) return;
    const list = create('ul');
    const states = {
      running: 'In progress', continuing: 'Waiting to continue', completed: 'Completed',
      limited: 'Result limit reached', interrupted: 'Interrupted', failed: 'Failed', queued: 'Queued', cancelled: 'Stopped'
    };
    for (const run of history) {
      const place = run.city || [run.state, run.country].filter(Boolean).join(', ');
      const item = create('li');
      item.append(create('strong', [run.industry, place].filter(Boolean).join(' · ')),
        create('p', `${new Date(run.created_at).toLocaleString()} · ${states[run.status] || run.status}`, 'small'));
      if (Number.isInteger(run.savedCount)) {
        item.append(create('p', String(run.savedCount)+' saved', 'small'));
        item.append(button('View results',()=>{
          dialog.close();
          if (activeBackgroundRunId && activeBackgroundRunId!==run.id) return report('Wait for your current search to finish or stop it before viewing another run.',true);
          setActiveBackgroundRun(run.id,owner);pollBackgroundSearch();
        },'btn-soft'));
      }
      list.append(item);
    }
    show('Search history', history.length ? list : create('p', 'Search for businesses to start your history.'));
  } catch (error) {
    if (currentUser?.id === owner) report(error.message, true);
  } finally {
    historyButton.disabled = false;
  }
});
for (const sel of ['#results-platform-filter', '#results-confidence-filter', '#results-contact-filter']) {
  const el = $(sel);
  if (el) el.onchange = () => {
    resultsPage = 1;
    renderResults();
  };
}
for (const id of ['#results-industry-filter', '#results-location-filter']) {
  $(id)?.addEventListener('input', () => {
    resultsPage = 1;
    renderResults();
    scheduleDiscoveryPersist();
  });
}

function setMobileNav(open) {
  document.body.classList.toggle('nav-open', open);
  const toggleBtn = $('#menu-toggle');
  if (toggleBtn && !window.matchMedia('(min-width: 861px)').matches) {
    toggleBtn.setAttribute('aria-expanded', String(open));
  }
}

function setDesktopSidebarCollapsed(collapsed) {
  document.body.classList.toggle('sidebar-collapsed', collapsed);
  const toggleBtn = $('#menu-toggle');
  if (toggleBtn) {
    toggleBtn.setAttribute('aria-expanded', String(!collapsed));
    toggleBtn.setAttribute('title', collapsed ? 'Open sidebar' : 'Collapse sidebar');
  }
  try {
    localStorage.setItem('jobhunta.sidebarCollapsed', collapsed ? '1' : '0');
  } catch {}
}

function buildAdminTrendChartSvg(series = [], metricKey = 'searches', label = 'Searches') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 680 200');
  svg.setAttribute('class', 'admin-chart-svg');

  const vals = series.map(s => Number(s[metricKey]) || 0);
  const maxVal = Math.max(1, ...vals);
  const padLeft = 40;
  const padRight = 14;
  const padTop = 18;
  const padBot = 30;
  const w = 680 - padLeft - padRight;
  const h = 200 - padTop - padBot;

  for (let i = 0; i <= 3; i++) {
    const y = padTop + (h * i) / 3;
    const line = document.createElementNS(ns, 'line');
    line.setAttribute('x1', String(padLeft));
    line.setAttribute('x2', String(680 - padRight));
    line.setAttribute('y1', String(y));
    line.setAttribute('y2', String(y));
    line.setAttribute('stroke', '#e8f0ed');
    line.setAttribute('stroke-dasharray', '3,3');
    svg.append(line);

    const tickVal = Math.round(maxVal * (1 - i / 3));
    const txt = document.createElementNS(ns, 'text');
    txt.setAttribute('x', String(padLeft - 6));
    txt.setAttribute('y', String(y + 4));
    txt.setAttribute('text-anchor', 'end');
    txt.setAttribute('fill', '#6b7280');
    txt.setAttribute('font-size', '10.5');
    txt.textContent = metricKey === 'revenueUsd' ? `$${tickVal}` : String(tickVal);
    svg.append(txt);
  }

  const count = Math.max(1, series.length);
  const slotW = w / count;
  const barW = Math.min(28, Math.max(10, slotW * 0.58));

  series.forEach((pt, idx) => {
    const val = Number(pt[metricKey]) || 0;
    const barH = Math.max(val > 0 ? 4 : 1.5, (val / maxVal) * h);
    const x = padLeft + idx * slotW + (slotW - barW) / 2;
    const y = padTop + h - barH;

    const rect = document.createElementNS(ns, 'rect');
    rect.setAttribute('x', String(x));
    rect.setAttribute('y', String(y));
    rect.setAttribute('width', String(barW));
    rect.setAttribute('height', String(barH));
    rect.setAttribute('rx', '5');
    rect.setAttribute('fill', idx === series.length - 1 ? '#059669' : '#34d399');
    const titleEl = document.createElementNS(ns, 'title');
    titleEl.textContent = `${pt.date}: ${metricKey === 'revenueUsd' ? '$' + val : val} ${label}`;
    rect.append(titleEl);
    svg.append(rect);

    if (idx % 2 === 0 || idx === series.length - 1) {
      const lbl = document.createElementNS(ns, 'text');
      lbl.setAttribute('x', String(x + barW / 2));
      lbl.setAttribute('y', String(200 - 10));
      lbl.setAttribute('text-anchor', 'middle');
      lbl.setAttribute('fill', '#6b7280');
      lbl.setAttribute('font-size', '10');
      lbl.textContent = String(pt.date || '').slice(5);
      svg.append(lbl);
    }
  });
  return svg;
}

function exportAdminUsersCsv(users = []) {
  const headers = ['ID', 'Name', 'Email', 'Tier', 'BillingType', 'MonthlyUSD', 'Status', 'SearchesToday', 'LeadsToday', 'EmailsToday', 'SavedLeads', 'OutreachSent', 'GmailConnected', 'Persona', 'CreatedAt'];
  const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    headers.join(','),
    ...users.map(u => [
      u.id, u.name, u.email, u.tier, u.billingType, u.monthlyUsd, u.status,
      u.searchesToday, u.resultsToday, u.emailsToday, u.leadsCount, u.outreachSentCount,
      u.gmailConnected ? u.gmailMailbox : 'No', u.persona, u.createdAt || ''
    ].map(esc).join(','))
  ];
  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `jobhunta-users-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

function openAdminUserInspector(u) {
  const form = create('form', '', 'stack');

  const summary = create('div', '', 'surface card-pad');
  summary.style.background = '#f3faf7';
  summary.append(
    create('strong', `${u.name || 'Unnamed User'} (${u.email})`),
    create('div', `Joined: ${u.createdAt ? new Date(u.createdAt).toLocaleDateString() : '—'} · Saved Leads: ${u.leadsCount} · Outreach Sent: ${u.outreachSentCount} · Gmail: ${u.gmailConnected ? u.gmailMailbox : 'Not connected'}`, 'small')
  );

  const row1 = create('div', '', 'grid-2');
  const tierWrap = create('label', 'Subscription Plan');
  const tierSel = create('select');
  for (const t of getDynamicTierList()) {
    const opt = new Option(`${t.displayLabel} (${t.price})`, t.key);
    if (t.key === u.tier) opt.selected = true;
    tierSel.append(opt);
  }
  tierWrap.append(tierSel);

  const billWrap = create('label', 'Billing Classification');
  const billSel = create('select');
  for (const [val, lbl] of [['paid', 'Paid Subscriber (Counts in MRR)'], ['trial', 'Timed VIP Trial'], ['comped', 'Comped / Partner VIP'], ['free', 'Free Tier']]) {
    const opt = new Option(lbl, val);
    if (val === u.billingType) opt.selected = true;
    billSel.append(opt);
  }
  billWrap.append(billSel);
  row1.append(tierWrap, billWrap);

  const row2 = create('div', '', 'grid-2');
  const trialDaysF = field('Trial Days (if Timed Trial)', 'trialDays', u.trialEndsAt ? Math.max(1, Math.ceil((Date.parse(u.trialEndsAt) - Date.now()) / 86400000)) : 7, { type: 'number', min: 0, max: 365 });
  const pricePaidF = field('Monthly Price Paid USD ($)', 'monthlyPricePaid', u.monthlyUsd ?? '', { type: 'number', min: 0, max: 9999 });
  row2.append(trialDaysF, pricePaidF);

  const row3 = create('div', '', 'grid-3');
  const bSearch = field('Bonus Searches / day', 'bonusSearches', u.bonusSearches || 0, { type: 'number', min: 0, max: 5000 });
  const bLeads = field('Bonus Leads / day', 'bonusResults', u.bonusResults || 0, { type: 'number', min: 0, max: 20000 });
  const bEmails = field('Bonus Emails / day', 'bonusEmails', u.bonusEmails || 0, { type: 'number', min: 0, max: 10000 });
  row3.append(bSearch, bLeads, bEmails);

  const row4 = create('div', '', 'grid-2');
  const statusWrap = create('label', 'Account Status');
  const statusSel = create('select');
  statusSel.append(new Option('Active', 'active'), new Option('Suspended (Blocks Access)', 'suspended'));
  statusSel.value = u.status || 'active';
  statusWrap.append(statusSel);
  const pwdF = field('Set Temporary Password (Optional)', 'newPassword', '', { placeholder: 'Leave blank to keep unchanged' });
  row4.append(statusWrap, pwdF);

  const notesF = field('Admin CRM Notes', 'notes', u.notes || '', { placeholder: 'Internal billing or support notes…' });

  const acts = create('div', '', 'actions');
  const saveBtn = btnWithIcon('check', 'Save User Changes', null);
  saveBtn.type = 'submit';
  const resetQuotaBtn = btnWithIcon('refresh', 'Reset Today Quotas', async () => {
    try {
      await api('/api/admin/reset-quota', { userId: u.id });
      report(`Reset daily quotas for ${u.email}.`);
      dialog.close();
      renderAdminPanel(true);
    } catch (err) { report(err.message, true); }
  }, 'btn-soft');

  const delBtn = button('Delete User', async () => {
    if (!confirm(`Permanently delete ${u.email} and all their saved leads? This cannot be undone.`)) return;
    try {
      await api('/api/admin/delete-user', { userId: u.id });
      report(`Deleted account ${u.email}.`);
      dialog.close();
      renderAdminPanel(true);
    } catch (err) { report(err.message, true); }
  }, 'danger');

  acts.append(saveBtn, resetQuotaBtn, ...(u.email === 'admin@jobhunta.com' ? [] : [delBtn]));
  form.append(summary, row1, row2, row3, row4, notesF, acts);

  form.onsubmit = async e => {
    e.preventDefault();
    saveBtn.disabled = true;
    try {
      await api('/api/admin/user-update', {
        userId: u.id,
        tier: tierSel.value,
        billingType: billSel.value,
        trialDays: Number(trialDaysF.lastChild.value) || 0,
        monthlyPricePaid: pricePaidF.lastChild.value === '' ? '' : Number(pricePaidF.lastChild.value),
        bonusSearches: Number(bSearch.lastChild.value) || 0,
        bonusResults: Number(bLeads.lastChild.value) || 0,
        bonusEmails: Number(bEmails.lastChild.value) || 0,
        status: statusSel.value,
        newPassword: pwdF.lastChild.value.trim(),
        notes: notesF.lastChild.value.trim()
      });
      report(`Updated ${u.email} (${tierSel.value.toUpperCase()} · ${billSel.value}).`);
      dialog.close();
      renderAdminPanel(true);
    } catch (err) {
      report(err.message, true);
    } finally {
      saveBtn.disabled = false;
    }
  };

  show(`Manage User: ${u.name || u.email}`, form);
}

async function renderAdminPanel(forceFetch = false) {
  const container = $('#admin-content');
  if (!container) return;
  if (!currentUser?.isAdmin) {
    container.replaceChildren(empty('lock', 'Admin Access Restricted', 'Sign in with an authorized Super Admin account to access the Job Hunta cPanel.'));
    return;
  }

  if ((forceFetch || !adminOverviewData) && !adminLoading) {
    adminLoading = true;
    if (!adminOverviewData) {
      container.replaceChildren(empty('sparkles', 'Loading Admin cPanel…', 'Aggregating users, workspaces, live usage quotas, discovery channels, and monetization metrics.'));
    }
    try {
      adminOverviewData = await api('/api/admin/overview');
    } catch (err) {
      adminLoading = false;
      container.replaceChildren(empty('alertCircle', 'Could not load Admin cPanel', err.message));
      return;
    }
    adminLoading = false;
  }
  const data = adminOverviewData;
  if (!data) return;
  const k = data.kpis || {};

  // Hero Header
  const hero = create('section', '', 'admin-hero');
  const heroLeft = create('div');
  heroLeft.append(
    create('h1', 'Job Hunta — Admin cPanel'),
    create('p', `Super Admin: ${currentUser.email} · Live Users: ${k.totalUsers || 0} · Net Paid MRR: $${(k.netPaidMrr || 0).toLocaleString()}/mo · Updated ${new Date(data.generatedAt).toLocaleTimeString()}`)
  );
  const heroActs = create('div', '', 'actions');
  heroActs.append(
    btnWithIcon('refresh', 'Refresh Live Data', () => renderAdminPanel(true), 'hero-btn-white', 15),
    btnWithIcon('fileText', 'Export Users CSV', () => exportAdminUsersCsv(data.users || []), 'hero-btn-ghost', 15)
  );
  hero.append(heroLeft, heroActs);

  // 5 Tabs
  const tabsBar = create('div', '', 'admin-tabs');
  const tabDefs = [
    ['overview', 'barChart', 'Executive Overview'],
    ['users', 'users', `Users & Plans (${(data.users || []).length})`],
    ['usage', 'layers', 'Usage & Discovery Telemetry'],
    ['monetization', 'crown', 'Monetization & Billing'],
    ['system', 'shieldCheck', 'System, Broadcasts & Logs']
  ];
  for (const [id, ico, lbl] of tabDefs) {
    const b = create('button', '', 'admin-tab' + (adminTab === id ? ' active' : ''));
    b.type = 'button';
    b.append(iconEl(ico, 16), document.createTextNode(lbl));
    b.onclick = () => { adminTab = id; renderAdminPanel(false); };
    tabsBar.append(b);
  }

  const body = create('div');

  const makeKpi = (ico, val, label, sub, tone = '') => {
    const c = create('article', '', 'surface kpi-card');
    const ic = create('div', '', 'kpi-ico' + (tone ? ' ' + tone : ''));
    ic.append(iconEl(ico, 22));
    const foot = create('div', '', 'kpi-foot-row');
    foot.append(create('small', label), create('span', sub, 'kpi-trend'));
    c.append(ic, create('strong', String(val)), foot);
    return c;
  };

  const makeBarList = (rows = [], color = 'var(--green)') => {
    const wrap = create('div', '', 'admin-bar-list');
    const max = Math.max(1, ...rows.map(r => r.count || 0));
    for (const r of rows) {
      const item = create('div', '', 'admin-bar-row');
      const top = create('div', '', 'admin-bar-top');
      top.append(create('span', r.label), create('strong', `${r.count}${r.suffix || ''}`));
      const track = create('div', '', 'admin-bar-track');
      const fill = create('div', '', 'admin-bar-fill');
      fill.style.width = `${Math.round(((r.count || 0) / max) * 100)}%`;
      fill.style.background = r.color || color;
      track.append(fill);
      item.append(top, track);
      wrap.append(item);
    }
    return wrap;
  };

  if (adminTab === 'overview') {
    const kpiGrid = create('div', '', 'admin-kpi-grid');
    kpiGrid.append(
      makeKpi('users', k.totalUsers || 0, 'Total Users', `+${k.newUsersToday || 0} today · +${k.newUsers7d || 0} 7d`),
      makeKpi('zap', `${k.dau || 0} / ${k.wau || 0} / ${k.mau || 0}`, 'Active (DAU / WAU / MAU)', `${k.gmailConnectedUsers || 0} Gmail linked`),
      makeKpi('crown', `$${(k.netPaidMrr || 0).toLocaleString()}`, 'Net Paid MRR', `ARR: $${(k.projectedArr || 0).toLocaleString()}/yr`, 'amber'),
      makeKpi('trendingUp', `${k.paidSubscribers || 0} Paid`, 'Subscribers & Conversion', `${k.conversionRate || 0}% conv · ${k.compedOrTrialUsers || 0} VIP/Trial`),
      makeKpi('search', k.searchesToday || 0, 'Searches Run Today', `${k.resultsToday || 0} leads scraped today`),
      makeKpi('database', (k.totalLeads || 0).toLocaleString(), 'Total Saved Leads', `${k.leadsWithEmail || 0} with verified email`),
      makeKpi('send', k.emailsToday || 0, 'Emails Sent Today', `${k.totalOutreachThreads || 0} all-time threads`),
      makeKpi('shieldCheck', k.auditedLeads || 0, 'Website Audits Run', `${k.repliedLeads || 0} warm interested leads`)
    );

    const splitTop = create('div', '', 'admin-split-2');

    const chartCard = create('article', '', 'surface card-pad');
    const chartHead = create('div', '', 'heading');
    chartHead.style.margin = '0 0 10px';
    chartHead.append(create('h2', '14-Day Platform Activity & Revenue'));
    const metricPills = create('div', '', 'actions');
    for (const [mKey, mLbl] of [['searches', 'Searches'], ['results', 'Leads'], ['emails', 'Emails'], ['signups', 'Signups'], ['revenueUsd', 'Revenue $']]) {
      const p = button(mLbl, () => { adminChartMetric = mKey; renderAdminPanel(false); }, adminChartMetric === mKey ? '' : 'btn-soft');
      p.style.padding = '5px 10px';
      p.style.fontSize = '12px';
      metricPills.append(p);
    }
    chartHead.append(metricPills);
    chartCard.append(chartHead, buildAdminTrendChartSvg(data.dailySeries || [], adminChartMetric, adminChartMetric));

    const tierCard = create('article', '', 'surface card-pad');
    tierCard.append(create('h2', 'Users by Subscription Plan'));
    const td = data.tierDistribution || {};
    tierCard.append(makeBarList([
      { label: 'Basic (Free)', count: td.basic || 0, color: '#94a3b8' },
      { label: 'Silver ($29/mo)', count: td.silver || 0, color: '#64748b' },
      { label: 'Gold ($79/mo)', count: td.gold || 0, color: '#d97706' },
      { label: 'Premium ($199/mo)', count: td.premium || 0, color: '#7c3aed' },
      { label: 'Diamond ($499/mo)', count: td.diamond || 0, color: '#059669' }
    ]));

    splitTop.append(chartCard, tierCard);

    const eventsCard = create('article', '', 'surface card-pad');
    const evHead = create('div', '', 'heading');
    evHead.style.margin = '0 0 10px';
    evHead.append(create('h2', 'Live Platform Event Stream'), button('Manage Users →', () => { adminTab = 'users'; renderAdminPanel(false); }, 'link-btn'));
    eventsCard.append(evHead);
    const evList = create('div', '', 'admin-event-list');
    if ((data.recentEvents || []).length) {
      for (const ev of data.recentEvents.slice(0, 20)) {
        const row = create('div', '', 'admin-event-item');
        row.append(create('span', ev.summary), create('small', new Date(ev.time).toLocaleString()));
        evList.append(row);
      }
    } else {
      evList.append(create('p', 'Platform events (signups, searches, audits, emails, payments) will stream here in real time.', 'small'));
    }
    eventsCard.append(evList);

    body.append(kpiGrid, splitTop, eventsCard);
  } else if (adminTab === 'users') {
    const filterBar = create('div', '', 'filters-bar');
    const searchIn = create('input');
    searchIn.placeholder = 'Search user by name, email, or ID…';
    searchIn.value = adminUserQuery;
    searchIn.style.maxWidth = '280px';
    searchIn.oninput = e => { adminUserQuery = e.target.value; renderAdminPanel(false); };

    const planSel = create('select', '', 'inline-select');
    planSel.append(new Option('All Plans', ''));
    for (const t of getDynamicTierList()) planSel.append(new Option(t.displayLabel, t.key));
    planSel.value = adminPlanFilter;
    planSel.onchange = e => { adminPlanFilter = e.target.value; renderAdminPanel(false); };

    const billSel = create('select', '', 'inline-select');
    billSel.append(new Option('All Billing', ''), new Option('Paid Subscribers', 'paid'), new Option('Timed Trials', 'trial'), new Option('Comped / VIP', 'comped'), new Option('Free Tier', 'free'));
    billSel.value = adminBillingFilter;
    billSel.onchange = e => { adminBillingFilter = e.target.value; renderAdminPanel(false); };

    const statSel = create('select', '', 'inline-select');
    statSel.append(new Option('All Statuses', ''), new Option('Active', 'active'), new Option('Suspended', 'suspended'), new Option('Near Quota (>=80%)', 'quota'), new Option('Gmail Connected', 'gmail'));
    statSel.value = adminStatusFilter;
    statSel.onchange = e => { adminStatusFilter = e.target.value; renderAdminPanel(false); };

    filterBar.append(searchIn, planSel, billSel, statSel);

    const q = adminUserQuery.trim().toLowerCase();
    const filteredUsers = (data.users || []).filter(u => {
      if (q && !`${u.name} ${u.email} ${u.id}`.toLowerCase().includes(q)) return false;
      if (adminPlanFilter && u.tier !== adminPlanFilter) return false;
      if (adminBillingFilter && u.billingType !== adminBillingFilter) return false;
      if (adminStatusFilter === 'active' && u.status !== 'active') return false;
      if (adminStatusFilter === 'suspended' && u.status !== 'suspended') return false;
      if (adminStatusFilter === 'quota' && (u.maxQuotaPct || 0) < 80) return false;
      if (adminStatusFilter === 'gmail' && !u.gmailConnected) return false;
      return true;
    });

    const tableCard = create('div', '', 'surface results-panel');
    const wrap = create('div', '', 'data-table-wrap');
    const table = create('table', '', 'data-table');
    const thead = create('thead');
    thead.innerHTML = '<tr><th>User</th><th>Plan &amp; Billing</th><th>Today Quota Usage</th><th>Workspace Pipeline</th><th>Last Active</th><th>Actions</th></tr>';
    const tbody = create('tbody');

    for (const u of filteredUsers) {
      const tr = create('tr', '', 'clickable-row');
      tr.onclick = () => openAdminUserInspector(u);

      const tdUser = create('td');
      const uTitle = create('strong', u.name || u.email.split('@')[0]);
      const uSub = create('small', u.email);
      uSub.style.display = 'block';
      const uBadges = create('div', '', 'actions');
      if (u.isAdmin) uBadges.append(create('span', 'Admin', 'pill'));
      if (u.status === 'suspended') uBadges.append(create('span', 'Suspended', 'pill suspended'));
      if (u.gmailConnected) uBadges.append(create('span', 'Gmail Linked', 'pill neutral'));
      tdUser.append(uTitle, uSub, uBadges);

      const tdPlan = create('td');
      const pRow = create('div', '', 'actions');
      pRow.append(planBadgeEl(u.tier, 22), create('strong', u.tierLabel));
      const bRow = create('div', '', 'actions');
      const bCls = u.billingType === 'paid' ? 'pill paid' : (u.billingType === 'trial' ? 'pill trial' : 'pill neutral');
      const bText = u.billingType === 'paid'
        ? `Paid ($${u.monthlyUsd}/mo)`
        : u.billingType === 'trial'
          ? `Trial${u.trialEndsAt ? ' until ' + u.trialEndsAt.slice(0, 10) : ''}`
          : u.billingType === 'comped' ? 'Comped VIP' : 'Free';
      bRow.append(create('span', bText, bCls));
      tdPlan.append(pRow, bRow);

      const tdQuota = create('td');
      const meters = create('div', '', 'admin-mini-meters');
      const fmtLim = (used, lim) => `${used} / ${lim === null ? '∞' : lim}`;
      for (const [lbl, used, lim] of [['Searches', u.searchesToday, u.dailySearchLimit], ['Leads', u.resultsToday, u.dailyResultLimit], ['Emails', u.emailsToday, u.dailyEmailLimit]]) {
        const l = create('div', '', 'admin-mini-meter-line');
        l.append(create('span', lbl), create('strong', fmtLim(used, lim)));
        meters.append(l);
      }
      tdQuota.append(meters);

      const tdPipe = create('td');
      tdPipe.append(
        create('div', `${u.leadsCount} leads (${u.leadsWithEmail} w/ email)`),
        create('small', `${u.auditedCount} audits · ${u.outreachSentCount} sent · ${u.persona}`)
      );

      const tdActv = create('td', u.lastActiveAt ? new Date(u.lastActiveAt).toLocaleDateString() : '—');

      const tdBtns = create('td');
      const grp = create('div', '', 'actions');
      grp.onclick = e => e.stopPropagation();
      grp.append(
        button('Manage', () => openAdminUserInspector(u), 'btn-soft'),
        button('Reset Quota', async () => {
          try {
            await api('/api/admin/reset-quota', { userId: u.id });
            report(`Reset quotas for ${u.email}.`);
            renderAdminPanel(true);
          } catch (err) { report(err.message, true); }
        }, true)
      );
      tdBtns.append(grp);

      tr.append(tdUser, tdPlan, tdQuota, tdPipe, tdActv, tdBtns);
      tbody.append(tr);
    }
    table.append(thead, tbody);
    wrap.append(table);
    tableCard.append(wrap);
    body.append(filterBar, tableCard);
  } else if (adminTab === 'usage') {
    const ch = data.channelBreakdown || {};
    const grid2 = create('div', '', 'admin-grid-2');

    const chCard = create('article', '', 'surface card-pad');
    chCard.append(create('h2', 'Discovered Leads by Omnichannel Engine'));
    chCard.append(makeBarList([
      { label: 'Bing Maps, Google Maps & Local Web', count: ch.mapsLocal || 0, color: '#059669' },
      { label: 'Shopify, Klaviyo/ESPs & Etsy/Faire', count: ch.shopifyEcom || 0, color: '#2563eb' },
      { label: 'Link-in-Bio, Booking & Chamber Directories', count: ch.rentedDirectory || 0, color: '#d97706' },
      { label: 'Newly Registered Domains (crt.sh) & Launches', count: ch.newDomainsLaunches || 0, color: '#7c3aed' },
      { label: 'Hiring Job Boards, Reddit & Paid-Ad Funnels', count: ch.hiringRedditAds || 0, color: '#dc2626' }
    ]));

    const perCard = create('article', '', 'surface card-pad');
    perCard.append(create('h2', 'Active User Personas'));
    const pb = data.personaBreakdown || {};
    perCard.append(makeBarList(
      PERSONA_CATALOG.map(p => ({ label: p.title, count: pb[p.id] || 0, color: '#0f766e' }))
    ));
    grid2.append(chCard, perCard);

    const searchGrid = create('div', '', 'admin-grid-2');
    const indCard = create('article', '', 'surface card-pad');
    indCard.append(create('h2', 'Top Searched Industries & Niches'));
    indCard.append((data.topIndustries || []).length
      ? makeBarList(data.topIndustries.map(x => ({ label: x.name, count: x.count, suffix: ' searches' })))
      : create('p', 'Searches run from this point onward will populate top industries.', 'small'));

    const cityCard = create('article', '', 'surface card-pad');
    cityCard.append(create('h2', 'Top Searched Cities & Markets'));
    cityCard.append((data.topCities || []).length
      ? makeBarList(data.topCities.map(x => ({ label: x.name, count: x.count, suffix: ' searches' })), '#2563eb')
      : create('p', 'Searches run from this point onward will populate top target cities.', 'small'));
    searchGrid.append(indCard, cityCard);

    const quotaCard = create('article', '', 'surface card-pad');
    quotaCard.append(
      create('h2', 'Power Users Near Daily Quota (>=80% — Prime Upsell Leads)'),
      create('p', 'Users actively hitting their plan limits today.', 'small')
    );
    if ((data.quotaHitUsers || []).length) {
      const qList = create('div', '', 'admin-event-list');
      for (const qu of data.quotaHitUsers) {
        const r = create('div', '', 'admin-event-item');
        r.append(
          create('span', `${qu.name || qu.email} (${qu.tierLabel}) — ${qu.maxQuotaPct}% of daily limit used`),
          button('Upgrade / Manage', () => openAdminUserInspector(qu), 'btn-soft')
        );
        qList.append(r);
      }
      quotaCard.append(qList);
    } else {
      quotaCard.append(create('p', 'No users are currently above 80% of their daily quota.', 'small'));
    }

    body.append(grid2, searchGrid, quotaCard);
  } else if (adminTab === 'monetization') {
    const revKpis = create('div', '', 'admin-kpi-grid');
    revKpis.append(
      makeKpi('crown', `$${(k.netPaidMrr || 0).toLocaleString()}`, 'Net Paid MRR', `Gross Plan Value: $${(k.grossPlanValueMrr || 0).toLocaleString()}/mo`, 'amber'),
      makeKpi('trendingUp', `$${(k.projectedArr || 0).toLocaleString()}`, 'Projected ARR', `${k.paidSubscribers || 0} active paying accounts`),
      makeKpi('barChart', `$${k.arpu || 0}`, 'ARPU (Avg Rev / Paid User)', `${k.conversionRate || 0}% free-to-paid conversion`),
      makeKpi('database', `$${(k.totalRevenueRecorded || 0).toLocaleString()}`, 'Recorded Ledger Revenue', `${(data.transactions || []).length} payment events`)
    );

    const checkoutCard = create('article', '', 'surface card-pad stack');
    checkoutCard.append(
      create('h2', 'Self-Serve Payment Checkout Links & Webhook (Paystack / Stripe / Flutterwave)'),
      create('p', 'Paste your payment link for each tier. Clicking "Upgrade" anywhere in Job Hunta will open your live checkout with the user’s email pre-filled.', 'small')
    );
    const webhookUrl = `${location.origin}/api/webhooks/billing`;
    const whRow = create('div', '', 'promo-redeem-bar');
    whRow.append(
      create('div', `Billing Webhook Endpoint (Stripe & Paystack auto-upgrade): ${webhookUrl}`),
      btnWithIcon('copy', 'Copy Webhook URL', async () => {
        try { await navigator.clipboard.writeText(webhookUrl); report('Copied Billing Webhook URL.'); } catch {}
      }, 'btn-soft', 14)
    );
    const urlGrid = create('div', '', 'grid-2');
    const urlInputs = {};
    for (const [tKey, lbl] of [['silver', 'Silver ($29/mo) Checkout URL'], ['gold', 'Gold ($79/mo) Checkout URL'], ['premium', 'Premium ($199/mo) Checkout URL'], ['diamond', 'Diamond ($499/mo) Checkout URL']]) {
      const f = field(lbl, `url_${tKey}`, data.checkoutUrls?.[tKey] || '', { placeholder: 'https://paystack.com/pay/... or https://buy.stripe.com/...' });
      urlInputs[tKey] = f.lastChild;
      urlGrid.append(f);
    }
    const saveUrlsBtn = btnWithIcon('check', 'Save Checkout Links', async () => {
      try {
        const res = await api('/api/admin/billing/config', {
          checkoutUrls: {
            silver: urlInputs.silver.value.trim(),
            gold: urlInputs.gold.value.trim(),
            premium: urlInputs.premium.value.trim(),
            diamond: urlInputs.diamond.value.trim()
          }
        });
        if (account.billing) account.billing.checkoutUrls = res.checkoutUrls;
        report('Saved live checkout links!');
        renderAdminPanel(true);
      } catch (err) { report(err.message, true); }
    });
    checkoutCard.append(whRow, urlGrid, create('div', '', 'actions'));
    checkoutCard.lastChild.append(saveUrlsBtn);

    const midMonGrid = create('div', '', 'admin-grid-2');

    // Promo Codes Manager
    const promoCard = create('article', '', 'surface card-pad stack');
    promoCard.append(create('h2', 'Promo & VIP Trial Codes'), create('p', 'Create redeemable codes users can enter on their Profile page.', 'small'));
    const pForm = create('form', '', 'grid-2');
    const pCode = field('Code', 'code', '', { placeholder: 'e.g. GOLD14' });
    const pTierWrap = create('label', 'Target Plan');
    const pTierSel = create('select');
    for (const kKey of ['silver', 'gold', 'premium', 'diamond']) pTierSel.append(new Option(kKey.toUpperCase(), kKey));
    pTierSel.value = 'gold';
    pTierWrap.append(pTierSel);
    const pDays = field('Trial Days (0 = Permanent)', 'days', 7, { type: 'number', min: 0, max: 365 });
    const pMax = field('Max Redemptions', 'maxUses', 50, { type: 'number', min: 1, max: 10000 });
    const addPromoBtn = btnWithIcon('plus', 'Create Promo Code', null, 'btn-soft');
    addPromoBtn.type = 'submit';
    pForm.append(pCode, pTierWrap, pDays, pMax, addPromoBtn);
    pForm.onsubmit = async e => {
      e.preventDefault();
      try {
        await api('/api/admin/billing/config', {
          addPromo: {
            code: pCode.lastChild.value.trim(),
            tier: pTierSel.value,
            durationDays: Number(pDays.lastChild.value) || 0,
            maxUses: Number(pMax.lastChild.value) || 50
          }
        });
        report('Created promo code!');
        renderAdminPanel(true);
      } catch (err) { report(err.message, true); }
    };
    const pList = create('div', '', 'admin-event-list');
    for (const pr of data.promoCodes || []) {
      const item = create('div', '', 'admin-event-item');
      item.append(
        create('span', `${pr.code} → ${pr.tier.toUpperCase()} (${pr.durationDays ? pr.durationDays + 'd trial' : 'Permanent'}) · ${pr.usesCount || 0}/${pr.maxUses} used`),
        button('Delete', async () => {
          await api('/api/admin/billing/config', { deletePromoCode: pr.code });
          renderAdminPanel(true);
        }, 'danger')
      );
      pList.append(item);
    }
    promoCard.append(pForm, pList);

    // Manual Payment / Invoice Recorder
    const txFormCard = create('article', '', 'surface card-pad stack');
    txFormCard.append(create('h2', 'Record Manual Payment / Refund'), create('p', 'Log bank transfer, Paystack, or Stripe payments and auto-upgrade the user.', 'small'));
    const txForm = create('form', '', 'grid-2');
    const txEmail = field('Customer Email', 'email', '', { placeholder: 'client@company.com' });
    const txTierWrap = create('label', 'Plan');
    const txTierSel = create('select');
    for (const [kKey, usd] of [['silver', 29], ['gold', 79], ['premium', 199], ['diamond', 499]]) txTierSel.append(new Option(`${kKey.toUpperCase()} ($${usd})`, kKey));
    txTierSel.value = 'gold';
    txTierWrap.append(txTierSel);
    const txAmt = field('Amount USD ($)', 'amountUsd', 79, { type: 'number', min: 0 });
    txTierSel.onchange = () => {
      const mapUsd = { silver: 29, gold: 79, premium: 199, diamond: 499 };
      txAmt.lastChild.value = mapUsd[txTierSel.value] || 79;
    };
    const txKindWrap = create('label', 'Transaction Type');
    const txKindSel = create('select');
    txKindSel.append(new Option('Payment (Auto-Upgrade)', 'payment'), new Option('Refund', 'refund'));
    txKindWrap.append(txKindSel);
    const recBtn = btnWithIcon('check', 'Record & Apply', null);
    recBtn.type = 'submit';
    txForm.append(txEmail, txTierWrap, txAmt, txKindWrap, recBtn);
    txForm.onsubmit = async e => {
      e.preventDefault();
      try {
        await api('/api/admin/billing/transaction', {
          email: txEmail.lastChild.value.trim(),
          tier: txTierSel.value,
          amountUsd: Number(txAmt.lastChild.value) || 0,
          kind: txKindSel.value,
          provider: 'Admin Manual'
        });
        report('Recorded transaction & updated subscriber tier!');
        renderAdminPanel(true);
      } catch (err) { report(err.message, true); }
    };
    const txList = create('div', '', 'admin-event-list');
    for (const tx of (data.transactions || []).slice(0, 12)) {
      const row = create('div', '', 'admin-event-item');
      row.append(
        create('span', `${tx.kind === 'refund' ? 'REFUND' : 'PAID'} $${tx.amountUsd} · ${tx.email} (${tx.tier.toUpperCase()} · ${tx.provider})`),
        create('small', new Date(tx.time).toLocaleDateString())
      );
      txList.append(row);
    }
    txFormCard.append(txForm, txList);

    midMonGrid.append(promoCard, txFormCard);

    // Hot Upgrade Intent Queue
    const intentCard = create('article', '', 'surface card-pad stack');
    intentCard.append(create('h2', 'Hot Upgrade Intent Queue (Paywall Clicks)'), create('p', 'Users who clicked locked features or upgrade modals recently.', 'small'));
    const intList = create('div', '', 'admin-event-list');
    if ((data.upgradeIntents || []).length) {
      for (const it of data.upgradeIntents) {
        const r = create('div', '', 'admin-event-item');
        r.append(
          create('span', `${it.name || it.email} (${it.currentTier.toUpperCase()} → ${it.targetTier.toUpperCase()}) clicked "${it.featureTitle}"`),
          create('small', new Date(it.time).toLocaleString())
        );
        intList.append(r);
      }
    } else {
      intList.append(create('p', 'Upgrade modal clicks from users will appear here automatically.', 'small'));
    }
    intentCard.append(intList);

    // Live Tier Pricing & Daily Allowance Editor
    const priceEditorCard = create('article', '', 'surface card-pad stack');
    priceEditorCard.append(create('h2', 'Live Tier Pricing & Plan Limits'), create('p', 'Adjust monthly pricing, daily email quotas, and per-campaign recipient caps for each plan.', 'small'));
    const tierEditWrap = create('div', '', 'data-table-wrap');
    const tTable = create('table', '', 'data-table');
    tTable.innerHTML = '<thead><tr><th>Plan</th><th>Monthly USD ($)</th><th>Searches / day</th><th>Leads / day</th><th>Emails / day</th><th>Campaign recipients / run</th><th>Max Pages</th></tr></thead>';
    const tBody = create('tbody');
    const ovInputs = {};
    for (const t of data.tierCatalog || []) {
      const tr = create('tr');
      const mkIn = (val, placeholder = 'Unlimited') => {
        const inp = create('input');
        inp.type = 'number';
        inp.value = val === null || val === undefined ? '' : val;
        inp.placeholder = placeholder;
        inp.style.width = '95px';
        return inp;
      };
      ovInputs[t.key] = {
        monthlyUsd: mkIn(t.monthlyUsd ?? 0, '0'),
        dailySearchLimit: mkIn(t.dailySearchLimit),
        dailyResultLimit: mkIn(t.dailyResultLimit),
        dailyEmailLimit: mkIn(t.dailyEmailLimit),
        maxBroadcastRecipients: mkIn(t.features?.maxBroadcastRecipients ?? 0, 'Up to 1,000'),
        maxSearchPages: mkIn(t.maxSearchPages, '8')
      };
      ovInputs[t.key].maxBroadcastRecipients.min = '0';
      ovInputs[t.key].maxBroadcastRecipients.max = '1000';
      ovInputs[t.key].maxBroadcastRecipients.setAttribute('aria-label', `${t.displayLabel} campaign recipients per run`);
      const td0 = create('td'); td0.append(create('strong', t.displayLabel));
      const td1 = create('td'); td1.append(ovInputs[t.key].monthlyUsd);
      const td2 = create('td'); td2.append(ovInputs[t.key].dailySearchLimit);
      const td3 = create('td'); td3.append(ovInputs[t.key].dailyResultLimit);
      const td4 = create('td'); td4.append(ovInputs[t.key].dailyEmailLimit);
      const td5 = create('td'); td5.append(ovInputs[t.key].maxBroadcastRecipients);
      const td6 = create('td'); td6.append(ovInputs[t.key].maxSearchPages);
      tr.append(td0, td1, td2, td3, td4, td5, td6);
      tBody.append(tr);
    }
    tTable.append(tBody);
    tierEditWrap.append(tTable);
    const saveTiersBtn = btnWithIcon('check', 'Save Live Tier Limits & Pricing', async () => {
      const tierOverrides = {};
      for (const [key, fieldsObj] of Object.entries(ovInputs)) {
        const usd = Number(fieldsObj.monthlyUsd.value) || 0;
        tierOverrides[key] = {
          monthlyUsd: usd,
          price: key === 'basic' && usd === 0 ? 'Free' : `$${usd}/mo`,
          dailySearchLimit: fieldsObj.dailySearchLimit.value === '' ? null : Number(fieldsObj.dailySearchLimit.value),
          dailyResultLimit: fieldsObj.dailyResultLimit.value === '' ? null : Number(fieldsObj.dailyResultLimit.value),
          dailyEmailLimit: fieldsObj.dailyEmailLimit.value === '' ? null : Number(fieldsObj.dailyEmailLimit.value),
          maxBroadcastRecipients: Math.max(0, Math.min(1000, Number(fieldsObj.maxBroadcastRecipients.value) || 0)),
          maxSearchPages: Number(fieldsObj.maxSearchPages.value) || 8
        };
      }
      try {
        const res = await api('/api/admin/billing/config', { tierOverrides });
        if (res.tierCatalog) account.tiers = res.tierCatalog;
        report('Updated live pricing, daily email quotas, and campaign caps across Job Hunta!');
        renderAdminPanel(true);
      } catch (err) { report(err.message, true); }
    });
    const saveTiersRow = create('div', '', 'actions');
    saveTiersRow.append(saveTiersBtn);
    priceEditorCard.append(tierEditWrap, saveTiersRow);

    body.append(revKpis, checkoutCard, midMonGrid, intentCard, priceEditorCard);
  } else if (adminTab === 'system') {
    const h = data.systemHealth || {};
    const sysKpis = create('div', '', 'admin-kpi-grid');
    sysKpis.append(
      makeKpi('database', h.supabaseConfigured ? (h.supabaseConnected ? `${h.supabaseLatencyMs}ms` : 'Offline') : 'Local JSON', 'Supabase Postgres', `${h.dbCounts?.users || 0} users · ${h.dbCounts?.leads || 0} leads`),
      makeKpi('mail', h.gmailOAuthConfigured ? 'Ready' : 'Missing', 'Google Gmail OAuth', `${k.gmailConnectedUsers || 0} connected mailboxes`),
      makeKpi('sparkles', h.geminiConfigured ? 'Active' : 'Smart Fallback', 'Gemini 2.5 Flash AI', h.serperConfigured || h.tavilyConfigured ? 'Serper/Tavily Enabled' : 'Built-in Multi-Engine'),
      makeKpi('zap', `${h.memoryRssMb || 0} MB`, 'Server Memory (RSS)', `Uptime: ${Math.floor((h.uptimeSeconds || 0) / 60)}m · Heap ${h.heapUsedMb || 0} MB`)
    );

    const sysGrid = create('div', '', 'admin-grid-2');

    // Global In-App Announcement Publisher
    const annCard = create('article', '', 'surface card-pad stack');
    annCard.append(create('h2', 'Global User Announcement Broadcast'), create('p', 'Push a promo or announcement directly to users’ notification bells.', 'small'));
    const annForm = create('form', '', 'stack');
    const annTitle = field('Announcement Title', 'title', '', { placeholder: 'e.g. Weekend Promo: Use LAUNCH7 for 7 Days Free Gold!' });
    const annMsg = field('Message', 'message', '', { placeholder: 'Short message shown inside the Notification Bell…' });
    const annTargetWrap = create('label', 'Target Audience');
    const annTarget = create('select');
    annTarget.append(new Option('All Users', 'all'), new Option('Basic (Free) Users Only', 'basic'), new Option('Silver Users Only', 'silver'), new Option('Gold Users Only', 'gold'));
    annTargetWrap.append(annTarget);
    const pubBtn = btnWithIcon('megaphone', 'Publish Broadcast', null);
    pubBtn.type = 'submit';
    annForm.append(annTitle, annMsg, annTargetWrap, pubBtn);
    annForm.onsubmit = async e => {
      e.preventDefault();
      try {
        await api('/api/admin/broadcast', {
          addAnnouncement: {
            title: annTitle.lastChild.value.trim(),
            message: annMsg.lastChild.value.trim(),
            targetTier: annTarget.value,
            ctaHash: '#profile'
          }
        });
        report('Published announcement to users!');
        renderAdminPanel(true);
      } catch (err) { report(err.message, true); }
    };
    const annList = create('div', '', 'admin-event-list');
    for (const a of data.announcements || []) {
      const r = create('div', '', 'admin-event-item');
      r.append(
        create('span', `[${a.targetTier.toUpperCase()}] ${a.title} — ${a.message}`),
        button('Remove', async () => {
          await api('/api/admin/broadcast', { deleteAnnouncementId: a.id });
          renderAdminPanel(true);
        }, 'danger')
      );
      annList.append(r);
    }
    annCard.append(annForm, annList);

    // Co-Admins Manager
    const coCard = create('article', '', 'surface card-pad stack');
    coCard.append(create('h2', 'Admin Access & Co-Admins'), create('p', 'Primary Super Admin: admin@jobhunta.com. Add or revoke additional admin emails below.', 'small'));
    const coField = field('Co-Admin Emails (comma-separated)', 'coAdmins', (data.coAdmins || []).join(', '), { placeholder: 'teammate@jobhunta.com' });
    const saveCoBtn = btnWithIcon('shieldCheck', 'Update Co-Admins', async () => {
      const list = coField.lastChild.value.split(',').map(s => s.trim()).filter(Boolean);
      try {
        await api('/api/admin/broadcast', { coAdmins: list });
        report('Updated Co-Admin access list.');
        renderAdminPanel(true);
      } catch (err) { report(err.message, true); }
    }, 'btn-soft');
    coCard.append(coField, create('div', '', 'actions'));
    coCard.lastChild.append(saveCoBtn);

    sysGrid.append(annCard, coCard);

    // Audit Log
    const logCard = create('article', '', 'surface card-pad stack');
    logCard.append(create('h2', 'Immutable Admin Security Audit Log'));
    const logList = create('div', '', 'admin-event-list');
    if ((data.auditLog || []).length) {
      for (const entry of data.auditLog) {
        const r = create('div', '', 'admin-event-item');
        r.append(
          create('span', `[${entry.action}] ${entry.actorEmail}${entry.targetEmail ? ' → ' + entry.targetEmail : ''}: ${entry.details}`),
          create('small', new Date(entry.time).toLocaleString())
        );
        logList.append(r);
      }
    } else {
      logList.append(create('p', 'All administrative changes (plan edits, quota resets, payments, config updates) are logged here.', 'small'));
    }
    logCard.append(logList);

    body.append(sysKpis, sysGrid, logCard);
  }

  container.replaceChildren(hero, tabsBar, body);
}

let lastWorkspacePage = '';
function navigate() {
  setMobileNav(false);
  const validPages = new Set(['dashboard', 'discover', 'leads', 'business', 'agents', 'inbox', 'broadcast', 'profile', 'settings', 'admin']);
  let requested = location.hash.slice(1);
  if(requested==='research'){selectedAgentTab='scheduled';history.replaceState(null,'','#agents');requested='agents';}
  let page = validPages.has(requested) ? requested : 'dashboard';
  if (page === 'admin' && !currentUser?.isAdmin) page = 'dashboard';
  if (noticePage && noticePage !== page) report();
  const changedPage = lastWorkspacePage !== page;
  lastWorkspacePage = page;
  for (const section of document.querySelectorAll('.page')) {
    section.hidden = section.id !== page;
    if (changedPage) section.classList.toggle('phase-one-enter', section.id === page && ['dashboard', 'discover', 'leads'].includes(page));
  }
  if (changedPage) {
    window.scrollTo({ top: 0, behavior: 'instant' });
    document.querySelector('main')?.scrollTo({ top: 0, behavior: 'instant' });
  }
  for (const link of document.querySelectorAll('aside nav a, .mobile-bottom-nav a')) {
    if (link.hash === '#' + page) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (page === 'dashboard') renderDashboard();
  if (page === 'discover' && results.length) { renderResults(); updateScrapeBanner(); }
  if (page === 'business') renderBusinessPage();
  if(page!=='agents')clearInterval(researchPollTimer);
  if (page === 'agents') renderAgentStudio();
  else clearInterval(agentPollTimer);
  if (page === 'inbox') refresh();
  if (page === 'broadcast') renderBroadcast();
  if (page === 'profile') renderProfile();
  if (page === 'settings') renderSettings();
  if (page === 'admin') renderAdminPanel(true);
}

try {
  if (window.matchMedia('(min-width: 861px)').matches && localStorage.getItem('jobhunta.sidebarCollapsed') === '1') {
    setDesktopSidebarCollapsed(true);
  }
} catch {}
$('#menu-toggle').onclick = () => {
  if (window.matchMedia('(min-width: 861px)').matches) {
    setDesktopSidebarCollapsed(!document.body.classList.contains('sidebar-collapsed'));
  } else {
    setMobileNav(!document.body.classList.contains('nav-open'));
  }
};
$('#sidebar-close').onclick = () => setMobileNav(false);
$('#sidebar-backdrop').onclick = () => setMobileNav(false);
for (const navLink of document.querySelectorAll('aside a')) navLink.addEventListener('click', () => setMobileNav(false));
window.addEventListener('keydown', event => { if (event.key === 'Escape' && document.body.classList.contains('nav-open')) setMobileNav(false); });

$('#add').onclick = () => editLead();
$('#import').onclick = importLeads;
$('#export').onclick = exportLeads;
$('#enrich-all').onclick = enrichMissingEmails;
$('#close').onclick = () => dialog.close();
$('#filter-query').oninput = () => { leadsPage = 1; renderLeads(); };
$('#filter-status').onchange = () => { leadsPage = 1; renderLeads(); };
if ($('#filter-opportunity')) {
  $('#filter-opportunity').onchange = e => {
    if (e.target.value && !requireTier(2, 'Bad Ranking & Website Performance Filters', 'Filter saved leads by Rank #11+, Rank #21+, low website audit score (<75/100), missing website, or no social presence on Silver (Starter) and above.')) {
      e.target.value = '';
      return;
    }
    leadsPage = 1;
    renderLeads();
  };
}
$('#filter-platform').onchange = () => { leadsPage = 1; renderLeads(); };
if ($('#filter-tag')) $('#filter-tag').onchange = () => { leadsPage = 1; renderLeads(); };
if ($('#smart-match-btn')) {
  $('#smart-match-btn').replaceChildren(iconEl('sparkles', 14), document.createTextNode('Smart Match'));
  $('#smart-match-btn').onclick = () => openSmartMatchModal();
}
if ($('#manage-tags')) {
  $('#manage-tags').replaceChildren(iconEl('tag', 14), document.createTextNode('Manage Tags'));
  $('#manage-tags').onclick = () => openTagManagerModal();
}
$('#filter-sort').onchange = e => {
  if ((e.target.value === 'worst-rank' || e.target.value === 'worst-audit') &&
      !requireTier(2, 'Worst-First Ranking & Performance Sorting', 'Sort your pipeline to surface the lowest-ranked and worst-performing websites first on Silver (Starter) and above.')) {
    e.target.value = 'recent';
    return;
  }
  leadsPage = 1;
  renderLeads();
};
if ($('#rank-mode')) {
  $('#rank-mode').onchange = () => scheduleDiscoveryPersist(true);
}
window.addEventListener('hashchange', navigate);
$('#results').replaceChildren(empty('search', 'Start a search', 'Choose or enter an industry and enter the city you want to explore.'));

/* ---------------- AUTH SCREEN ---------------- */
let authMode = 'login';
function setAuthMode(mode) {
  authMode = mode;
  const isSignup = mode === 'signup';
  $('#tab-login').classList.toggle('active', !isSignup);
  $('#tab-login').setAttribute('aria-selected', String(!isSignup));
  $('#tab-signup').classList.toggle('active', isSignup);
  $('#tab-signup').setAttribute('aria-selected', String(isSignup));
  $('#auth-name-wrap').hidden = !isSignup;
  $('#auth-name').required = isSignup;
  const remRow = $('#auth-remember-row');
  if (remRow) remRow.hidden = isSignup;
  const agreeWrap = $('#auth-agree-wrap');
  if (agreeWrap) agreeWrap.hidden = !isSignup;
  const agreeInput = $('#auth-agree');
  if (agreeInput) agreeInput.required = isSignup;
  $('#auth-password').autocomplete = isSignup ? 'new-password' : 'current-password';
  $('#auth-submit').textContent = isSignup ? 'Create Account' : 'Sign In';
  $('#auth-switch-text').textContent = isSignup ? 'Already have an account?' : "Don't have an account?";
  $('#auth-switch-btn').textContent = isSignup ? 'Sign In' : 'Create Account';
  $('#auth-error').hidden = true;
}

$('#toggle-password').onclick = () => {
  const input = $('#auth-password');
  const showPwd = input.type === 'password';
  input.type = showPwd ? 'text' : 'password';
  const btn = $('#toggle-password');
  btn.setAttribute('aria-label', showPwd ? 'Hide password' : 'Show password');
  btn.replaceChildren(iconEl(showPwd ? 'eyeOff' : 'eye', 17));
};
$('#tab-login').onclick = () => setAuthMode('login');
$('#tab-signup').onclick = () => setAuthMode('signup');
$('#auth-switch-btn').onclick = () => setAuthMode(authMode === 'login' ? 'signup' : 'login');
(() => {
  const reqMode = new URLSearchParams(location.search).get('mode');
  if (reqMode === 'signup' || location.pathname === '/signup') setAuthMode('signup');
  else if (reqMode === 'login' || location.pathname === '/login') setAuthMode('login');
})();

function applyUserSession(user, serverLeads = [], serverSettings = {}, serverMailbox = null, { isHydration = false } = {}) {
  if (!isHydration && String(user?.email || '').toLowerCase() === 'admin@jobhunta.com' && new URLSearchParams(location.search).get('view') !== 'app') {
    location.replace('/admin');
    return;
  }
  if (currentUser?.id !== user.id) cancelSearchWork();
  setWorkspaceSyncBaseline(user.id, serverLeads);
  currentUser = user;
  account.user = user;
  if (serverMailbox !== undefined) account.mailbox = serverMailbox;
  document.body.classList.remove('auth-checking', 'auth-locked');
  try {
    localStorage.setItem('jobhunta.activeUser', JSON.stringify({
      id: user.id, name: user.name, email: user.email, tier: user.tier, isAdmin: Boolean(user.isAdmin), usage: user.usage, createdAt: user.createdAt || null
    }));
  } catch {}

  const adminNav = $('#nav-admin-link');
  if (adminNav) adminNav.hidden = !user.isAdmin;

  const sidebarUser = $('#sidebar-user');
  if (sidebarUser) sidebarUser.replaceChildren(create('i'), document.createTextNode(' ' + (user.name || user.email)));

  const { cachedLeads, cachedSettings } = loadLocalUserCache(user.id);
  notificationEvents = loadUserNotifications(user.id);
  leads = Array.isArray(serverLeads) && serverLeads.length ? serverLeads : (Array.isArray(cachedLeads) ? cachedLeads : []);
  if (Array.isArray(cachedLeads) && cachedLeads.length && Array.isArray(serverLeads) && serverLeads.length) {
    for (const localLead of cachedLeads) {
      const savedLead = duplicate(localLead);
      if (savedLead) mergeCachedLeadEnrichment(savedLead, localLead);
      else leads.push(localLead);
    }
  }
  settings = {
    senderName: user.name || '', senderCompany: '', senderService: '', autoEnrichDiscovery: false, defaultFollowUpDays: 4,
    researchConfig: { ...defaultResearchConfig }, researchBatches: [],
    customTags: DEFAULT_STARTER_TAGS.map(t => ({ ...t })),
    templates: defaultTemplates,
    agentConfig: { ...defaultAgentConfig },
    ...cachedSettings, ...(serverSettings && typeof serverSettings === 'object' ? serverSettings : {})
  };
  settings.customTags = Array.isArray(serverSettings?.customTags)
    ? normalizeCustomTags(serverSettings.customTags)
    : Array.isArray(cachedSettings?.customTags)
      ? normalizeCustomTags(cachedSettings.customTags)
      : DEFAULT_STARTER_TAGS.map(t => ({ ...t }));
  settings.researchConfig = {
    ...defaultResearchConfig,
    ...(cachedSettings?.researchConfig || {}),
    ...(serverSettings?.researchConfig || {})
  };
  settings.agentConfig = { ...defaultAgentConfig, ...(cachedSettings?.agentConfig || {}), ...(serverSettings?.agentConfig || {}) };
  if (getUserTierLevel() < 3) settings.autoEnrichDiscovery = false;
  initDiscoverControls();
  if (!Array.isArray(settings.templates) || !settings.templates.length) settings.templates = defaultTemplates;

  if (!isHydration) {
    leadsPage = 1; activeBusinessId = null; selectedInboxKey = null; messages.clear();
    inboxCopilotResults.clear();
    inboxDrafts.clear();
    if (!streamActive) restoreDiscoverySession(user.id);
    persist();
  } else {
    if (!streamActive) restoreDiscoverySession(user.id);
    updateHeaderBadges();
    renderDashboard();
    renderLeads();
    renderInbox();
    renderBroadcast();
    renderProfile();
    renderSettings();
  }
  if (!isHydration && Array.isArray(account?.announcements)) {
    for (const ann of account.announcements) {
      if (ann?.id && !notificationEvents.some(n => n.id === `ann-${ann.id}`)) {
        notificationEvents.unshift({
          id: `ann-${ann.id}`,
          icon: 'megaphone',
          tone: 'amber',
          title: ann.title,
          sub: ann.message,
          targetHash: ann.ctaHash || '#profile',
          unread: true,
          time: Date.parse(ann.createdAt) || Date.now()
        });
      }
    }
    saveUserNotifications();
    updateHeaderBadges();
  }
  renderAccount();
  navigate();
  if (!isHydration) refresh();
}

function showAuthScreen() {
  cancelSearchWork();
  stopAgentBackgroundWorker();
  clearGmailToken();
  if (account) account.mailbox = null;
  currentUser = null; adminOverviewData = null; leads = []; results = []; resultsPage = 1; activeBusinessId = null; selectedInboxKey = null; messages.clear();
  inboxCopilotResults.clear();
  inboxDrafts.clear();
  if ($('#nav-admin-link')) $('#nav-admin-link').hidden = true;
  renderEmptyDiscoverState();
  try { localStorage.removeItem('jobhunta.activeUser'); } catch {}
  setAuthMode('login');
  document.body.classList.remove('auth-checking');
  document.body.classList.add('auth-locked');
  setMobileNav(false);
}

$('#auth-form').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = $('#auth-submit');
  const errEl = $('#auth-error');
  const agreeInput = $('#auth-agree');
  if (authMode === 'signup' && agreeInput && !agreeInput.checked) {
    errEl.textContent = 'Please agree to the Terms of Service, Privacy Policy, Cookies Policy, and GDPR DPA to create an account.';
    errEl.hidden = false;
    agreeInput.focus();
    return;
  }
  errEl.hidden = true; submit.disabled = true;
  submit.textContent = authMode === 'signup' ? 'Creating Account…' : 'Signing In…';
  try {
    const payload = Object.fromEntries(new FormData(form));
    if (authMode === 'signup') payload.acceptedPolicies = Boolean(agreeInput?.checked);
    else delete payload.acceptedPolicies;
    const data = await api(authMode === 'signup' ? '/api/auth/signup' : '/api/auth/login', payload);
    form.reset();
    if (String(data.user?.email || '').toLowerCase() === 'admin@jobhunta.com') {
      location.assign('/admin');
      return;
    }
    applyUserSession(data.user, data.leads, data.settings, data.mailbox);
    await handlePostAuthBillingFlows();
  } catch (error) {
    errEl.textContent = error.message; errEl.hidden = false;
  } finally {
    submit.disabled = false;
    submit.textContent = authMode === 'signup' ? 'Create Account' : 'Sign In';
  }
};

$('#logout-btn').onclick = async () => {
  await clearGmailToken();
  try { await api('/api/auth/logout', {}); } catch {}
  showAuthScreen();
};

const initialUrlParams = new URLSearchParams(location.search);
const rawReturnRef = (
  initialUrlParams.get('paystack') === 'verify' ||
  (!initialUrlParams.get('code') && (initialUrlParams.get('reference') || initialUrlParams.get('trxref')))
)
  ? (initialUrlParams.get('reference') || initialUrlParams.get('trxref') || '').trim()
  : '';
if (/^[A-Za-z0-9._-]{6,100}$/.test(rawReturnRef)) {
  try { sessionStorage.setItem('jobhunta.pendingPaystackRef', rawReturnRef); } catch {}
}
let pendingPaystackRef = /^[A-Za-z0-9._-]{6,100}$/.test(rawReturnRef)
  ? rawReturnRef
  : (() => {
      try {
        const stored = (sessionStorage.getItem('jobhunta.pendingPaystackRef') || '').trim();
        return /^[A-Za-z0-9._-]{6,100}$/.test(stored) ? stored : '';
      } catch {
        return '';
      }
    })();
let pendingRequestedPlan = ['silver', 'gold', 'premium', 'diamond'].includes((initialUrlParams.get('plan') || '').trim().toLowerCase())
  ? (initialUrlParams.get('plan') || '').trim().toLowerCase()
  : '';
const rawInitialCycle = (initialUrlParams.get('cycle') || '').trim().toLowerCase();
if (rawInitialCycle === 'annual' || rawInitialCycle === 'monthly') {
  preferredBillingCycle = rawInitialCycle;
}
const rawInitialPromo = (initialUrlParams.get('promo') || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
if (rawInitialPromo) {
  try { sessionStorage.setItem('jobhunta.pendingPromoCode', rawInitialPromo); } catch {}
}
let pendingPromoCode = rawInitialPromo || (() => {
  try {
    return (sessionStorage.getItem('jobhunta.pendingPromoCode') || localStorage.getItem(CHECKOUT_VOUCHER_KEY) || '').trim().toUpperCase();
  } catch {
    return '';
  }
})();

async function showPaystackVerificationModal(ref) {
  const wrap = create('div', '', 'paystack-verify-modal stack');
  let redirectTimer = null;
  let countdownInterval = null;
  let cleanedUp = false;

  const clearTimers = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (redirectTimer) { clearTimeout(redirectTimer); redirectTimer = null; }
    if (countdownInterval) { clearInterval(countdownInterval); countdownInterval = null; }
    dialog.removeEventListener('close', clearTimers);
  };
  dialog.addEventListener('close', clearTimers);

  const navigateAway = targetHash => {
    clearTimers();
    if (dialog.open) dialog.close();
    location.hash = targetHash;
  };

  const renderVerifyingState = () => {
    const spinCard = create('div', '', 'verify-status-banner is-loading');
    const spinner = create('div', '', 'verify-spinner');
    spinner.setAttribute('aria-hidden', 'true');
    const copy = create('div', '', 'stack');
    copy.style.gap = '4px';
    copy.append(
      create('strong', 'Confirming your Paystack payment…'),
      create('p', 'We are verifying your transaction with Paystack and unlocking your new daily quotas.', 'small')
    );
    spinCard.append(spinner, copy);

    const refPill = create('span', `Transaction Ref: ${ref}`, 'pill neutral');
    refPill.style.justifySelf = 'start';

    wrap.replaceChildren(spinCard, refPill);
    show('Paystack Payment Verification', wrap);
  };

  const renderSuccessState = res => {
    try { sessionStorage.removeItem('jobhunta.pendingPaystackRef'); } catch {}
    if (res?.user) {
      currentUser = res.user;
      account.user = res.user;
      try {
        localStorage.setItem('jobhunta.activeUser', JSON.stringify({
          id: res.user.id,
          name: res.user.name,
          email: res.user.email,
          tier: res.user.tier,
          isAdmin: Boolean(res.user.isAdmin),
          usage: res.user.usage,
          createdAt: res.user.createdAt || null
        }));
      } catch {}
      updateHeaderBadges();
      syncDiscoverTierControls();
      renderAccount();
      renderProfile();
      renderDashboard();
    }

    const upgraded = getActiveTier();
    const quotas = res?.quotas || res?.user?.usage || {};
    const tx = res?.transaction || {};

    pushNotification({
      icon: 'crown',
      tone: 'green',
      title: `Upgraded to ${upgraded.displayLabel}`,
      sub: `Paystack reference ${ref} verified — quotas unlocked.`,
      targetHash: '#profile'
    });
    report(`Payment verified! Your workspace is now on ${upgraded.displayLabel}.`);

    const banner = create('div', '', 'verify-status-banner is-success');
    const icoBox = create('div', '', 'verify-badge-ico');
    icoBox.append(iconEl('checkCircle', 24));
    const bCopy = create('div', '', 'stack');
    bCopy.style.gap = '2px';
    bCopy.append(
      create('strong', res?.alreadyVerified ? 'Payment Confirmed via Paystack Webhook' : 'Payment Verified & Plan Active'),
      create('span', `Your workspace has been upgraded to ${upgraded.displayLabel} and your daily limits are active immediately.`, 'small')
    );
    banner.append(icoBox, bCopy);

    const receipt = create('div', '', 'verify-receipt-card');
    const planHead = create('div', '', 'verify-plan-row');
    planHead.append(planBadgeEl(upgraded.key, 48));
    const planMeta = create('div');
    planMeta.append(
      create('strong', `${upgraded.displayLabel} (${upgraded.price})`),
      create('div', `Reference: ${tx.reference || ref}${tx.currency ? ` · Settled in ${tx.currency}` : ''}`, 'small')
    );
    const activePill = create('span', '', 'pill');
    activePill.append(iconEl('check', 12), document.createTextNode('Active'));
    planHead.append(planMeta, activePill);

    const quotaGrid = create('div', '', 'verify-quotas-grid');
    const addQuotaItem = (label, value) => {
      const box = create('div', '', 'verify-quota-cell');
      box.append(create('small', label), create('strong', value));
      quotaGrid.append(box);
    };
    const searchLim = quotas.dailySearchLimit === null ? 'Unlimited' : `${Number(quotas.dailySearchLimit || upgraded.dailySearchLimit || 0).toLocaleString()} / day`;
    const leadLim = quotas.dailyResultLimit === null ? 'Unlimited' : `${Number(quotas.dailyResultLimit || upgraded.dailyResultLimit || 0).toLocaleString()} / day`;
    const emailLim = quotas.dailyEmailLimit === null ? 'Unlimited' : `${Number(quotas.dailyEmailLimit || upgraded.dailyEmailLimit || 0).toLocaleString()} / day`;
    const depthLim = `Pages 1–${quotas.maxSearchPages || upgraded.maxSearchPages || 8}`;
    addQuotaItem('Daily Searches', searchLim);
    addQuotaItem('Leads Discovered', leadLim);
    addQuotaItem('Outreach Emails', emailLim);
    addQuotaItem('Search Depth', depthLim);

    receipt.append(planHead, quotaGrid);

    const redirectRow = create('div', '', 'verify-redirect-bar');
    let secs = 6;
    const redirectTxt = create('span', `Redirecting to Find Businesses in ${secs}s…`, 'small');
    const stayBtn = button('Stay on Profile', () => {
      clearTimers();
      redirectTxt.textContent = 'Auto-redirect cancelled — choose where to continue below.';
      stayBtn.remove();
    }, 'btn-soft');
    stayBtn.style.padding = '4px 10px';
    stayBtn.style.fontSize = '12px';
    redirectRow.append(redirectTxt, stayBtn);

    countdownInterval = setInterval(() => {
      secs -= 1;
      if (secs <= 0) {
        clearInterval(countdownInterval);
        countdownInterval = null;
        return;
      }
      redirectTxt.textContent = `Redirecting to Find Businesses in ${secs}s…`;
    }, 1000);

    redirectTimer = setTimeout(() => {
      navigateAway('#discover');
    }, 6000);

    const acts = create('div', '', 'actions');
    acts.append(
      btnWithIcon('search', 'Go to Find Businesses →', () => navigateAway('#discover')),
      btnWithIcon('crown', 'View Plan & Quotas', () => navigateAway('#profile'), 'btn-soft')
    );

    wrap.replaceChildren(banner, receipt, redirectRow, acts);
    show('Payment Successful — Plan Upgraded', wrap);
  };

  const renderErrorState = errMsg => {
    const banner = create('div', '', 'verify-status-banner is-warn');
    const icoBox = create('div', '', 'verify-badge-ico warn');
    icoBox.append(iconEl('alertCircle', 24));
    const bCopy = create('div', '', 'stack');
    bCopy.style.gap = '2px';
    bCopy.append(
      create('strong', 'Payment Verification Incomplete'),
      create('span', errMsg || 'Paystack has not finalized this charge yet. If you completed payment, click Retry Verification.', 'small')
    );
    banner.append(icoBox, bCopy);

    const refPill = create('span', `Transaction Ref: ${ref}`, 'pill neutral');
    refPill.style.justifySelf = 'start';

    const acts = create('div', '', 'actions');
    const retryBtn = btnWithIcon('refresh', 'Retry Verification', () => attemptVerification());
    acts.append(
      retryBtn,
      button('Go to Billing Profile', () => {
        try { sessionStorage.removeItem('jobhunta.pendingPaystackRef'); } catch {}
        navigateAway('#profile');
      }, 'btn-soft')
    );

    wrap.replaceChildren(banner, refPill, acts);
    show('Paystack Verification Status', wrap);
  };

  const attemptVerification = async () => {
    renderVerifyingState();
    try {
      const res = await api('/api/billing/paystack/verify', { reference: ref });
      renderSuccessState(res);
    } catch (err) {
      report(err?.message || 'Could not verify Paystack payment.', true);
      renderErrorState(err?.message);
    }
  };

  await attemptVerification();
}

async function handlePostAuthBillingFlows() {
  if (!currentUser) return;
  if (pendingPromoCode) {
    const code = pendingPromoCode;
    pendingPromoCode = '';
    const vRes = await applyCheckoutVoucherCode(code);
    if (vRes.valid && !vRes.isTrialCode) {
      renderProfile();
    }
  }
  if (pendingPaystackRef) {
    const ref = pendingPaystackRef;
    pendingPaystackRef = '';
    const cleaned = new URLSearchParams(location.search);
    cleaned.delete('paystack');
    cleaned.delete('reference');
    cleaned.delete('trxref');
    const qs = cleaned.toString();
    history.replaceState(null, '', location.pathname + (qs ? `?${qs}` : '') + (location.hash || '#profile'));
    await showPaystackVerificationModal(ref);
    return;
  }
  if (pendingRequestedPlan) {
    const planKey = pendingRequestedPlan;
    pendingRequestedPlan = '';
    const cleaned = new URLSearchParams(location.search);
    cleaned.delete('plan');
    cleaned.delete('cycle');
    cleaned.delete('promo');
    const qs = cleaned.toString();
    history.replaceState(null, '', location.pathname + (qs ? `?${qs}` : '') + '#profile');
    location.hash = '#profile';
    const targetTier = getDynamicTierList().find(t => t.key === planKey);
    if (targetTier && targetTier.level > getUserTierLevel()) {
      const qInfo = computePlanCycleUsd(targetTier, preferredBillingCycle);
      const priceDesc = preferredBillingCycle === 'annual'
        ? `${formatUsdCompact(qInfo.effectiveMonthlyUsd)}/mo billed ${formatUsdCompact(qInfo.billingUsd)}/yr (20% off)`
        : `${formatUsdCompact(qInfo.monthlyUsd)}/mo`;
      showUpgradeModal(targetTier, `${targetTier.displayLabel} Plan`, `Complete your ${targetTier.displayLabel} (${priceDesc}) upgrade securely with Paystack.`);
    }
  }
}

const oauthResult = initialUrlParams.get('gmail');
if (oauthResult) {
  report(oauthResult === 'permissions' ? 'Allow both Gmail permissions and try again.' : 'Gmail could not be connected. Check your Google OAuth settings and try again.', true);
  history.replaceState(null, '', location.pathname + location.hash);
}

// Instant optimistic hydration on refresh so logged-in users never see a login flash or blank delay
try {
  const cachedUserRaw = localStorage.getItem('jobhunta.activeUser');
  if (cachedUserRaw && !document.body.classList.contains('auth-locked')) {
    const cachedUser = JSON.parse(cachedUserRaw);
    if (cachedUser?.id && cachedUser?.email) {
      applyUserSession(cachedUser, [], {}, undefined, { isHydration: true });
    }
  }
} catch {}

initGmailAuth(() => {
  if (account && !getGmailAccessToken() && account.firebaseGmailConfigured && account.mailbox) {
    account.mailbox = null;
    renderAccount();
  }
});

try {
  const timeoutMsg = 'We could not connect right now. Please wait a moment and reload the page.';
  const hints = getBrowserCurrencyHints();
  const statusQuery = new URLSearchParams();
  if (hints.timezone) statusQuery.set('tz', hints.timezone);
  if (hints.locale) statusQuery.set('locale', hints.locale);
  const statusUrl = `/api/status${statusQuery.toString() ? `?${statusQuery.toString()}` : ''}`;
  account = await Promise.race([
    api(statusUrl),
    new Promise((_, reject) => setTimeout(() => reject(new Error(timeoutMsg)), 20000))
  ]);
  const datalist = $('#industries');
  datalist.replaceChildren(...account.industries.map(industry => new Option(industry, industry)));
  if (account.user) {
    applyUserSession(account.user, account.leads, account.settings, account.mailbox);
    await handlePostAuthBillingFlows();
  } else {
    showAuthScreen();
  }
  setInterval(() => { if (currentUser && !document.hidden) refresh(); }, 30000);
} catch (error) {
  if (!currentUser) {
    showAuthScreen();
    const errEl = $('#auth-error');
    if (errEl) {
      errEl.textContent = error.message || 'Server error while loading workspace.';
      errEl.hidden = false;
    }
  } else {
    report(error.message, true);
  }
}
