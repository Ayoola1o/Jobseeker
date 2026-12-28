import { createHash } from 'node:crypto';
import {
  classifyRentedOrIntermediaryUrl,
  extractHostedTenantSlug,
  getRootDomain,
  HOSTED_FUNNEL_NEWSLETTER_DOMAINS,
  isHostedFunnelOrNewsletterUrl,
  isLandingPageBuilderHost,
  publicWebsite,
  rankMainWebsiteCandidates
} from '../public/discovery.mjs';
import { embedLocalTexts } from './local-embeddings.mjs';

export const DEFAULT_DISCOVERY_EMBEDDING_CACHE_LIMIT = 512;
const DEFAULT_EMBED_BATCH_SIZE = 24;
const DEFAULT_EMBED_TIMEOUT_MS = 4000;

const FREEMAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'ymail.com', 'hotmail.com',
  'outlook.com', 'live.com', 'msn.com', 'icloud.com', 'me.com', 'mac.com',
  'aol.com', 'protonmail.com', 'proton.me', 'zoho.com', 'gmx.com', 'mail.com',
  'fastmail.com', 'hey.com', 'yandex.com', 'qq.com', '163.com', 'example.com',
  'example.org', 'domain.com', 'yourdomain.com', 'email.com', 'sentry.io',
  'wixpress.com', 'cloudflare.com', 'shopify.com', 'myshopify.com', 'klaviyo.com',
  'leadpages.com', 'leadpages.co', 'leadpages.net', 'lpages.co', 'unbounce.com',
  'unbouncepages.com', 'mailchimp.com', 'mailchi.mp', 'mailerlite.com', 'mailerlite.io',
  'convertkit.com', 'kit.com', 'ck.page', 'beehiiv.com', 'substack.com', 'systeme.io',
  'clickfunnels.com', 'hubspot.com', 'activecampaign.com', 'brevo.com', 'webflow.com',
  'framer.com', 'notion.so', 'w3.org', 'schema.org', 'googleapis.com'
]);

const embeddingCache = new Map();

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function sha1Text(text = '') {
  return createHash('sha1').update(String(text || '')).digest('hex');
}

function setBoundedVector(key, vector, limit = DEFAULT_DISCOVERY_EMBEDDING_CACHE_LIMIT) {
  if (embeddingCache.has(key)) embeddingCache.delete(key);
  embeddingCache.set(key, vector);
  while (embeddingCache.size > limit) {
    const oldest = embeddingCache.keys().next().value;
    if (oldest === undefined) break;
    embeddingCache.delete(oldest);
  }
}

export function clearDiscoveryEmbeddingCache() {
  embeddingCache.clear();
}

export function cosineSimilarity(vecA, vecB) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || !vecA.length || vecA.length !== vecB.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    const a = Number(vecA[i]) || 0;
    const b = Number(vecB[i]) || 0;
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

/**
 * Embeds texts via local `@huggingface/transformers` with SHA-1 caching, batching,
 * timeout protection, and graceful `null` fallback when unavailable.
 */
export async function embedTextsWithCache(
  texts = [],
  {
    enabled = true,
    pipelineFactory = null,
    model,
    batchSize = DEFAULT_EMBED_BATCH_SIZE,
    timeoutMs = DEFAULT_EMBED_TIMEOUT_MS,
    useCache = true
  } = {}
) {
  if (!enabled || !Array.isArray(texts) || !texts.length) return null;
  const cleaned = texts.map(t => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, 1400));
  const useSharedCache = useCache && typeof pipelineFactory !== 'function';
  const keys = cleaned.map(t => sha1Text(`${model || 'default'}::${t}`));
  const result = new Array(cleaned.length).fill(null);
  const missingIndices = [];
  const missingTexts = [];

  for (let i = 0; i < cleaned.length; i++) {
    if (!cleaned[i]) continue;
    if (useSharedCache && embeddingCache.has(keys[i])) {
      result[i] = embeddingCache.get(keys[i]);
    } else {
      missingIndices.push(i);
      missingTexts.push(cleaned[i]);
    }
  }

  if (!missingTexts.length) return result;

  const size = Math.max(1, Math.min(32, Math.round(Number(batchSize) || DEFAULT_EMBED_BATCH_SIZE)));
  let timerId = null;
  try {
    const runAll = async () => {
      for (let start = 0; start < missingTexts.length; start += size) {
        const chunk = missingTexts.slice(start, start + size);
        const embedded = await embedLocalTexts(chunk, {
          ...(model ? { model } : {}),
          pipelineFactory
        });
        const vectors = embedded?.vectors || [];
        if (vectors.length !== chunk.length) return null;
        for (let j = 0; j < chunk.length; j++) {
          const origIdx = missingIndices[start + j];
          result[origIdx] = vectors[j];
          if (useSharedCache) setBoundedVector(keys[origIdx], vectors[j]);
        }
      }
      return result;
    };

    const effectiveTimeout = Math.max(250, Math.min(20000, Number(timeoutMs) || DEFAULT_EMBED_TIMEOUT_MS));
    const timeoutPromise = new Promise((_, reject) => {
      timerId = setTimeout(() => reject(new Error('Local embedding timeout')), effectiveTimeout);
      timerId.unref?.();
    });
    const out = await Promise.race([runAll(), timeoutPromise]);
    if (!out || out.some((v, idx) => cleaned[idx] && !Array.isArray(v))) return null;
    return out;
  } catch {
    return null;
  } finally {
    if (timerId) clearTimeout(timerId);
  }
}

// ==================== HTML & BRAND SIGNATURE HELPERS ====================

function decodeBasic(value = '') {
  return String(value || '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function stripTagsToText(html = '', limit = 1800) {
  return decodeBasic(
    String(html || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  ).slice(0, limit);
}

function isDisqualifiedParentHost(hostname = '') {
  const bare = String(hostname || '').toLowerCase().replace(/^www\./, '');
  if (!bare || !bare.includes('.')) return true;
  if (FREEMAIL_DOMAINS.has(bare)) return true;
  for (const h of HOSTED_FUNNEL_NEWSLETTER_DOMAINS) {
    if (bare === h || bare.endsWith('.' + h)) return true;
  }
  if (isLandingPageBuilderHost(`https://${bare}`).isLandingBuilder) return true;
  if (classifyRentedOrIntermediaryUrl(`https://${bare}`).isIntermediary) return true;
  return false;
}

export function extractEmailDomains(html = '', emails = []) {
  const domains = new Set();
  const addEmail = raw => {
    const clean = String(raw || '').trim().toLowerCase();
    const parts = clean.split('@');
    if (parts.length !== 2) return;
    const dom = parts[1].replace(/^www\./, '').replace(/[.,;:]+$/, '');
    if (!dom || !dom.includes('.') || dom.length > 120) return;
    if (isDisqualifiedParentHost(dom)) return;
    domains.add(getRootDomain(dom) || dom);
  };
  for (const e of Array.isArray(emails) ? emails : []) addEmail(e);
  for (const m of String(html || '').matchAll(/mailto:([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/gi)) {
    addEmail(m[1]);
  }
  for (const m of String(html || '').matchAll(/\b([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,20})\b/gi)) {
    if (!/\.(png|jpe?g|gif|webp|svg|css|js|woff2?)$/i.test(m[1])) addEmail(m[1]);
  }
  return [...domains].slice(0, 8);
}

export function extractTrackingIds(html = '') {
  const raw = String(html || '');
  const ids = new Set();
  for (const m of raw.matchAll(/\b(G-[A-Z0-9]{7,12}|UA-\d{4,10}-\d{1,4}|GTM-[A-Z0-9]{5,10}|AW-\d{7,12})\b/g)) {
    ids.add(m[1]);
  }
  for (const m of raw.matchAll(/fbq\s*\(\s*['"]init['"]\s*,\s*['"](\d{10,20})['"]/gi)) {
    ids.add(`FBPIXEL:${m[1]}`);
  }
  for (const m of raw.matchAll(/facebook\.com\/tr\?[^"']*id=(\d{10,20})/gi)) {
    ids.add(`FBPIXEL:${m[1]}`);
  }
  return [...ids].slice(0, 12);
}

function normalizePhoneDigits(value = '') {
  const digits = String(value || '').replace(/\D/g, '');
  if (digits.length < 7) return '';
  return digits.length > 10 ? digits.slice(-10) : digits;
}

function extractSocialHandles(html = '', extraSocials = {}) {
  const handles = new Set();
  const addUrl = (platform, rawUrl) => {
    try {
      const u = new URL(rawUrl);
      const seg = u.pathname.split('/').filter(Boolean)[0] || '';
      const clean = seg.replace(/^@/, '').toLowerCase();
      if (clean.length >= 3 && !/^(share|sharer|intent|home|pages|groups|profile|channel|c|user|company|in)$/.test(clean)) {
        handles.add(`${platform}:${clean}`);
      }
    } catch {}
  };
  const raw = String(html || '');
  for (const m of raw.matchAll(/https?:\/\/(?:www\.)?(instagram|facebook|linkedin|twitter|x|tiktok|youtube)\.com\/[^\s"'<>)]+/gi)) {
    let plat = m[1].toLowerCase();
    if (plat === 'x') plat = 'twitter';
    addUrl(plat, m[0]);
  }
  if (extraSocials && typeof extraSocials === 'object') {
    for (const key of ['instagram', 'facebook', 'linkedin', 'twitter']) {
      if (extraSocials[key]) addUrl(key, extraSocials[key]);
    }
  }
  return [...handles].slice(0, 12);
}

function extractPhones(html = '', extraPhone = '') {
  const phones = new Set();
  const add = raw => {
    const norm = normalizePhoneDigits(raw);
    if (norm) phones.add(norm);
  };
  if (extraPhone) add(extraPhone);
  for (const m of String(html || '').matchAll(/href\s*=\s*["']tel:([+\d().\s-]{7,35})["']/gi)) {
    add(m[1]);
  }
  for (const m of String(html || '').matchAll(/"telephone"\s*:\s*"([+\d().\s-]{7,35})"/gi)) {
    add(m[1]);
  }
  return [...phones].slice(0, 6);
}

function extractJsonLdUrls(html = '') {
  const urls = [];
  for (const m of String(html || '').matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const parsed = JSON.parse(m[1].trim());
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const blk of items) {
        const nodes = Array.isArray(blk?.['@graph']) ? blk['@graph'] : [blk];
        for (const node of nodes) {
          if (typeof node?.url === 'string') urls.push(node.url);
          if (Array.isArray(node?.sameAs)) {
            for (const s of node.sameAs) if (typeof s === 'string') urls.push(s);
          } else if (typeof node?.sameAs === 'string') {
            urls.push(node.sameAs);
          }
        }
      }
    } catch {}
  }
  return [...new Set(urls)].slice(0, 12);
}

export function extractBrandPageSignature(html = '', urlStr = '', extras = {}) {
  const raw = String(html || '');
  const title = decodeBasic(raw.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/\s+/g, ' ').trim().slice(0, 220);
  const metaDescription = decodeBasic(
    raw.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i)?.[1]
    || raw.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i)?.[1]
    || ''
  ).replace(/\s+/g, ' ').trim().slice(0, 360);
  const h1 = stripTagsToText(raw.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || '', 180);
  const bodySnippet = stripTagsToText(raw, 900);
  const brandName = String(extras.businessName || title.split(/[|\-–—]/)[0] || '').trim().slice(0, 120);
  const emailDomains = extractEmailDomains(raw, extras.emails || []);
  const trackingIds = extractTrackingIds(raw);
  const socials = extractSocialHandles(raw, extras.socials || {});
  const phones = extractPhones(raw, extras.phone || '');
  const text = [brandName, title, metaDescription, h1, bodySnippet].filter(Boolean).join('. ').slice(0, 1400);
  let bareHost = '';
  let rootDomain = '';
  try {
    bareHost = new URL(urlStr).hostname.toLowerCase().replace(/^www\./, '');
    rootDomain = getRootDomain(bareHost);
  } catch {}
  return {
    url: urlStr,
    bareHost,
    rootDomain,
    brandName,
    title,
    metaDescription,
    h1,
    bodySnippet,
    text,
    emailDomains,
    trackingIds,
    socials,
    phones,
    rawHtmlLower: raw.toLowerCase()
  };
}

// ==================== PHASE 1: LEAD-PAGE -> PARENT WEBSITE RESOLVER ====================

export function discoverParentSiteCandidates(html = '', sourceUrl = '', options = {}) {
  const source = publicWebsite(sourceUrl);
  if (!source) return [];

  const hostedInfo = isHostedFunnelOrNewsletterUrl(source.href);
  const tenantSlug = String(options.tenantSlug || hostedInfo.tenantSlug || extractHostedTenantSlug(source.href) || '').toLowerCase();
  const byOrigin = new Map();

  const upsert = (rawUrl, score, reason, meta = {}) => {
    const parsed = publicWebsite(rawUrl);
    if (!parsed) return;
    const bare = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (isDisqualifiedParentHost(bare)) return;
    const root = getRootDomain(bare);
    const origin = parsed.origin.toLowerCase();
    const existing = byOrigin.get(origin) || {
      url: parsed.origin,
      origin: parsed.origin,
      hostname: bare,
      rootDomain: root,
      score: 0,
      reasons: [],
      anchorText: '',
      fromSlugProbe: false
    };
    if (meta.accumulate) existing.score += score;
    else existing.score = Math.max(existing.score, score);
    if (reason && !existing.reasons.includes(reason)) existing.reasons.push(reason);
    if (meta.anchorText && !existing.anchorText) existing.anchorText = String(meta.anchorText).slice(0, 80);
    if (meta.fromSlugProbe === false) existing.fromSlugProbe = false;
    else if (meta.fromSlugProbe && !existing.reasons.some(r => r !== 'slug_probe')) existing.fromSlugProbe = true;
    byOrigin.set(origin, existing);
  };

  // 1. Existing outbound link / canonical / og:url scorer
  const ranked = rankMainWebsiteCandidates(html, source.href, {
    businessName: options.businessName || ''
  });
  for (const cand of ranked.candidates || []) {
    upsert(cand.url || cand.origin, cand.score || 10, (cand.reasons || [])[0] || 'outbound_link', {
      anchorText: cand.anchorText,
      fromSlugProbe: false
    });
    const entry = byOrigin.get(String(cand.origin || '').toLowerCase());
    if (entry) {
      entry.reasons = [...new Set([...entry.reasons, ...(cand.reasons || [])])];
    }
  }

  // 2. Email domains found on the hosted page (e.g., hello@katewalkertraining.com -> katewalkertraining.com)
  for (const emailDom of extractEmailDomains(html, options.emails || [])) {
    upsert(`https://${emailDom}`, 42, 'shared_email_domain', { accumulate: false, fromSlugProbe: false });
  }

  // 3. JSON-LD url / sameAs pointing to an independent domain
  for (const ldUrl of extractJsonLdUrls(html)) {
    upsert(ldUrl, 36, 'jsonld_same_as', { accumulate: false, fromSlugProbe: false });
  }

  // 4. Safe tenant-slug domain probes (e.g., katewalkertraining.lpages.co -> https://katewalkertraining.com)
  const cleanSlug = tenantSlug.replace(/[^a-z0-9-]/g, '').replace(/^-+|-+$/g, '');
  if (cleanSlug.length >= 4 && !/^\d+$/.test(cleanSlug)) {
    const tlds = cleanSlug.length >= 6 ? ['com', 'co', 'org', 'net'] : ['com'];
    for (let i = 0; i < tlds.length; i++) {
      upsert(`https://${cleanSlug}.${tlds[i]}`, i === 0 ? 18 : 12, 'slug_probe', { fromSlugProbe: true });
    }
  }

  return [...byOrigin.values()]
    .sort((a, b) => b.score - a.score || (a.fromSlugProbe ? 1 : 0) - (b.fromSlugProbe ? 1 : 0) || a.hostname.length - b.hostname.length)
    .slice(0, Math.max(1, Math.min(8, Number(options.maxCandidates) || 6)));
}

export async function scoreParentSiteLink(leadSig, mainSig, candidateMeta = {}, options = {}) {
  const hardSignals = [];
  const reasons = [];
  let score = 0;

  const candReasons = Array.isArray(candidateMeta.reasons) ? candidateMeta.reasons : [];
  const leadHost = String(leadSig?.bareHost || '').toLowerCase();
  const leadUrlNorm = String(leadSig?.url || '').toLowerCase().replace(/\/+$/, '');
  const mainRoot = String(mainSig?.rootDomain || candidateMeta.rootDomain || '').toLowerCase();
  const tenantSlug = String(options.tenantSlug || extractHostedTenantSlug(leadSig?.url || '') || '').toLowerCase();

  // Hard signal 1: Outbound / canonical / og:url / JSON-LD link from lead page -> main site
  const isLegalPenalized = candReasons.includes('legal_or_utility_penalty');
  const hasStrongLinkSignal = candReasons.some(r =>
    ['canonical_link', 'og_url', 'jsonld_same_as', 'website_cta_label', 'header_nav_footer_or_logo'].includes(r)
  );
  const hasPlainOutbound = candReasons.includes('outbound_link');
  if (!isLegalPenalized && hasStrongLinkSignal) {
    score += 40;
    hardSignals.push('outbound_link');
    reasons.push('Hosted page links directly to main domain');
  } else if (!isLegalPenalized && hasPlainOutbound) {
    score += 25;
    hardSignals.push('outbound_link');
    reasons.push('Hosted page links to candidate domain');
  }

  // Hard signal 2: Reverse backlink from main site -> hosted lead page (URL boundary safe)
  const mainHtmlLower = String(mainSig?.rawHtmlLower || '');
  const escapeRegex = str => String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const hasHostBoundaryMatch = target => {
    if (!target || !mainHtmlLower) return false;
    const re = new RegExp(`(?:^|["'/\\s=:(@])${escapeRegex(target)}(?:["'/?#&\\s)]|$)`, 'i');
    return re.test(mainHtmlLower);
  };
  const hasReverseBacklink = Boolean(
    mainHtmlLower
    && (
      (leadHost && !HOSTED_FUNNEL_NEWSLETTER_DOMAINS.includes(leadHost) && hasHostBoundaryMatch(leadHost))
      || (leadUrlNorm && leadUrlNorm.length > 14 && hasHostBoundaryMatch(leadUrlNorm.replace(/^https?:\/\//, '')))
    )
  );
  if (hasReverseBacklink) {
    score += 45;
    hardSignals.push('reverse_backlink');
    reasons.push('Main website links back to the hosted page');
  }

  // Hard signal 3: Shared non-freemail email domain
  const sharedEmailDom = (leadSig?.emailDomains || []).find(dom =>
    dom === mainRoot || (mainSig?.emailDomains || []).includes(dom)
  );
  if (sharedEmailDom) {
    score += 40;
    hardSignals.push('shared_email_domain');
    reasons.push(`Shared business email domain (@${sharedEmailDom})`);
  }

  // Hard signal 4: Shared phone number OR shared social handle
  const sharedPhone = (leadSig?.phones || []).find(p => (mainSig?.phones || []).includes(p));
  const sharedSocial = (leadSig?.socials || []).find(s => (mainSig?.socials || []).includes(s));
  if (sharedPhone || sharedSocial) {
    score += 35;
    hardSignals.push(sharedPhone ? 'shared_phone' : 'shared_social');
    reasons.push(sharedPhone ? 'Shared phone number across both sites' : `Shared social handle (${sharedSocial})`);
  }

  // Hard signal 5: Shared GA4/GTM/Meta Pixel tracking ID
  const sharedTracking = (leadSig?.trackingIds || []).find(id => (mainSig?.trackingIds || []).includes(id));
  if (sharedTracking) {
    score += 30;
    hardSignals.push('shared_tracking_id');
    reasons.push(`Shared analytics/pixel ID (${sharedTracking})`);
  }

  // Supporting signal: exact tenant slug match on candidate root domain label
  const mainLabel = mainRoot.split('.')[0] || '';
  const slugMatched = Boolean(tenantSlug && mainLabel && tenantSlug.replace(/-/g, '') === mainLabel.replace(/-/g, ''));
  if (slugMatched && tenantSlug.length >= 6) {
    score += 15;
    reasons.push(`Exact slug match (${tenantSlug})`);
  }

  // Transformer semantic similarity (+0 to +30)
  let semanticSimilarity = null;
  let semanticUsed = false;
  if (options.enableSemantics !== false && leadSig?.text && mainSig?.text) {
    const vectors = await embedTextsWithCache([leadSig.text, mainSig.text], {
      enabled: true,
      pipelineFactory: options.pipelineFactory,
      timeoutMs: options.embedTimeoutMs || DEFAULT_EMBED_TIMEOUT_MS
    });
    if (vectors?.[0] && vectors?.[1]) {
      semanticUsed = true;
      semanticSimilarity = Number(cosineSimilarity(vectors[0], vectors[1]).toFixed(4));
      if (semanticSimilarity > 0.35) {
        const semPts = Math.round(clamp((semanticSimilarity - 0.35) / 0.50, 0, 1) * 30);
        if (semPts > 0) {
          score += semPts;
          reasons.push(`Semantic brand/topic match (${Math.round(semanticSimilarity * 100)}%)`);
        }
      }
    }
  }

  // Collision guard: a slug-only probe without any hard ownership signal cannot auto-promote
  // unless it is a long exact slug (>=8 chars) with very strong semantic similarity (>=0.72).
  const isSlugProbeOnly = Boolean(candidateMeta.fromSlugProbe) && hardSignals.length === 0;
  const strongSemanticSlug = Boolean(
    isSlugProbeOnly && slugMatched && tenantSlug.length >= 8 && semanticSimilarity !== null && semanticSimilarity >= 0.72
  );
  let cappedScore = clamp(score, 0, 100);
  if (isSlugProbeOnly && !strongSemanticSlug) {
    cappedScore = Math.min(cappedScore, 44);
    reasons.push('Unverified slug probe — no shared link, email, social, phone, or tracking ID');
  }

  const status = cappedScore >= 70 ? 'verified' : (cappedScore >= 45 ? 'suggested' : 'rejected');

  return {
    score: cappedScore,
    status,
    hardSignals,
    reasons,
    semanticSimilarity,
    semanticUsed,
    leadHost,
    mainOrigin: mainSig?.url || candidateMeta.origin || '',
    mainRoot,
    evidence: {
      leadUrl: leadSig?.url || '',
      mainUrl: mainSig?.url || candidateMeta.origin || '',
      score: cappedScore,
      status,
      hardSignals,
      reasons,
      semanticSimilarity,
      checkedAt: new Date().toISOString()
    }
  };
}

export async function resolveHostedParentWebsite(sourceUrl, sourceHtml, options = {}) {
  const hostedInfo = isHostedFunnelOrNewsletterUrl(sourceUrl);
  const intermediary = classifyRentedOrIntermediaryUrl(sourceUrl);
  if (!hostedInfo.isHostedFunnel && !intermediary.isIntermediary) return null;
  if (!sourceHtml || typeof options.fetchPageFn !== 'function') return null;

  const tenantSlug = hostedInfo.tenantSlug || extractHostedTenantSlug(sourceUrl);
  const candidates = discoverParentSiteCandidates(sourceHtml, sourceUrl, {
    businessName: options.businessName || '',
    emails: options.emails || [],
    tenantSlug,
    maxCandidates: options.maxCandidates || 6
  });
  if (!candidates.length) {
    return {
      resolved: false,
      status: 'rejected',
      hostedInfo,
      tenantSlug,
      bestCandidate: null,
      bestMatch: null,
      evaluated: []
    };
  }

  const leadSig = extractBrandPageSignature(sourceHtml, sourceUrl, {
    businessName: options.businessName || '',
    emails: options.emails || [],
    socials: options.socials || {},
    phone: options.phone || ''
  });

  const maxProbes = Math.max(1, Math.min(4, Number(options.maxProbes) || 3));
  const evaluated = [];
  let best = null;

  for (const cand of candidates.slice(0, maxProbes)) {
    let page = null;
    try {
      page = await options.fetchPageFn(cand.url, {
        timeoutMs: Math.min(4500, Math.max(1500, Number(options.timeoutMs) || 3500)),
        maxBytes: options.maxBytes || 350 * 1024,
        checkRobots: options.checkRobots !== false,
        fetchFn: options.fetchFn,
        lookupFn: options.lookupFn
      });
    } catch {
      page = null;
    }
    if (!page?.html) continue;
    const mainUrl = page.url || cand.url;
    const mainSig = extractBrandPageSignature(page.html, mainUrl);
    const match = await scoreParentSiteLink(leadSig, mainSig, cand, {
      tenantSlug,
      enableSemantics: options.enableSemantics !== false,
      pipelineFactory: options.pipelineFactory,
      embedTimeoutMs: options.embedTimeoutMs
    });
    const record = {
      candidate: cand,
      match,
      mainUrl,
      mainHtml: page.html,
      mainHeaders: page.headers || {}
    };
    evaluated.push(record);
    if (!best || match.score > best.match.score) {
      best = record;
    }
    if (match.status === 'verified' && match.score >= 85) break;
  }

  if (!best) {
    return {
      resolved: false,
      status: 'rejected',
      hostedInfo,
      tenantSlug,
      bestCandidate: null,
      bestMatch: null,
      evaluated: []
    };
  }

  return {
    resolved: best.match.status === 'verified',
    status: best.match.status,
    hostedInfo,
    tenantSlug,
    bestCandidate: best.candidate,
    bestMatch: best.match,
    mainUrl: best.mainUrl,
    mainHtml: best.mainHtml,
    mainHeaders: best.mainHeaders,
    evaluated: evaluated.map(item => ({
      url: item.mainUrl,
      score: item.match.score,
      status: item.match.status,
      hardSignals: item.match.hardSignals,
      reasons: item.match.reasons,
      semanticSimilarity: item.match.semanticSimilarity
    }))
  };
}

// ==================== PHASE 2: SEMANTIC DISCOVERY & STRUCTURING ====================

export const BUSINESS_MODEL_PROTOTYPES = Object.freeze([
  {
    id: 'dtc_ecommerce',
    label: 'DTC Ecommerce Store',
    suggestedFolder: 'Ecommerce Brands',
    tagHint: 'Ecommerce',
    isNoise: false,
    description: 'Online retail store selling physical products directly to consumers with shopping cart, checkout, collections, product catalog, and shipping.',
    keywords: /\b(?:add to cart|shop now|free shipping|collections|product|checkout|shopify|woocommerce|storefront|apparel|skincare|jewelry|candles|supplements)\b/i
  },
  {
    id: 'local_clinic_studio',
    label: 'Local Clinic / Studio',
    suggestedFolder: 'Local Clinics & Studios',
    tagHint: 'Local Service',
    isNoise: false,
    description: 'Local brick-and-mortar clinic, dental practice, medspa, salon, fitness studio, law firm, plumber, contractor, or appointment-based service business.',
    keywords: /\b(?:clinic|dental|dentist|medspa|spa|salon|studio|plumber|roofer|roofing|hvac|electrician|contractor|chiropractor|therapy|therapist|book appointment|serving|hours|address)\b/i
  },
  {
    id: 'coach_creator',
    label: 'Online Coach / Course Creator',
    suggestedFolder: 'Coaches & Creators',
    tagHint: 'Coach / Creator',
    isNoise: false,
    description: 'Online coaching program, business or life coach, training academy, certification, cohort course, workshop, webinar funnel, or digital creator.',
    keywords: /\b(?:coaching|coach|course|training|academy|webinar|masterclass|cohort|workshop|mentor|certification|students|enroll|free guide|lead magnet)\b/i
  },
  {
    id: 'agency_b2b',
    label: 'Agency / B2B Service',
    suggestedFolder: 'B2B Agencies & Services',
    tagHint: 'B2B Service',
    isNoise: false,
    description: 'Marketing agency, SaaS consultancy, web design studio, software development firm, recruiting agency, accounting firm, or B2B professional services.',
    keywords: /\b(?:agency|consulting|consultancy|b2b|enterprise|retainer|case studies|book a demo|clients|roi|growth marketing|seo agency|web design|software development)\b/i
  },
  {
    id: 'newsletter_media',
    label: 'Newsletter / Media',
    suggestedFolder: 'Newsletters & Media',
    tagHint: 'Newsletter',
    isNoise: false,
    description: 'Email newsletter publication, podcast network, independent media brand, paid Substack or Beehiiv publication, weekly digest, or editorial brand.',
    keywords: /\b(?:newsletter|subscribe|weekly digest|subscribers|issues|edition|podcast|publication|substack|beehiiv|read the latest)\b/i
  },
  {
    id: 'directory_blog_noise',
    label: 'Directory / Blog — Exclude',
    suggestedFolder: 'Review / Exclude',
    tagHint: 'Low Fit',
    isNoise: true,
    description: 'Top 10 listicle blog post, business directory aggregator, Yelp-style listing, Wikipedia encyclopedia article, forum thread, or news roundup.',
    keywords: /\b(?:top 10|best \d+|directory|wikipedia|reddit|quora|yellow pages|yelp|list of|roundup|review aggregator|forum thread)\b/i
  }
]);

export const PAGE_ROLE_PROTOTYPES = Object.freeze([
  {
    id: 'contact',
    label: 'Contact',
    priority: 100,
    description: 'Contact us page with email address, phone number, office address, inquiry form, and customer support details.',
    urlRe: /(?:contact|get-in-touch|reach-us|support|impressum)/i
  },
  {
    id: 'about',
    label: 'About / Team',
    priority: 92,
    description: 'About us company story, founder biography, leadership team members, mission statement, and company background.',
    urlRe: /(?:about|our-story|company|who-we-are|team|founder|leadership)/i
  },
  {
    id: 'services_pricing',
    label: 'Services / Pricing',
    priority: 88,
    description: 'Services offered, packages, pricing tiers, treatment menu, plans, retainers, and how we help clients.',
    urlRe: /(?:services?|pricing|plans?|packages?|solutions?|treatments?|menu|offers?)/i
  },
  {
    id: 'lead_funnel',
    label: 'Lead Magnet / Funnel',
    priority: 84,
    description: 'Landing page offer, free guide download, webinar registration, opt-in squeeze page, waitlist, or consultation funnel.',
    urlRe: /(?:lp|landing|funnel|webinar|free-guide|optin|opt-in|waitlist|register|demo|book|quote|consultation)/i
  },
  {
    id: 'newsletter',
    label: 'Newsletter Signup',
    priority: 80,
    description: 'Email newsletter subscription page, weekly digest signup form, join our list, or email updates.',
    urlRe: /(?:newsletter|subscribe|digest|join-list|updates)/i
  },
  {
    id: 'case_studies',
    label: 'Case Studies / Testimonials',
    priority: 76,
    description: 'Client results, case studies, portfolio projects, customer testimonials, success stories, and reviews.',
    urlRe: /(?:case-stud|portfolio|testimonials?|reviews?|results|clients|work)/i
  },
  {
    id: 'blog_noise',
    label: 'Blog / Noise',
    priority: 25,
    description: 'General blog article, news post, archive tag page, privacy policy, terms of service, cookie policy, or changelog.',
    urlRe: /(?:blog|articles?|news|tag\/|category\/|archive|privacy|terms|cookie|legal|gdpr|changelog|author\/)/i
  }
]);

function businessToSemanticText(biz = {}) {
  if (typeof biz === 'string') return biz.slice(0, 1200);
  const parts = [
    biz.name,
    biz.industry,
    biz.title,
    biz.metaDescription,
    biz.about,
    biz.description,
    Array.isArray(biz.headings) ? biz.headings.join('. ') : '',
    biz.snippet,
    biz.platform && biz.platform !== 'Custom / Website' ? `Platform: ${biz.platform}` : '',
    Array.isArray(biz.pageTypes) && biz.pageTypes.length ? `Pages: ${biz.pageTypes.join(', ')}` : ''
  ].filter(Boolean);
  return parts.join('. ').replace(/\s+/g, ' ').trim().slice(0, 1200);
}

function computeNameTokens(name = '') {
  const stop = new Set(['the', 'and', 'for', 'with', 'inc', 'llc', 'ltd', 'co', 'com', 'official', 'site', 'home', 'services', 'service', 'company', 'group', 'studio', 'shop', 'store']);
  return new Set(
    String(name || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .split(/\s+/)
      .filter(tok => tok.length >= 3 && !stop.has(tok))
  );
}

function shareBrandOrContactSignal(a = {}, b = {}) {
  const norm = v => String(v || '').trim().toLowerCase();
  if (norm(a.email) && norm(a.email) === norm(b.email)) return true;
  const phoneA = String(a.phone || '').replace(/\D/g, '').slice(-10);
  const phoneB = String(b.phone || '').replace(/\D/g, '').slice(-10);
  if (phoneA.length >= 7 && phoneA === phoneB) return true;
  for (const key of ['instagram', 'facebook', 'linkedin', 'twitter']) {
    if (norm(a[key]) && norm(a[key]) === norm(b[key])) return true;
  }
  const tokA = computeNameTokens(a.name || '');
  const tokB = computeNameTokens(b.name || '');
  for (const t of tokA) {
    if (tokB.has(t)) return true;
  }
  return false;
}

/**
 * Scores how well a batch of businesses matches the user's discovery intent
 * using local transformer embeddings. Returns `null` when unavailable.
 */
export async function scoreSemanticIndustryFit(searchIntent = '', businesses = [], options = {}) {
  const intent = String(searchIntent || '').trim();
  if (!intent || !Array.isArray(businesses) || !businesses.length) return null;
  let qVec = options.precomputedIntentVector || null;
  let bizVecs = options.precomputedBusinessVectors || null;
  if (!qVec || !bizVecs) {
    const bizTexts = businesses.map(businessToSemanticText);
    const vectors = await embedTextsWithCache([intent, ...bizTexts], {
      enabled: options.enabled !== false,
      pipelineFactory: options.pipelineFactory,
      timeoutMs: options.timeoutMs || DEFAULT_EMBED_TIMEOUT_MS
    });
    if (!vectors || !vectors[0]) return null;
    qVec = vectors[0];
    bizVecs = vectors.slice(1);
  }
  return businesses.map((_, idx) => {
    const bVec = bizVecs[idx];
    if (!bVec) return null;
    const sim = cosineSimilarity(qVec, bVec);
    const fitScore = Math.round(clamp(((sim - 0.15) / 0.65) * 100, 0, 100));
    return {
      similarity: Number(sim.toFixed(4)),
      semanticFitScore: fitScore,
      usedTransformer: true
    };
  });
}

export async function scoreSemanticEntitySimilarity(pageA, pageB, options = {}) {
  const textA = businessToSemanticText(pageA);
  const textB = businessToSemanticText(pageB);
  if (!textA || !textB) return { similarity: null, scorePct: 0, usedTransformer: false };
  const vectors = await embedTextsWithCache([textA, textB], {
    enabled: options.enabled !== false,
    pipelineFactory: options.pipelineFactory,
    timeoutMs: options.timeoutMs || DEFAULT_EMBED_TIMEOUT_MS
  });
  if (!vectors?.[0] || !vectors?.[1]) {
    return { similarity: null, scorePct: 0, usedTransformer: false };
  }
  const sim = cosineSimilarity(vectors[0], vectors[1]);
  return {
    similarity: Number(sim.toFixed(4)),
    scorePct: Math.round(clamp(sim * 100, 0, 100)),
    usedTransformer: true
  };
}

function classifyBusinessModelHeuristic(bizOrText = {}) {
  const text = businessToSemanticText(bizOrText);
  const isEcomFlag = typeof bizOrText === 'object' && Boolean(bizOrText?.isEcommerceSite || bizOrText?.ecommercePlatform);
  const isNewsFlag = typeof bizOrText === 'object' && Boolean(bizOrText?.newsletterPlatform || /beehiiv|substack|mailchi\.mp|ck\.page|mailerlite/i.test(String(bizOrText?.website || '')));
  if (isEcomFlag) {
    const p = BUSINESS_MODEL_PROTOTYPES[0];
    return { id: p.id, label: p.label, confidence: 78, suggestedFolder: p.suggestedFolder, tagHint: p.tagHint, isNoise: false, source: 'heuristic' };
  }
  if (isNewsFlag) {
    const p = BUSINESS_MODEL_PROTOTYPES[4];
    return { id: p.id, label: p.label, confidence: 74, suggestedFolder: p.suggestedFolder, tagHint: p.tagHint, isNoise: false, source: 'heuristic' };
  }
  let best = BUSINESS_MODEL_PROTOTYPES[3]; // default Agency / B2B Service
  let bestHits = 0;
  for (const proto of BUSINESS_MODEL_PROTOTYPES) {
    const hits = (text.match(new RegExp(proto.keywords.source, 'gi')) || []).length;
    if (hits > bestHits) {
      bestHits = hits;
      best = proto;
    }
  }
  const confidence = bestHits >= 3 ? 72 : bestHits >= 1 ? 56 : 30;
  return {
    id: best.id,
    label: best.label,
    confidence,
    suggestedFolder: best.suggestedFolder,
    tagHint: best.tagHint,
    isNoise: best.isNoise,
    source: 'heuristic'
  };
}

/**
 * Batch-classifies businesses into structured business models with suggested folder & tag hints.
 * Uses local transformer prototype similarity when available, falling back cleanly to heuristics.
 */
export async function classifyBusinessModelsBatch(businesses = [], options = {}) {
  if (!Array.isArray(businesses) || !businesses.length) return [];
  const protoTexts = BUSINESS_MODEL_PROTOTYPES.map(p => p.description);
  let protoVecs = options.precomputedProtoVectors || null;
  let bizVecs = options.precomputedBusinessVectors || null;
  if (!protoVecs || !bizVecs) {
    const bizTexts = businesses.map(businessToSemanticText);
    const vectors = options.enabled === false
      ? null
      : await embedTextsWithCache([...protoTexts, ...bizTexts], {
          enabled: true,
          pipelineFactory: options.pipelineFactory,
          timeoutMs: options.timeoutMs || DEFAULT_EMBED_TIMEOUT_MS
        });
    if (!vectors || protoTexts.some((_, i) => !vectors[i])) {
      return businesses.map(b => classifyBusinessModelHeuristic(b));
    }
    protoVecs = vectors.slice(0, protoTexts.length);
    bizVecs = vectors.slice(protoTexts.length);
  }
  if (protoVecs.length !== protoTexts.length || protoVecs.some(v => !Array.isArray(v))) {
    return businesses.map(b => classifyBusinessModelHeuristic(b));
  }

  return businesses.map((biz, idx) => {
    const bVec = bizVecs[idx];
    if (!bVec) return classifyBusinessModelHeuristic(biz);
    let bestProto = BUSINESS_MODEL_PROTOTYPES[0];
    let bestSim = -1;
    let secondSim = -1;
    for (let pIdx = 0; pIdx < BUSINESS_MODEL_PROTOTYPES.length; pIdx++) {
      const sim = cosineSimilarity(bVec, protoVecs[pIdx]);
      if (sim > bestSim) {
        secondSim = bestSim;
        bestSim = sim;
        bestProto = BUSINESS_MODEL_PROTOTYPES[pIdx];
      } else if (sim > secondSim) {
        secondSim = sim;
      }
    }
    const margin = Math.max(0, bestSim - Math.max(0, secondSim));
    const confidence = Math.round(clamp(bestSim * 85 + margin * 60, 25, 98));
    return {
      id: bestProto.id,
      label: bestProto.label,
      confidence,
      similarity: Number(bestSim.toFixed(4)),
      suggestedFolder: bestProto.suggestedFolder,
      tagHint: bestProto.tagHint,
      isNoise: bestProto.isNoise,
      source: 'transformer'
    };
  });
}

export async function classifyBusinessModel(businessOrText, options = {}) {
  const [result] = await classifyBusinessModelsBatch([businessOrText], options);
  return result;
}

/**
 * Classifies and prioritizes crawled subpages by outreach value using transformer
 * role prototypes (with regex fallback).
 */
export async function rankPagesBySemanticRole(pages = [], options = {}) {
  if (!Array.isArray(pages) || !pages.length) return [];
  const pageTexts = pages.map(p => [
    p?.title || '',
    p?.description || '',
    Array.isArray(p?.headings) ? p.headings.join('. ') : '',
    String(p?.text || '').slice(0, 600),
    p?.url || ''
  ].filter(Boolean).join('. ').slice(0, 1000));
  const protoTexts = PAGE_ROLE_PROTOTYPES.map(p => p.description);
  const vectors = options.enabled === false
    ? null
    : await embedTextsWithCache([...protoTexts, ...pageTexts], {
        enabled: true,
        pipelineFactory: options.pipelineFactory,
        timeoutMs: options.timeoutMs || DEFAULT_EMBED_TIMEOUT_MS
      });

  const hasVectors = Boolean(vectors && protoTexts.every((_, i) => vectors[i]));
  const protoVecs = hasVectors ? vectors.slice(0, protoTexts.length) : [];

  const ranked = pages.map((page, idx) => {
    const urlStr = String(page?.url || '');
    const pVec = hasVectors ? vectors[protoTexts.length + idx] : null;
    if (pVec) {
      let bestProto = PAGE_ROLE_PROTOTYPES[0];
      let bestSim = -1;
      for (let i = 0; i < PAGE_ROLE_PROTOTYPES.length; i++) {
        const sim = cosineSimilarity(pVec, protoVecs[i]);
        if (sim > bestSim) {
          bestSim = sim;
          bestProto = PAGE_ROLE_PROTOTYPES[i];
        }
      }
      const roleScore = Math.round(bestProto.priority * 0.65 + clamp(bestSim, 0, 1) * 35);
      return {
        ...page,
        pageRole: bestProto.id,
        pageRoleLabel: bestProto.label,
        roleSimilarity: Number(bestSim.toFixed(4)),
        roleScore,
        roleSource: 'transformer'
      };
    }
    const matched = PAGE_ROLE_PROTOTYPES.find(p => p.urlRe.test(urlStr)) || { id: 'general', label: 'General Page', priority: 50 };
    return {
      ...page,
      pageRole: matched.id,
      pageRoleLabel: matched.label,
      roleSimilarity: null,
      roleScore: matched.priority,
      roleSource: 'heuristic'
    };
  });

  return ranked.sort((a, b) => (b.roleScore || 0) - (a.roleScore || 0));
}

/**
 * Identifies likely cross-URL duplicate businesses via semantic embedding similarity.
 * Guards against short boilerplate false positives by requiring sufficient text length
 * and at least one shared brand-name token or contact/social identifier.
 */
export async function findSemanticDuplicatePairs(businesses = [], options = {}) {
  if (!Array.isArray(businesses) || businesses.length < 2) return [];
  const threshold = Number.isFinite(options.threshold) ? options.threshold : 0.86;
  const minTextLength = Number.isFinite(options.minTextLength) ? options.minTextLength : 40;
  const texts = businesses.map(businessToSemanticText);
  const vectors = options.precomputedBusinessVectors || (options.enabled === false
    ? null
    : await embedTextsWithCache(texts, {
        enabled: true,
        pipelineFactory: options.pipelineFactory,
        timeoutMs: options.timeoutMs || DEFAULT_EMBED_TIMEOUT_MS
      }));
  if (!vectors) return [];

  const pairs = [];
  for (let i = 0; i < businesses.length; i++) {
    if (!vectors[i] || texts[i].length < minTextLength) continue;
    for (let j = i + 1; j < businesses.length; j++) {
      if (!vectors[j] || texts[j].length < minTextLength) continue;
      const a = businesses[i];
      const b = businesses[j];
      if (a.rootDomain && b.rootDomain && a.rootDomain === b.rootDomain) continue;
      if (!shareBrandOrContactSignal(a, b)) continue;
      const sim = cosineSimilarity(vectors[i], vectors[j]);
      if (sim >= threshold) {
        pairs.push({
          indexA: i,
          indexB: j,
          urlA: a.website || '',
          urlB: b.website || '',
          similarity: Number(sim.toFixed(4))
        });
      }
    }
  }
  return pairs.sort((a, b) => b.similarity - a.similarity);
}

/**
 * Single-pass semantic enrichment for a discovery wave: embeds query intent,
 * business model prototypes, and business texts in ONE batched transformer call.
 */
export async function enrichBusinessesSemanticallyBatch(businesses = [], { industry = '', enabled = true, pipelineFactory = null, timeoutMs = DEFAULT_EMBED_TIMEOUT_MS } = {}) {
  if (!Array.isArray(businesses) || !businesses.length) {
    return { fitScores: null, models: [], dupPairs: [] };
  }
  const intent = String(industry || '').trim();
  const protoTexts = BUSINESS_MODEL_PROTOTYPES.map(p => p.description);
  const bizTexts = businesses.map(businessToSemanticText);
  const inputs = [...(intent ? [intent] : []), ...protoTexts, ...bizTexts];
  const vectors = enabled === false
    ? null
    : await embedTextsWithCache(inputs, { enabled: true, pipelineFactory, timeoutMs });

  const intentOffset = intent ? 1 : 0;
  const intentVec = intent && vectors ? vectors[0] : null;
  const protoVecs = vectors ? vectors.slice(intentOffset, intentOffset + protoTexts.length) : null;
  const bizVecs = vectors ? vectors.slice(intentOffset + protoTexts.length) : null;

  const fitScores = intentVec && bizVecs
    ? await scoreSemanticIndustryFit(intent, businesses, {
        precomputedIntentVector: intentVec,
        precomputedBusinessVectors: bizVecs
      })
    : null;
  const models = await classifyBusinessModelsBatch(businesses, {
    enabled: false,
    precomputedProtoVectors: protoVecs,
    precomputedBusinessVectors: bizVecs
  });
  const dupPairs = bizVecs && businesses.length >= 2
    ? await findSemanticDuplicatePairs(businesses, {
        precomputedBusinessVectors: bizVecs
      })
    : [];

  return { fitScores, models, dupPairs };
}
