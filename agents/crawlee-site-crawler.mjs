import { CheerioCrawler, Configuration, LogLevel, MemoryStorageBackend, log } from 'crawlee';
import { resolveCanonicalDomain } from '../public/discovery.mjs';
import { rankPagesBySemanticRole } from './discovery-semantics.mjs';

log.setLevel(LogLevel.ERROR);

export { resolveCanonicalDomain };

const SKIP_PATH = /\.(?:7z|avi|bmp|css|csv|docx?|eot|gif|gz|ico|jpe?g|js|json|m4a|mp[34]|pdf|png|pptx?|rar|rss|svg|tar|tiff?|webm|woff2?|xlsx?|xml|zip)$/i;
const ECOMMERCE_CATALOG_PATH = /\/(?:cart|checkout|wishlist|my-account|account\/(?:login|register|orders)|products?|collections?|product-category|product-tag|shop\/page|wc-api|wp-json|wp-admin|wp-login)(?:\/|$)/i;
const CONTACT_ABOUT_PATTERN = /(?:contact|about|team|our-story|who-we-are|impressum|get-in-touch|reach-us|customer-service|support|policies\/contact-information)/i;
const TRACKING_PARAMS = /^(?:fbclid|gclid|mc_[ce]id|ref|utm_.+)$/i;
const ECOMMERCE_QUERY_PARAMS = /^(?:add-to-cart|remove_item|variant|sort_by|pr_prod_strat|pr_rec_id|filter\..+)$/i;

export function detectEcommerceStorefront(html = '', urlStr = '') {
  const cleanHtml = String(html || '');
  const cleanUrl = String(urlStr || '').toLowerCase();
  const signals = [];
  if (/\.myshopify\.com\b/i.test(cleanUrl) || /cdn\.shopify\.com|Shopify\.shop\b|shopify-features/i.test(cleanHtml)) {
    signals.push('Shopify');
  }
  if (/woocommerce|wc-add-to-cart|wp-content\/plugins\/woocommerce/i.test(cleanHtml)) {
    signals.push('WooCommerce');
  }
  if (/bigcommerce\.com|cdn11\.bigcommerce/i.test(cleanHtml)) {
    signals.push('BigCommerce');
  }
  if (/Magento_|mage\/cookies|\/checkout\/cart\//i.test(cleanHtml)) {
    signals.push('Magento');
  }
  const hasCartOrCheckout = /(?:href|action)=["'][^"']*\/(?:cart|checkout)(?:\/|["'?#])/i.test(cleanHtml);
  const hasCatalogSignal = /(?:add[-_\s]?to[-_\s]?cart|type=["']application\/ld\+json["'][\s\S]{0,1200}"@type"\s*:\s*"Product"|href=["'][^"']*\/(?:collections|products)\/)/i.test(cleanHtml);
  if (!signals.length && hasCartOrCheckout && hasCatalogSignal) {
    signals.push('Storefront Checkout');
  }
  if (!signals.length && /\/(?:products|collections)\/[^/]+/i.test(cleanUrl) && hasCartOrCheckout) {
    signals.push('E-commerce Path');
  }
  return {
    isEcommerce: signals.length > 0,
    signals: [...new Set(signals)]
  };
}

function crawlableUrl(rawUrl, origin, opts = {}) {
  try {
    const url = new URL(rawUrl, origin);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin) return null;
    const isSitemap = opts.allowSitemapXml && /\.xml$/i.test(url.pathname);
    if (url.username || url.password || (!isSitemap && SKIP_PATH.test(url.pathname))) return null;
    if (opts.skipEcommerceCatalog) {
      for (const key of url.searchParams.keys()) {
        if (ECOMMERCE_QUERY_PARAMS.test(key)) return null;
      }
      if (ECOMMERCE_CATALOG_PATH.test(url.pathname) && !CONTACT_ABOUT_PATTERN.test(url.pathname)) {
        return null;
      }
    }
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (TRACKING_PARAMS.test(key)) url.searchParams.delete(key);
    }
    return url.href;
  } catch {
    return null;
  }
}

function sitemapLocations(xml, origin, opts = {}) {
  const urls = [];
  for (const match of String(xml || '').matchAll(/<loc\b[^>]*>([\s\S]*?)<\/loc\s*>/gi)) {
    const value = match[1].replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').trim();
    const url = crawlableUrl(value, origin, opts);
    if (url && !urls.includes(url)) urls.push(url);
    if (urls.length >= 500) break;
  }
  return urls;
}

export async function crawlBusinessWebsite({
  website,
  safeFetchPublicPage,
  isRobotsAllowed,
  maxPages = 25,
  batchSize = 16,
  maxDurationMs = 10000,
  checkpoint = null,
  skipEcommerceCatalog = true,
  prioritizePagesByRole = false,
  pipelineFactory = null,
  signal,
  onProgress
} = {}) {
  if (typeof safeFetchPublicPage !== 'function' || typeof isRobotsAllowed !== 'function') {
    throw new TypeError('Safe website fetch and robots checks are required.');
  }
  // Always verify the site's root first, even when discovery returned a deep
  // product, campaign, or contact URL. The root page is the best source for
  // confirming the business identity and its footer contact details.
  const suppliedUrl = new URL(checkpoint?.origin ? `${checkpoint.origin}/` : website);
  const start = new URL('/', suppliedUrl.origin);
  const resume = Boolean(checkpoint?.visitedUrls?.length || checkpoint?.pendingUrls?.length);
  let preloadedRootHtml = '';
  if (!resume) {
    try {
      const initialPage = await safeFetchPublicPage(start.href, { timeoutMs: 2500, maxBytes: 300000, signal });
      if (initialPage.url) start.href = initialPage.url;
      if (initialPage.html) preloadedRootHtml = String(initialPage.html || '');
    } catch {}
  }
  const originalDiscoveredUrl = checkpoint?.discoveredUrl || website || suppliedUrl.href;
  const canonicalDomainInfo = resolveCanonicalDomain(originalDiscoveredUrl) || resolveCanonicalDomain(start.href);
  const origin = start.origin;
  const pageLimit = Math.max(5, Math.min(100, Math.round(Number(maxPages) || 25)));
  const priorVisited = [...new Set((checkpoint?.visitedUrls || []).map(url => crawlableUrl(url, origin)).filter(Boolean))].slice(0, pageLimit);
  const priorPages = Array.isArray(checkpoint?.pages) ? checkpoint.pages.slice(0, pageLimit) : [];
  const remainingPages = Math.max(0, pageLimit - priorVisited.length);
  const batchLimit = Math.min(remainingPages, Math.max(5, Math.min(25, Math.round(Number(batchSize) || 16))));
  const startedAt = Date.now();
  const newPages = [];
  const discoveredUrls = [];
  const failedUrls = [];
  const failedSet = new Set();
  const failureCounts = { ...(checkpoint?.failureCounts || {}) };
  const recordFailure = reason => {
    const key = String(reason || 'request_failure').slice(0, 48);
    failureCounts[key] = Math.max(0, Number(failureCounts[key]) || 0) + 1;
  };
  const sitemapUrls = [];
  let isEcommerceSite = Boolean(checkpoint?.isEcommerceSite);
  let ecommerceSignals = Array.isArray(checkpoint?.ecommerceSignals) ? checkpoint.ecommerceSignals : [];
  let ecommerceSkippedCatalog = Boolean(checkpoint?.ecommerceSkippedCatalog);
  const urlFilterOpts = { skipEcommerceCatalog: Boolean(skipEcommerceCatalog && isEcommerceSite) };
  let seedUrls = [...new Set((checkpoint?.pendingUrls || []).map(url => crawlableUrl(url, origin, urlFilterOpts)).filter(Boolean))];

  if (!resume) {
    seedUrls = [crawlableUrl(start.href, origin)].filter(Boolean);
    // Put footer contact links at the front of the initial queue. Contact and
    // about pages commonly contain public email addresses absent from headers.
    try {
      const rootPage = preloadedRootHtml
        ? { html: preloadedRootHtml, url: start.href }
        : await safeFetchPublicPage(start.href, { timeoutMs: 2500, maxBytes: 300000, signal });
      const html = String(rootPage.html || '');
      const ecom = detectEcommerceStorefront(html, rootPage.url || start.href);
      if (ecom.isEcommerce) {
        isEcommerceSite = true;
        ecommerceSignals = ecom.signals;
        if (skipEcommerceCatalog) {
          ecommerceSkippedCatalog = true;
          urlFilterOpts.skipEcommerceCatalog = true;
        }
      }
      const footerHtml = html.match(/<footer\b[^>]*>[\s\S]*?<\/footer\s*>|<(?:div|section)\b[^>]*(?:id|class)\s*=\s*["'][^"']*\bfooter\b[^"']*["'][^>]*>[\s\S]*?<\/(?:div|section)>/gi)?.join(' ') || '';
      const rankedLinks = [];
      const addLinks = (source, priority) => {
        for (const match of source.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a\s*>/gi)) {
          const href = match[1];
          const label = match[2].replace(/<[^>]*>/g, ' ').trim();
          if (!CONTACT_ABOUT_PATTERN.test(href) && !CONTACT_ABOUT_PATTERN.test(label)) continue;
          const safe = crawlableUrl(href, origin);
          if (safe && !rankedLinks.some(item => item.url === safe)) rankedLinks.push({ url: safe, priority });
        }
      };
      addLinks(footerHtml, 0);
      addLinks(html, 1);
      if (!rankedLinks.length && pageLimit > 5) {
        for (const fallbackPath of ['/contact', '/contact-us', '/about', '/about-us']) {
          const safeFallback = crawlableUrl(fallbackPath, origin);
          if (safeFallback && !rankedLinks.some(item => item.url === safeFallback)) {
            rankedLinks.push({ url: safeFallback, priority: 2 });
          }
        }
      }
      rankedLinks.sort((a, b) => a.priority - b.priority);
      const maxContactSeeds = Math.min(4, pageLimit - 1);
      seedUrls.push(...rankedLinks.map(item => item.url).slice(0, maxContactSeeds));
    } catch {}
    // Sitemaps reveal valid pages that may not be linked from the homepage.
    for (const sitemapUrl of [new URL('/sitemap.xml', origin).href, new URL('/sitemap_index.xml', origin).href]) {
      if (Date.now() - startedAt > 2500) break;
      try {
        const sitemap = await safeFetchPublicPage(sitemapUrl, { timeoutMs: 1400, maxBytes: 300000, allowSitemapXml: true, signal });
        if (!sitemap.html) continue;
        const isIndex = /<sitemapindex\b/i.test(sitemap.html);
        const locations = isIndex ? [] : sitemapLocations(sitemap.html, origin, urlFilterOpts);
        if (isIndex) {
          const children = sitemapLocations(sitemap.html, origin, { ...urlFilterOpts, allowSitemapXml: true });
          for (const childUrl of children.slice(0, 2)) {
            try {
              const child = await safeFetchPublicPage(childUrl, { timeoutMs: 1000, maxBytes: 300000, allowSitemapXml: true, signal });
              locations.push(...sitemapLocations(child.html, origin, urlFilterOpts));
            } catch {}
          }
        }
        for (const location of locations) {
          if (ecommerceSkippedCatalog && !CONTACT_ABOUT_PATTERN.test(location)) continue;
          if (!sitemapUrls.includes(location)) sitemapUrls.push(location);
        }
      } catch {}
      if (sitemapUrls.length >= pageLimit * 3) break;
    }
    for (const sitemapUrl of sitemapUrls) {
      if (seedUrls.length >= pageLimit) break;
      if (!seedUrls.includes(sitemapUrl)) seedUrls.push(sitemapUrl);
    }
  }

  const ALLOWED_CRAWLER_MIME = /\b(?:text\/html|text\/xml|application\/xhtml\+xml|application\/xml|application\/json)\b/i;

  const makeCrawlerResponse = (body, url, init = {}) => {
    const headers = new Headers(init.headers);
    const contentType = headers.get('content-type') || '';
    if (!contentType || !ALLOWED_CRAWLER_MIME.test(contentType)) {
      headers.set('content-type', 'text/html; charset=utf-8');
      if (!headers.has('x-jobhunta-skip') && contentType) {
        headers.set('x-jobhunta-skip', 'non_html_content_type');
      }
    }
    const response = new Response(body, { ...init, headers });
    const resolvedUrl = String(url || origin || '').trim();
    if (resolvedUrl) {
      Object.defineProperty(response, 'url', { value: resolvedUrl, configurable: true });
    }
    return response;
  };

  const crawler = new CheerioCrawler({
    configuration: new Configuration({
      // Vercel's Node runtime has no `ps` executable. Keep Crawlee's system
      // monitor from spawning its process-tree probe during short serverless crawls.
      memoryMbytes: 1024,
      systemInfoIntervalMillis: 60_000
    }),
    storageBackend: new MemoryStorageBackend(),
    httpClient: {
      async sendRequest(request, options = {}) {
        const reqUrl = String(request?.url || '');
        try {
          const safeUrl = crawlableUrl(reqUrl, origin);
          if (!safeUrl) {
            return makeCrawlerResponse('', reqUrl || origin, {
              status: 404,
              headers: { 'content-type': 'text/html; charset=utf-8', 'x-jobhunta-skip': 'unsafe_url' }
            });
          }
          const requestSignal = options.signal && signal ? AbortSignal.any([options.signal, signal]) : (options.signal || signal);
          let page;
          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              page = await safeFetchPublicPage(safeUrl, {
                timeoutMs: Math.min(4500, Math.max(1500, options.timeoutMillis || 4000)),
                maxBytes: 300000,
                signal: requestSignal,
                checkRobots: true
              });
              const retryableStatus = page.status === 408 || page.status === 425 || page.status === 429 || page.status >= 500;
              if (!retryableStatus || attempt > 0) break;
            } catch (error) {
              const permanentClientError = Number(error?.status) >= 400 && Number(error?.status) < 500 && ![408, 425, 429].includes(Number(error.status));
              if (attempt > 0 || permanentClientError || requestSignal?.aborted) throw error;
            }
            await new Promise(resolve => setTimeout(resolve, 180));
            if (requestSignal?.aborted) throw requestSignal.reason || new Error('Crawl aborted.');
          }
          const headers = new Headers();
          const contentType = page.headers?.['content-type'];
          if (contentType) headers.set('content-type', contentType);
          const status = Math.max(200, Math.min(599, page.status || 404));
          if (page.skippedReason === 'non_html_content_type' || (contentType && !ALLOWED_CRAWLER_MIME.test(contentType))) {
            headers.set('content-type', 'text/html; charset=utf-8');
            headers.set('x-jobhunta-skip', 'non_html_content_type');
            return makeCrawlerResponse('', page.url || safeUrl, {
              status: status >= 400 && status < 500 ? status : 415,
              headers
            });
          }
          if (status >= 400) {
            headers.set('content-type', 'text/html; charset=utf-8');
            headers.set('x-jobhunta-skip', 'http_error');
            return makeCrawlerResponse('', page.url || safeUrl, { status: status < 500 ? status : 502, headers });
          }
          return makeCrawlerResponse(page.html || '', page.url || safeUrl, {
            status,
            headers
          });
        } catch (error) {
          if (options.signal?.aborted) throw error;
          return makeCrawlerResponse('', reqUrl || origin, {
            status: error?.status === 403 ? 403 : 404,
            headers: { 'content-type': 'text/html; charset=utf-8', 'x-jobhunta-skip': 'fetch_error' }
          });
        }
      }
    },
    maxConcurrency: 2,
    maxRequestsPerCrawl: batchLimit,
    maxRequestRetries: 0,
    blockedStatusCodes: [],
    maxCrawlDepth: 5,
    navigationTimeoutSecs: 5,
    requestHandlerTimeoutSecs: 5,
    respectRobotsTxtFile: { userAgent: 'JobhuntaDiscovery' },
    sameDomainDelaySecs: 0.2,
    async requestHandler({ $, request, response, enqueueLinks }) {
      const status = Number(response?.statusCode || response?.status || 200);
      const skipHeader = typeof response?.headers?.get === 'function'
        ? response.headers.get('x-jobhunta-skip')
        : response?.headers?.['x-jobhunta-skip'];
      if (status >= 400 || skipHeader) {
        if (failedUrls.length < 100) failedUrls.push(request.url);
        recordFailure(skipHeader || `http_${status}`);
        const failed = crawlableUrl(request.url, origin);
        if (failed) failedSet.add(failed);
        return;
      }
      const html = $.html().slice(0, 300000);
      const text = $('body').text().replace(/\s+/g, ' ').trim().slice(0, 4000);
      const title = $('title').first().text().replace(/\s+/g, ' ').trim().slice(0, 240);
      const description = $('meta[name="description"]').attr('content')?.replace(/\s+/g, ' ').trim().slice(0, 500) || '';
      const headings = $('h1, h2').toArray().map(element => $(element).text().replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 12);
      newPages.push({ url: request.url, title, description, headings, text, html });
      const totalVisited = priorVisited.length + newPages.length;
      if (typeof onProgress === 'function' && (newPages.length === 1 || newPages.length % 5 === 0)) {
        try {
          await onProgress({ visited: totalVisited, maxPages: pageLimit, url: request.url, title });
        } catch {}
      }
      await enqueueLinks({
        strategy: 'same-hostname',
        transformRequestFunction(requestToEnqueue) {
          const safeUrl = crawlableUrl(requestToEnqueue.url, origin, urlFilterOpts);
          if (!safeUrl) return false;
          if (ecommerceSkippedCatalog && !CONTACT_ABOUT_PATTERN.test(safeUrl) && new URL(safeUrl).pathname !== '/') {
            return false;
          }
          requestToEnqueue.url = safeUrl;
          if (!priorVisited.includes(safeUrl) && !discoveredUrls.includes(safeUrl)) discoveredUrls.push(safeUrl);
          return requestToEnqueue;
        }
      });
    },
    failedRequestHandler({ request }) {
      if (failedUrls.length < 100) failedUrls.push(request.url);
      recordFailure('request_failure');
      const failed = crawlableUrl(request.url, origin);
      if (failed) failedSet.add(failed);
    }
  });

  let timeLimitReached = false;
  const stopTimer = setTimeout(() => {
    timeLimitReached = true;
    crawler.stop();
  }, Math.max(4000, Math.min(18000, maxDurationMs)));
  stopTimer.unref?.();
  const stopOnAbort = () => crawler.stop();
  signal?.addEventListener('abort', stopOnAbort, { once: true });
  try {
    if (batchLimit > 0 && seedUrls.length) {
      await crawler.run([...new Set(seedUrls)].slice(0, pageLimit * 3));
    }
  } finally {
    clearTimeout(stopTimer);
    signal?.removeEventListener('abort', stopOnAbort);
    await crawler.teardown().catch(() => {});
  }

  const visitedUrls = [...new Set([...priorVisited, ...newPages.map(page => page.url), ...failedSet])].slice(0, pageLimit);
  const allPageUrls = new Set(visitedUrls);
  const rawPages = [...priorPages, ...newPages.map(({ html: _html, ...page }) => page)]
    .filter(page => {
      if (!page?.url || !allPageUrls.has(page.url)) return false;
      return true;
    })
    .slice(0, pageLimit);
  let pages = rawPages;
  if (prioritizePagesByRole && rawPages.length) {
    try {
      pages = await rankPagesBySemanticRole(rawPages, {
        enabled: !process.env.DISABLE_DISCOVERY_SEMANTICS,
        pipelineFactory,
        timeoutMs: 3000
      });
    } catch {
      pages = rawPages;
    }
  }
  const known = new Set([...visitedUrls, ...failedSet]);
  const pendingUrls = [...new Set([...seedUrls, ...discoveredUrls])]
    .filter(url => !known.has(url))
    .slice(0, pageLimit * 3);
  const hasMore = pendingUrls.length > 0 && visitedUrls.length < pageLimit;

  return {
    pages,
    newPages,
    pendingUrls,
    visitedUrls,
    hasMore,
    origin,
    discoveredUrl: canonicalDomainInfo?.discoveredUrl || originalDiscoveredUrl,
    rootDomain: canonicalDomainInfo?.rootDomain || '',
    mainWebpage: canonicalDomainInfo?.canonicalDomainUrl || origin,
    canonicalDomain: canonicalDomainInfo,
    isEcommerceSite,
    ecommerceSignals,
    ecommerceSkippedCatalog,
    sitemapPageCount: Number(checkpoint?.sitemapPageCount) || sitemapUrls.length,
    failedUrls: [...new Set([...(checkpoint?.failedUrls || []), ...failedUrls])].slice(0, 100),
    failureCounts,
    maxPages: pageLimit,
    capReached: visitedUrls.length >= pageLimit,
    timeLimitReached,
    durationMs: Date.now() - startedAt
  };
}
