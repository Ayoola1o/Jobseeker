import { CheerioCrawler, MemoryStorageBackend } from 'crawlee';

const SKIP_PATH = /\.(?:7z|avi|bmp|css|csv|docx?|eot|gif|gz|ico|jpe?g|js|json|m4a|mp[34]|pdf|png|pptx?|rar|rss|svg|tar|tiff?|webm|woff2?|xlsx?|xml|zip)$/i;
const TRACKING_PARAMS = /^(?:fbclid|gclid|mc_[ce]id|ref|utm_.+)$/i;

function crawlableUrl(rawUrl, origin) {
  try {
    const url = new URL(rawUrl, origin);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin) return null;
    if (url.username || url.password || SKIP_PATH.test(url.pathname)) return null;
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (TRACKING_PARAMS.test(key)) url.searchParams.delete(key);
    }
    return url.href;
  } catch {
    return null;
  }
}

function sitemapLocations(xml, origin) {
  const urls = [];
  for (const match of String(xml || '').matchAll(/<loc\b[^>]*>([\s\S]*?)<\/loc\s*>/gi)) {
    const value = match[1].replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').trim();
    const url = crawlableUrl(value, origin);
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
  signal,
  onProgress
} = {}) {
  if (typeof safeFetchPublicPage !== 'function' || typeof isRobotsAllowed !== 'function') {
    throw new TypeError('Safe website fetch and robots checks are required.');
  }
  const start = new URL(checkpoint?.origin ? `${checkpoint.origin}/` : website);
  const resume = Boolean(checkpoint?.visitedUrls?.length || checkpoint?.pendingUrls?.length);
  if (!resume) {
    try {
      const initialPage = await safeFetchPublicPage(start.href, { timeoutMs: 2500, maxBytes: 300000, signal });
      if (initialPage.url) start.href = initialPage.url;
    } catch {}
  }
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
  const sitemapUrls = [];
  let seedUrls = [...new Set((checkpoint?.pendingUrls || []).map(url => crawlableUrl(url, origin)).filter(Boolean))];

  if (!resume) {
    seedUrls = [crawlableUrl(start.href, origin)].filter(Boolean);
    // Sitemaps reveal valid pages that may not be linked from the homepage.
    for (const sitemapUrl of [new URL('/sitemap.xml', origin).href, new URL('/sitemap_index.xml', origin).href]) {
      if (Date.now() - startedAt > 2500) break;
      try {
        const sitemap = await safeFetchPublicPage(sitemapUrl, { timeoutMs: 1400, maxBytes: 300000, signal });
        if (!sitemap.html) continue;
        let locations = sitemapLocations(sitemap.html, origin);
        if (/<sitemapindex\b/i.test(sitemap.html)) {
          for (const childUrl of locations.slice(0, 2)) {
            try {
              const child = await safeFetchPublicPage(childUrl, { timeoutMs: 1000, maxBytes: 300000, signal });
              locations.push(...sitemapLocations(child.html, origin));
            } catch {}
          }
        }
        for (const location of locations) {
          if (!sitemapUrls.includes(location)) sitemapUrls.push(location);
        }
      } catch {}
      if (sitemapUrls.length >= pageLimit * 3) break;
    }
    seedUrls.push(...sitemapUrls.slice(0, pageLimit - 1));
  }

  const makeCrawlerResponse = (body, url, init = {}) => {
    const response = new Response(body, init);
    const resolvedUrl = String(url || origin || '').trim();
    if (resolvedUrl) {
      Object.defineProperty(response, 'url', { value: resolvedUrl, configurable: true });
    }
    return response;
  };

  const crawler = new CheerioCrawler({
    storageBackend: new MemoryStorageBackend(),
    httpClient: {
      async sendRequest(request, options = {}) {
        const reqUrl = String(request?.url || '');
        try {
          const safeUrl = crawlableUrl(reqUrl, origin);
          if (!safeUrl) return makeCrawlerResponse('', reqUrl || origin, { status: 404 });
          const page = await safeFetchPublicPage(safeUrl, {
            timeoutMs: Math.min(4500, Math.max(1500, options.timeoutMillis || 4000)),
            maxBytes: 300000,
            signal: options.signal && signal ? AbortSignal.any([options.signal, signal]) : (options.signal || signal),
            checkRobots: true
          });
          const headers = new Headers();
          const contentType = page.headers?.['content-type'];
          if (contentType) headers.set('content-type', contentType);
          return makeCrawlerResponse(page.html || '', page.url || safeUrl, {
            status: Math.max(200, Math.min(599, page.status || 404)),
            headers
          });
        } catch (error) {
          if (options.signal?.aborted) throw error;
          return makeCrawlerResponse('', reqUrl || origin, { status: error?.status === 403 ? 403 : 404 });
        }
      }
    },
    maxConcurrency: 2,
    maxRequestsPerCrawl: batchLimit,
    maxRequestRetries: 0,
    maxCrawlDepth: 5,
    navigationTimeoutSecs: 5,
    requestHandlerTimeoutSecs: 5,
    respectRobotsTxtFile: { userAgent: 'JobhuntaDiscovery' },
    sameDomainDelaySecs: 0.2,
    async requestHandler({ $, request, enqueueLinks }) {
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
          const safeUrl = crawlableUrl(requestToEnqueue.url, origin);
          if (!safeUrl) return false;
          requestToEnqueue.url = safeUrl;
          if (!priorVisited.includes(safeUrl) && !discoveredUrls.includes(safeUrl)) discoveredUrls.push(safeUrl);
          return requestToEnqueue;
        }
      });
    },
    failedRequestHandler({ request }) {
      if (failedUrls.length < 100) failedUrls.push(request.url);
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
  const pages = [...priorPages, ...newPages.map(({ html: _html, ...page }) => page)]
    .filter(page => {
      if (!page?.url || !allPageUrls.has(page.url)) return false;
      return true;
    })
    .slice(0, pageLimit);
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
    sitemapPageCount: Number(checkpoint?.sitemapPageCount) || sitemapUrls.length,
    failedUrls: [...new Set([...(checkpoint?.failedUrls || []), ...failedUrls])].slice(0, 100),
    maxPages: pageLimit,
    capReached: visitedUrls.length >= pageLimit,
    timeLimitReached,
    durationMs: Date.now() - startedAt
  };
}
