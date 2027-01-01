export const platformDomains = {
  Shopify: 'myshopify.com',
  WooCommerce: '',
  BigCommerce: 'mybigcommerce.com',
  Wix: 'wixsite.com',
  Squarespace: 'squarespace.com',
  Webflow: 'webflow.io',
  WordPress: 'wordpress.com',
  Ghost: 'ghost.io',
  'HubSpot CMS': 'hubspotpagebuilder.com',
  Klaviyo: '',
  Mailchimp: 'mailchi.mp',
  Omnisend: '',
  Brevo: '',
  ActiveCampaign: '',
  Beehiiv: 'beehiiv.com',
  Substack: 'substack.com',
  Kit: 'kit.com',
  MailerLite: 'mailerlite.io',
  Buttondown: 'buttondown.com',
  'Etsy Shop': 'etsy.com',
  'Faire Brand': 'faire.com',
  'eBay Store': 'ebay.com'
};

export const PLATFORM_DISCOVERY_GROUPS = [
  {
    group: 'E-Commerce & Website Platforms',
    items: [
      { key: 'Shopify', label: 'Shopify Stores' },
      { key: 'WooCommerce', label: 'WooCommerce Stores' },
      { key: 'BigCommerce', label: 'BigCommerce Stores' },
      { key: 'Wix', label: 'Wix Websites' },
      { key: 'Squarespace', label: 'Squarespace Websites' },
      { key: 'Webflow', label: 'Webflow Websites' },
      { key: 'WordPress', label: 'WordPress Websites' }
    ]
  },
  {
    group: 'Email Marketing & Newsletter Platforms',
    items: [
      { key: 'Klaviyo', label: 'Klaviyo Brands & Stores' },
      { key: 'Mailchimp', label: 'Mailchimp Businesses' },
      { key: 'Omnisend', label: 'Omnisend Stores' },
      { key: 'Brevo', label: 'Brevo (Sendinblue) Businesses' },
      { key: 'ActiveCampaign', label: 'ActiveCampaign Funnels' },
      { key: 'Beehiiv', label: 'Beehiiv Newsletters' },
      { key: 'Substack', label: 'Substack Publications' },
      { key: 'Kit', label: 'Kit (ConvertKit) Creators' },
      { key: 'MailerLite', label: 'MailerLite Pages & Lists' }
    ]
  },
  {
    group: 'Marketplace Sellers (Need Own DTC Store)',
    items: [
      { key: 'Etsy Shop', label: 'Etsy Shops (site:etsy.com/shop)' },
      { key: 'Faire Brand', label: 'Faire Wholesale Brands (site:faire.com/brand)' },
      { key: 'eBay Store', label: 'eBay Stores (site:ebay.com/str)' }
    ]
  }
];

export const SOCIAL_DIRECTORY_PACKS = {
  link_in_bio: {
    key: 'link_in_bio',
    label: 'Link-in-Bio Only (Linktree, Beacons, Stan, Carrd)',
    badge: 'Link-in-Bio Storefront',
    channel: 'link_in_bio',
    sites: ['linktr.ee', 'beacons.ai', 'stan.store', 'carrd.co', 'bio.site']
  },
  booking_beauty: {
    key: 'booking_beauty',
    label: 'Booking Directories (Booksy, Fresha, Vagaro, Mindbody)',
    badge: 'Rented Booking Directory',
    channel: 'directory',
    sites: ['booksy.com', 'fresha.com', 'vagaro.com', 'mindbodyonline.com']
  },
  home_b2b: {
    key: 'home_b2b',
    label: 'Service & Agency Directories (Houzz, Thumbtack, Clutch)',
    badge: 'Directory Listing',
    channel: 'directory',
    sites: ['houzz.com/professionals', 'thumbtack.com', 'clutch.co/profile', 'designrush.com/agency']
  },
  social_pages: {
    key: 'social_pages',
    label: 'Social-First Businesses (Instagram, Facebook & TikTok)',
    badge: 'Social-Only Brand',
    channel: 'social_only',
    sites: ['instagram.com', 'facebook.com', 'tiktok.com']
  }
};

export const LAUNCH_DOMAIN_MODES = {
  both: {
    key: 'both',
    label: 'New Domains (crt.sh) + Product Launches (Combined)'
  },
  crt_sh: {
    key: 'crt_sh',
    label: 'Newly Registered Domains Only (crt.sh Live SSL Feed)'
  },
  product_launch: {
    key: 'product_launch',
    label: 'Product Hunt, Kickstarter & Indie Hackers Launches'
  }
};

export const REDDIT_SUBREDDIT_PACKS = {
  hiring: {
    key: 'hiring',
    label: 'Reddit Direct Hiring Boards (r/forhire, r/DesignJobs…)',
    kind: 'reddit',
    subreddits: ['forhire', 'DesignJobs', 'hireawriter', 'jobbit', 'shopify'],
    defaultIntent: 'hiring'
  },
  job_boards: {
    key: 'job_boards',
    label: 'Company Job Boards Hiring Now (Greenhouse, Lever, Workable…)',
    kind: 'job_boards',
    sites: ['boards.greenhouse.io', 'jobs.lever.co', 'apply.workable.com', 'jobs.ashbyhq.com', 'weworkremotely.com/remote-jobs', 'wellfound.com/company']
  },
  ad_funnels: {
    key: 'ad_funnels',
    label: 'Active Paid-Ad & Promo Landing Pages (/lp/, /offer…)',
    kind: 'ad_funnels'
  },
  smallbiz: {
    key: 'smallbiz',
    label: 'Reddit Business Owners Needing Help (r/smallbusiness…)',
    kind: 'reddit',
    subreddits: ['smallbusiness', 'entrepreneur', 'ecommerce', 'shopify'],
    defaultIntent: 'all_buyers'
  },
  marketing_seo: {
    key: 'marketing_seo',
    label: 'Reddit SEO, Website & Ads Pain Points (r/SEO, r/PPC…)',
    kind: 'reddit',
    subreddits: ['SEO', 'PPC', 'web_design', 'digital_marketing', 'socialmedia'],
    defaultIntent: 'all_buyers'
  }
};

const RENTED_OR_INTERMEDIARY_HOSTS = [
  'linktr.ee', 'beacons.ai', 'stan.store', 'carrd.co', 'bio.site', 'lnk.bio', 'taplink.cc',
  'booksy.com', 'fresha.com', 'vagaro.com', 'mindbodyonline.com', 'styleseat.com',
  'houzz.com', 'thumbtack.com', 'clutch.co', 'designrush.com', 'etsy.com', 'faire.com', 'ebay.com',
  'boards.greenhouse.io', 'greenhouse.io', 'jobs.lever.co', 'lever.co', 'apply.workable.com', 'workable.com',
  'jobs.ashbyhq.com', 'ashbyhq.com', 'weworkremotely.com', 'wellfound.com',
  'producthunt.com', 'kickstarter.com', 'indiegogo.com', 'indiehackers.com'
];

export function classifyRentedOrIntermediaryUrl(urlStr = '') {
  try {
    const u = new URL(urlStr);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    for (const h of RENTED_OR_INTERMEDIARY_HOSTS) {
      if (host === h || host.endsWith('.' + h)) {
        const isJobBoard = /(greenhouse|lever|workable|ashbyhq|weworkremotely|wellfound)/i.test(h);
        const isLaunch = /(producthunt|kickstarter|indiegogo|indiehackers)/i.test(h);
        const isLinkBio = /(linktr\.ee|beacons\.ai|stan\.store|carrd\.co|bio\.site|lnk\.bio|taplink)/i.test(h);
        const isMarketplace = /(etsy\.com|faire\.com|ebay\.com)/i.test(h);
        return {
          isIntermediary: true,
          host: h,
          kind: isJobBoard ? 'job_board' : isLaunch ? 'launch' : isLinkBio ? 'link_in_bio' : isMarketplace ? 'marketplace' : 'directory'
        };
      }
    }
  } catch {}
  return { isIntermediary: false, host: '', kind: '' };
}

const PLATFORM_FOOTPRINT_CLUES = {
  Shopify: ['"powered by Shopify"', '"add to cart"'],
  WooCommerce: ['"powered by WooCommerce"', '"wp-content/plugins/woocommerce"', '"add to cart" "woocommerce"'],
  BigCommerce: ['"powered by BigCommerce"', '"add to cart"'],
  Wix: ['"proudly created with Wix"', 'site:wixsite.com'],
  Squarespace: ['"powered by Squarespace"'],
  Webflow: ['site:webflow.io'],
  WordPress: ['"powered by WordPress"'],
  Klaviyo: ['"klaviyo" "subscribe"', '"add to cart" "klaviyo"'],
  Omnisend: ['"omnisend" "newsletter"', '"add to cart" "omnisend"'],
  Mailchimp: ['site:mailchi.mp', '"mailchimp" "subscribe"'],
  Brevo: ['site:sibforms.com', '"brevo" "newsletter"'],
  ActiveCampaign: ['site:activehosted.com', '"activecampaign" "subscribe"'],
  Beehiiv: ['site:beehiiv.com', '"beehiiv" newsletter'],
  Substack: ['site:substack.com', '"substack" newsletter'],
  Kit: ['site:ck.page', 'site:kit.com', '"convertkit" newsletter'],
  MailerLite: ['site:mailerlite.io', '"mailerlite" newsletter'],
  'Etsy Shop': ['site:etsy.com/shop "sales"'],
  'Faire Brand': ['site:faire.com/brand'],
  'eBay Store': ['site:ebay.com/str']
};

export function searchList(value, limit) {
  const unique = new Map();
  for (const entry of String(value || '').split(/[,\n]+/)) {
    const clean = entry.trim();
    if (clean && !unique.has(clean.toLowerCase())) unique.set(clean.toLowerCase(), clean);
  }
  return [...unique.values()].slice(0, limit);
}

export function googleQueries(term, location, platform, mode) {
  const quote = value => '"' + value.replaceAll('"', '').trim() + '"';
  const base = [quote(term), location && quote(location)].filter(Boolean).join(' ');
  const domain = Object.hasOwn(platformDomains, platform) ? platformDomains[platform] : '';
  const suffix = ' -jobs -vacancies';
  if (mode !== true && mode !== 'online' && mode !== 'both') return [base + suffix];
  const clue = ['Beehiiv', 'Ghost', 'Substack', 'Kit', 'MailerLite', 'Buttondown', 'Mailchimp'].includes(platform) ? 'newsletter' :
    ['Shopify', 'WooCommerce', 'BigCommerce', ''].includes(platform) ? '"add to cart"' : quote(platform);
  const domains = platform === 'Kit' ? ['kit.com', 'ck.page'] : domain ? [domain] : [];
  return [
    ...(mode === 'both' ? [base + suffix] : []),
    ...domains.map(host => 'site:' + host + ' ' + base + suffix),
    base + ' ' + clue + suffix
  ];
}

export function platformFootprintQueries(term, location = '', platform = 'Shopify') {
  if (platform === 'Etsy Shop') {
    const loc = location && !/^(online|global|worldwide|remote|any)$/i.test(location) ? ` "${location}"` : '';
    return [`site:etsy.com/shop "${term}"${loc}`, `site:etsy.com/shop ${term} handmade${loc}`];
  }
  if (platform === 'Faire Brand') {
    const loc = location && !/^(online|global|worldwide|remote|any)$/i.test(location) ? ` "${location}"` : '';
    return [`site:faire.com/brand "${term}"${loc}`, `site:faire.com "${term}" wholesale${loc}`];
  }
  if (platform === 'eBay Store') {
    const loc = location && !/^(online|global|worldwide|remote|any)$/i.test(location) ? ` "${location}"` : '';
    return [`site:ebay.com/str "${term}"${loc}`];
  }
  const quote = value => '"' + String(value || '').replaceAll('"', '').trim() + '"';
  const cleanLoc = String(location || '').trim();
  const useLoc = cleanLoc && !/^(online|global|worldwide|remote|any)$/i.test(cleanLoc);
  const base = [quote(term), useLoc && quote(cleanLoc)].filter(Boolean).join(' ');
  const suffix = ' -jobs -vacancies -reddit -pinterest';
  const baseQueries = googleQueries(term, useLoc ? cleanLoc : '', platform, 'online');
  const extraClues = (PLATFORM_FOOTPRINT_CLUES[platform] || []).map(clue =>
    clue.startsWith('site:') ? `${clue} ${base}${suffix}` : `${base} ${clue}${suffix}`
  );
  return [...new Set([...baseQueries, ...extraClues])].slice(0, 5);
}

export function publicWebsite(value) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

export function businessKeys(item, online) {
  const normal = value => String(value || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const host = websiteIdentity(publicWebsite(item.website));
  const address = normal(item.address);
  const name = normal(item.name);
  const city = normal(item.city);
  const phone = String(item.phone || '').replace(/\D/g, '');
  return [
    item.id && 'id:' + item.id,
    online && host && 'domain:' + host,
    address && city && name && 'address:' + city + ':' + address + ':' + name,
    address && city && phone.length >= 7 && 'phone:' + city + ':' + address + ':' + phone
  ].filter(Boolean);
}

export function websiteIdentity(url) {
  if (!url) return '';
  const host = url.hostname.replace(/^www\./, '');
  const segments = url.pathname.split('/').filter(Boolean);
  if (host === 'mailchi.mp' && segments.length) return host + '/' + segments.slice(0, 2).join('/');
  if (host === 'substack.com' && segments[0]?.startsWith('@')) return host + '/' + segments[0];
  if (host === 'reddit.com' && segments.length >= 4) return host + '/' + segments.slice(0, 4).join('/');
  if (['linktr.ee', 'beacons.ai', 'stan.store', 'bio.site', 'boards.greenhouse.io', 'jobs.lever.co', 'apply.workable.com', 'jobs.ashbyhq.com'].includes(host) && segments.length) {
    return host + '/' + segments[0];
  }
  if (['etsy.com', 'faire.com', 'ebay.com', 'booksy.com', 'fresha.com', 'vagaro.com', 'clutch.co', 'houzz.com', 'producthunt.com', 'kickstarter.com'].includes(host) && segments.length >= 2) {
    return host + '/' + segments.slice(0, 2).join('/');
  }
  return host;
}

const SHARED_PLATFORM_DOMAINS = new Set([
  'myshopify.com', 'mybigcommerce.com', 'wixsite.com', 'squarespace.com',
  'wordpress.com', 'beehiiv.com', 'substack.com', 'ghost.io', 'kit.com', 'ck.page',
  'mailchi.mp', 'eepurl.com', 'mailerlite.io', 'subscribepage.io', 'subscribepage.com',
  'sibforms.com', 'aweber.page', 'gr8.com', 'grwebsite.com', 'activehosted.com',
  'constantcontactpages.com', 'hubspotpagebuilder.com', 'hs-sites.com',
  'systeme.io', 'lpages.co', 'leadpages.co', 'leadpages.net', 'unbouncepages.com',
  'pagedemo.co', 'clickfunnels.com', 'myclickfunnels.com', 'webflow.io',
  'carrd.co', 'framer.website', 'framer.ai', 'buttondown.com',
  'linktr.ee', 'beacons.ai', 'stan.store', 'bio.site', 'lnk.bio', 'taplink.cc',
  'etsy.com', 'faire.com', 'ebay.com', 'booksy.com', 'fresha.com', 'vagaro.com',
  'mindbodyonline.com', 'styleseat.com', 'houzz.com', 'thumbtack.com', 'clutch.co',
  'designrush.com', 'greenhouse.io', 'lever.co', 'workable.com', 'ashbyhq.com',
  'weworkremotely.com', 'wellfound.com', 'producthunt.com', 'kickstarter.com',
  'indiegogo.com', 'indiehackers.com', 'reddit.com', 'instagram.com', 'facebook.com',
  'tiktok.com', 'linkedin.com'
]);

const MULTI_PART_PUBLIC_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'net.uk',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au',
  'co.nz', 'org.nz', 'net.nz',
  'co.za', 'org.za', 'net.za',
  'com.br', 'net.br', 'org.br',
  'co.jp', 'ne.jp', 'or.jp',
  'co.in', 'net.in', 'org.in',
  'com.mx', 'com.ng', 'com.sg', 'co.il', 'com.tr', 'com.ar', 'com.co', 'com.ph', 'com.my', 'com.hk', 'co.kr', 'com.tw'
]);

const LANDING_PAGE_PATH_RE = /(?:^|\/)(?:lp|l|landing|offer|offers|promo|funnel|webinar|book|booking|demo|free-[a-z0-9-]+|squeeze|waitlist|optin|opt-in|register|registration|signup|sign-up|checkout|get-started|quote|free-quote|consultation|newsletter|subscribe)(?:\/|$)/i;
const TRACKING_QUERY_RE = /^(?:utm_[a-z]+|fbclid|gclid|msclkid|mc_[ce]id|ref)$/i;

export function getRootDomain(hostname = '') {
  const clean = String(hostname || '').toLowerCase().trim().replace(/\.$/, '').replace(/^www\./, '');
  if (!clean) return '';
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(clean) || clean.includes(':') || !clean.includes('.')) {
    return clean;
  }
  const parts = clean.split('.').filter(Boolean);
  if (parts.length <= 2) return clean;
  const lastTwo = parts.slice(-2).join('.');
  if (MULTI_PART_PUBLIC_SUFFIXES.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return lastTwo;
}

function matchSharedPlatformHost(rootDomain = '', bareHost = '') {
  if (SHARED_PLATFORM_DOMAINS.has(bareHost)) return bareHost;
  if (SHARED_PLATFORM_DOMAINS.has(rootDomain)) return rootDomain;
  for (const host of SHARED_PLATFORM_DOMAINS) {
    if (bareHost.endsWith('.' + host)) return host;
  }
  return '';
}

/**
 * Resolves a discovered webpage URL (homepage, deep path, landing page, subdomain, or
 * rented/marketplace listing) back to its tracked main webpage and registrable root domain.
 * Example: https://www.etsy.com/shop/CoinsForAnythingET -> mainWebpage: https://www.etsy.com
 * Example: https://lp.acme.co.uk/offer -> mainWebpage: https://acme.co.uk
 */
export function resolveMainWebpage(rawUrl = '') {
  const url = publicWebsite(rawUrl);
  if (!url) return null;

  const fullHost = url.hostname.toLowerCase().replace(/\.$/, '');
  const bareHost = fullHost.replace(/^www\./, '');
  const rootDomain = getRootDomain(bareHost);
  const isSubdomain = Boolean(rootDomain && bareHost !== rootDomain);
  const hasMeaningfulPath = url.pathname && url.pathname !== '/' && url.pathname.replace(/\/+$/, '') !== '';
  const hasTrackingParam = [...url.searchParams.keys()].some(key => TRACKING_QUERY_RE.test(key));
  const hasNonTrackingParam = [...url.searchParams.keys()].some(key => !TRACKING_QUERY_RE.test(key));
  const isDeepPage = Boolean(hasMeaningfulPath || hasNonTrackingParam);
  const isLandingPage = Boolean(
    LANDING_PAGE_PATH_RE.test(url.pathname)
    || hasTrackingParam
    || (isSubdomain && /^(?:lp|go|get|offer|promo|info|try|start|landing|pages|join|book|demo)\./i.test(bareHost))
  );

  const intermediary = classifyRentedOrIntermediaryUrl(url.href);
  const sharedHost = matchSharedPlatformHost(rootDomain, bareHost);
  const isSharedPlatform = Boolean(sharedHost || intermediary.isIntermediary);
  const mainHost = isSubdomain ? rootDomain : fullHost;
  const portSegment = url.port ? `:${url.port}` : '';
  const mainWebpage = `${url.protocol}//${mainHost}${portSegment}`;
  const pageOrigin = url.origin;
  const identity = websiteIdentity(url);
  const tenantHome = isSharedPlatform
    ? (isSubdomain ? pageOrigin : (identity.includes('/') ? `${pageOrigin}/${identity.split('/').slice(1).join('/')}` : mainWebpage))
    : mainWebpage;

  let relation = 'homepage';
  let label = 'Main site';
  if (isSharedPlatform && isSubdomain) {
    relation = 'platform_subdomain';
    label = 'Platform subdomain';
  } else if (isSharedPlatform && isDeepPage) {
    relation = 'platform_page';
    label = intermediary.kind === 'marketplace'
      ? 'Marketplace page'
      : intermediary.kind === 'link_in_bio'
        ? 'Link-in-bio page'
        : intermediary.kind === 'job_board'
          ? 'Job board page'
          : intermediary.kind === 'launch'
            ? 'Launch page'
            : intermediary.kind === 'directory'
              ? 'Directory page'
              : 'Platform page';
  } else if (isSubdomain) {
    relation = 'subdomain';
    label = isLandingPage ? 'Landing subdomain' : 'Subdomain';
  } else if (isLandingPage) {
    relation = 'landing_page';
    label = 'Landing page';
  } else if (isDeepPage) {
    relation = 'deep_page';
    label = 'Deep page';
  }

  return {
    discoveredUrl: url.href,
    pageOrigin,
    rootDomain,
    mainWebpage,
    tenantHome,
    relation,
    isDeepPage,
    isLandingPage,
    isSubdomain,
    isSharedPlatform,
    isIntermediary: intermediary.isIntermediary,
    platformKind: intermediary.kind || '',
    identity,
    label
  };
}

/**
 * Canonical domain resolution utility for discovery & crawling.
 * Extracts the root domain from subdomains, landing pages, or deep paths
 * (e.g. store.myshopify.com -> myshopify.com, www.etsy.com/shop/... -> etsy.com,
 * lp.acme.co.uk/offer -> acme.co.uk) and builds a structured breadcrumb trail.
 */
export function resolveCanonicalDomain(rawUrl = '') {
  const hierarchy = resolveMainWebpage(rawUrl);
  if (!hierarchy) return null;
  const canonicalDomainUrl = hierarchy.mainWebpage;
  const shortDiscovered = hierarchy.discoveredUrl
    .replace(/^https?:\/\/(?:www\.)?/i, '')
    .replace(/\/+$/, '');
  const shortRoot = hierarchy.rootDomain;
  const shortTenant = hierarchy.tenantHome
    .replace(/^https?:\/\/(?:www\.)?/i, '')
    .replace(/\/+$/, '');

  const norm = value => String(value || '').replace(/\/+$/, '').toLowerCase();
  const breadcrumb = [
    { label: shortRoot, href: canonicalDomainUrl, kind: 'root', title: canonicalDomainUrl }
  ];

  if (
    hierarchy.isSharedPlatform
    && hierarchy.isSubdomain
    && norm(hierarchy.tenantHome) !== norm(canonicalDomainUrl)
    && norm(hierarchy.tenantHome) !== norm(hierarchy.discoveredUrl)
  ) {
    breadcrumb.push({ label: shortTenant, href: hierarchy.tenantHome, kind: 'tenant', title: hierarchy.tenantHome });
  }
  if (norm(hierarchy.discoveredUrl) !== norm(canonicalDomainUrl)) {
    const pageLabel = shortDiscovered.length > 48
      ? `${shortDiscovered.slice(0, 46)}…`
      : shortDiscovered;
    breadcrumb.push({
      label: pageLabel,
      href: hierarchy.discoveredUrl,
      kind: 'page',
      title: hierarchy.discoveredUrl
    });
  }

  return {
    ...hierarchy,
    canonicalDomainUrl,
    shortRoot,
    shortDiscovered,
    breadcrumb
  };
}

/**
 * Attaches main-webpage tracking metadata to a discovered business record without
 * overwriting a tenant/shop URL on shared platforms (e.g. Etsy shops).
 */
export function attachWebsiteHierarchy(item = {}) {
  const sourceUrl = item?.discoveredUrl || item?.source || item?.website || '';
  const fallbackUrl = item?.website || item?.source || '';
  const hierarchy = resolveCanonicalDomain(sourceUrl) || resolveCanonicalDomain(fallbackUrl);
  if (!hierarchy) return item;
  return {
    ...item,
    discoveredUrl: item.discoveredUrl || hierarchy.discoveredUrl,
    mainWebpage: hierarchy.canonicalDomainUrl,
    canonicalDomainUrl: hierarchy.canonicalDomainUrl,
    rootDomain: hierarchy.rootDomain,
    pageRelation: hierarchy.relation,
    websiteHierarchy: hierarchy
  };
}

const LANDING_PAGE_BUILDER_HOSTS = [
  'unbouncepages.com', 'leadpages.co', 'leadpages.net', 'lpages.co', 'pagedemo.co',
  'clickfunnels.com', 'myclickfunnels.com', 'systeme.io', 'mailchi.mp', 'eepurl.com',
  'subscribepage.io', 'subscribepage.com', 'mailerlite.io', 'sibforms.com',
  'aweber.page', 'gr8.com', 'grwebsite.com', 'activehosted.com',
  'constantcontactpages.com', 'hubspotpagebuilder.com', 'hs-sites.com',
  'webflow.io', 'framer.website', 'framer.ai', 'notion.site'
];

const NON_MAIN_SITE_OUTBOUND_RE = /(?:facebook\.com|instagram\.com|twitter\.com|x\.com|linkedin\.com|tiktok\.com|youtube\.com|youtu\.be|pinterest\.com|wa\.me|whatsapp\.com|t\.me|calendly\.com|acuityscheduling\.com|paypal\.com|venmo\.com|cash\.app|stripe\.com|apple\.com|play\.google\.com|spotify\.com|amazon\.com|goo\.gl|maps\.google\.|google\.com|gstatic\.com|googleapis\.com|cloudflare\.com|w3\.org|schema\.org|bit\.ly|tinyurl\.com|trustpilot\.com|yelp\.com)/i;
const MAIN_SITE_LABEL_RE = /\b(?:official\s+site|main\s+site|full\s+site|visit\s+(?:our\s+)?(?:site|website|store)|website|our\s+site|home(?:page)?|shop(?:\s+now)?|online\s+store|storefront|browse\s+catalog|learn\s+more)\b/i;
const NON_MAIN_PATH_RE = /\/(?:privacy|terms|cookies?|legal|gdpr|unsubscribe|opt[-_]?out|login|signin|signup|register|policy)\b/i;

export function isLandingPageBuilderHost(urlStr = '') {
  try {
    const u = new URL(urlStr);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    for (const h of LANDING_PAGE_BUILDER_HOSTS) {
      if (host === h || host.endsWith('.' + h)) {
        return { isLandingBuilder: true, host: h };
      }
    }
  } catch {}
  return { isLandingBuilder: false, host: '' };
}

export const HOSTED_FUNNEL_NEWSLETTER_DOMAINS = Object.freeze([
  ...new Set([
    ...LANDING_PAGE_BUILDER_HOSTS,
    'ck.page', 'kit.com', 'beehiiv.com', 'substack.com', 'ghost.io',
    'buttondown.com', 'carrd.co'
  ])
]);

const GENERIC_TENANT_SLUGS = new Set([
  'www', 'app', 'api', 'blog', 'mail', 'email', 'pages', 'page', 'info',
  'login', 'signin', 'signup', 'go', 'get', 'try', 'lp', 'promo', 'offer',
  'offers', 'support', 'help', 'docs', 'status', 'admin', 'cdn', 'static',
  'newsletter', 'news', 'shop', 'store', 'my', 'account', 'join', 'start',
  'home', 'main', 'web', 'site', 'sites', 'link', 'links'
]);

const PLATFORM_SLUG_LABELS = {
  'lpages.co': 'Leadpages',
  'leadpages.co': 'Leadpages',
  'leadpages.net': 'Leadpages',
  'unbouncepages.com': 'Unbounce',
  'pagedemo.co': 'Unbounce',
  'clickfunnels.com': 'ClickFunnels',
  'myclickfunnels.com': 'ClickFunnels',
  'systeme.io': 'Systeme.io',
  'mailchi.mp': 'Mailchimp',
  'eepurl.com': 'Mailchimp',
  'mailerlite.io': 'MailerLite',
  'subscribepage.io': 'MailerLite',
  'subscribepage.com': 'MailerLite',
  'ck.page': 'Kit',
  'kit.com': 'Kit',
  'beehiiv.com': 'Beehiiv',
  'substack.com': 'Substack',
  'ghost.io': 'Ghost',
  'buttondown.com': 'Buttondown',
  'sibforms.com': 'Brevo',
  'aweber.page': 'AWeber',
  'gr8.com': 'GetResponse',
  'grwebsite.com': 'GetResponse',
  'activehosted.com': 'ActiveCampaign',
  'constantcontactpages.com': 'Constant Contact',
  'hubspotpagebuilder.com': 'HubSpot',
  'hs-sites.com': 'HubSpot',
  'webflow.io': 'Webflow',
  'framer.website': 'Framer',
  'framer.ai': 'Framer',
  'carrd.co': 'Carrd',
  'notion.site': 'Notion'
};

export function extractHostedTenantSlug(urlStr = '', matchedHost = '') {
  try {
    const u = new URL(urlStr);
    const bareHost = u.hostname.toLowerCase().replace(/^www\./, '');
    const platformHost = matchedHost || HOSTED_FUNNEL_NEWSLETTER_DOMAINS.find(h => bareHost === h || bareHost.endsWith('.' + h)) || '';
    if (!platformHost) return '';
    if (bareHost !== platformHost && bareHost.endsWith('.' + platformHost)) {
      const subPrefix = bareHost.slice(0, -(platformHost.length + 1));
      const parts = subPrefix.split('.').filter(Boolean);
      for (let i = parts.length - 1; i >= 0; i--) {
        const candidate = parts[i].toLowerCase().replace(/[^a-z0-9-]/g, '');
        if (candidate.length >= 4 && !GENERIC_TENANT_SLUGS.has(candidate)) {
          return candidate;
        }
      }
      return '';
    }
    const segs = u.pathname.split('/').filter(Boolean);
    for (const rawSeg of segs.slice(0, 2)) {
      const clean = rawSeg.replace(/^@/, '').toLowerCase().replace(/[^a-z0-9-]/g, '');
      if (clean.length >= 4 && !GENERIC_TENANT_SLUGS.has(clean)) {
        return clean;
      }
    }
  } catch {}
  return '';
}

export function isHostedFunnelOrNewsletterUrl(urlStr = '') {
  try {
    const u = new URL(urlStr);
    const bareHost = u.hostname.toLowerCase().replace(/^www\./, '');
    for (const h of HOSTED_FUNNEL_NEWSLETTER_DOMAINS) {
      if (bareHost === h || bareHost.endsWith('.' + h)) {
        const isNewsletter = /^(?:beehiiv\.com|substack\.com|ghost\.io|buttondown\.com|kit\.com|ck\.page|mailchi\.mp|eepurl\.com|mailerlite\.io|subscribepage\.(?:io|com)|sibforms\.com|aweber\.page|gr8\.com|grwebsite\.com|activehosted\.com|constantcontactpages\.com)$/i.test(h);
        const tenantSlug = extractHostedTenantSlug(urlStr, h);
        return {
          isHostedFunnel: true,
          host: h,
          platformName: PLATFORM_SLUG_LABELS[h] || h,
          kind: isNewsletter ? 'hosted_newsletter' : 'hosted_landing_page',
          tenantSlug
        };
      }
    }
  } catch {}
  return { isHostedFunnel: false, host: '', platformName: '', kind: '', tenantSlug: '' };
}

function decodeBasicEntities(value = '') {
  return String(value || '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function tokenizeBrandText(value = '') {
  const stop = new Set(['the', 'and', 'for', 'with', 'inc', 'llc', 'ltd', 'co', 'com', 'www', 'shop', 'store', 'official', 'site', 'home', 'page', 'linktree', 'beacons', 'stan', 'offer', 'promo', 'landing']);
  return [...new Set(
    String(value || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .split(/\s+/)
      .filter(token => token.length >= 3 && !stop.has(token))
  )];
}

/**
 * Ranks outbound links and canonical/og:url signals from a landing page, funnel page,
 * or link-in-bio page to identify the business's real standalone main website.
 */
// A reachable outbound page is not sufficient proof of business identity.
// Prefer an already verified homepage, not an inferred or merely suggested URL.
export function confirmedAuditWebsite(lead = {}) {
  const validRoot = value => {
    const url=publicWebsite(String(value||''));
    if(!url)return '';
    const info=resolveMainWebpage(url.href);
    if(!info||info.isLandingPage||info.isDeepPage||classifyRentedOrIntermediaryUrl(url.href).isIntermediary||isLandingPageBuilderHost(url.href).isLandingBuilder)return '';
    return url.href;
  };
  const resolved=lead.mainWebsiteResolution;
  if(resolved?.status==='verified'&&validRoot(resolved.toUrl))return validRoot(resolved.toUrl);
  if(lead.channelMeta?.hasStandaloneSite===true&&validRoot(lead.channelMeta.resolvedStandaloneWebsite))return validRoot(lead.channelMeta.resolvedStandaloneWebsite);
  if(lead.channelResolution?.hasStandaloneSite===true&&validRoot(lead.channelResolution.resolvedStandaloneWebsite))return validRoot(lead.channelResolution.resolvedStandaloneWebsite);
  if(lead.parentHomepageInspected===true){
    const src=resolveMainWebpage(lead.discoveredUrl||lead.website||'');
    const root=validRoot(lead.mainWebpage);
    if(root&&!src?.isSharedPlatform&&src?.rootDomain===resolveMainWebpage(root)?.rootDomain)return root;
  }
  return '';
}
export function selectAuditWebsite(lead={},requested='') {
  const target=String(requested||lead.website||'').trim();
  const norm=v=>publicWebsite(String(v||''))?.href.replace(/\/$/,'')||'';
  const known=[lead.website,lead.discoveredUrl,lead.hostedLandingPageUrl,lead.mainWebsiteResolution?.fromUrl,lead.channelMeta?.listingUrl];
  // Respect an explicitly corrected URL, but don't use the stored campaign when a verified site exists.
  if(target&&!known.some(v=>norm(v)===norm(target)))return target;
  return confirmedAuditWebsite(lead)||target;
}

export function credibleBusinessHomepage({ sourceUrl, destinationUrl, businessName = '', title = '', reasons = [] } = {}) {
  const source = publicWebsite(sourceUrl);
  const target = publicWebsite(destinationUrl);
  if (!source || !target || classifyRentedOrIntermediaryUrl(target.href).isIntermediary || isLandingPageBuilderHost(target.href).isLandingBuilder) return false;
  const dest = resolveMainWebpage(target.href);
  if (!dest || dest.isLandingPage || dest.isDeepPage) return false;
  const sourceInfo = resolveMainWebpage(source.href);
  if (!sourceInfo?.isSharedPlatform && !dest.isSharedPlatform && sourceInfo?.rootDomain === dest.rootDomain && target.hostname.replace(/^www\./,'')===dest.rootDomain) return true;
  const normalize = value => String(value || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'');
  const omit = new Set(['the','inc','llc','ltd','limited','company','co','corporation','group','services','business']);
  const words = String(businessName || '').toLowerCase().match(/[a-z0-9]+/g)?.filter(w=>w.length>=3&&!omit.has(w)) || [];
  const brand = words.join('');
  const hostname = normalize(target.hostname.replace(/^www\./,'').split('.')[0]);
  const pageName = normalize(title);
  const brandMatches = brand.length >= 5 && (hostname.includes(brand) || pageName.includes(brand));
  const explicit = reasons.some(r=>['canonical_link','og_url','website_cta_label','header_nav_footer_or_logo','http_redirect'].includes(r));
  return Boolean(brandMatches && explicit);
}

export function rankMainWebsiteCandidates(html = '', sourceUrl = '', options = {}) {
  const source = publicWebsite(sourceUrl);
  if (!source || !html) return { candidates: [], bestCandidate: null };

  const sourceBare = source.hostname.toLowerCase().replace(/^www\./, '');
  const sourceRoot = getRootDomain(sourceBare);
  const brandTokens = tokenizeBrandText(
    `${options.businessName || ''} ${source.pathname.replace(/\//g, ' ')} ${sourceBare.split('.')[0] || ''}`
  );
  const byOrigin = new Map();

  const isDisqualified = urlObj => {
    const bare = urlObj.hostname.toLowerCase().replace(/^www\./, '');
    if (!['http:', 'https:'].includes(urlObj.protocol) || urlObj.username || urlObj.password) return true;
    if (bare === sourceBare) return true;
    if (NON_MAIN_SITE_OUTBOUND_RE.test(bare)) return true;
    if (classifyRentedOrIntermediaryUrl(urlObj.href).isIntermediary) return true;
    if (isLandingPageBuilderHost(urlObj.href).isLandingBuilder) return true;
    if (typeof options.isNoiseHost === 'function' && options.isNoiseHost(bare)) return true;
    return false;
  };

  const addSignal = (rawHref, points, reason, anchorText = '') => {
    let urlObj;
    try {
      urlObj = new URL(decodeBasicEntities(rawHref), source.href);
    } catch {
      return;
    }
    if (isDisqualified(urlObj)) return;
    const bare = urlObj.hostname.toLowerCase().replace(/^www\./, '');
    const root = getRootDomain(bare);
    const originKey = urlObj.origin.toLowerCase();
    const entry = byOrigin.get(originKey) || {
      url: urlObj.origin,
      origin: urlObj.origin,
      hostname: bare,
      rootDomain: root,
      score: 0,
      reasons: [],
      anchorText: ''
    };
    entry.score += points;
    if (reason && !entry.reasons.includes(reason)) entry.reasons.push(reason);
    if (anchorText && !entry.anchorText) entry.anchorText = anchorText.slice(0, 80);
    byOrigin.set(originKey, entry);
  };

  // 1. Canonical & og:url signals pointing to an external standalone domain
  const canonicalMatch = html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i)
    || html.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["']/i);
  if (canonicalMatch?.[1]) addSignal(canonicalMatch[1], 45, 'canonical_link');

  const ogUrlMatch = html.match(/<meta[^>]+property=["']og:url["'][^>]+content=["']([^"']+)["']/i)
    || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:url["']/i);
  if (ogUrlMatch?.[1]) addSignal(ogUrlMatch[1], 35, 'og_url');

  // 2. Track structural regions (header / nav / footer) for main-site link weighting
  const chromeRegions = [
    ...(html.match(/<(?:header|nav|footer)\b[^>]*>[\s\S]*?<\/(?:header|nav|footer)\s*>/gi) || [])
  ].join('\n');
  const chromeHrefs = new Set();
  for (const m of chromeRegions.matchAll(/href\s*=\s*["']([^"']+)["']/gi)) {
    try { chromeHrefs.add(new URL(decodeBasicEntities(m[1]), source.href).origin.toLowerCase()); } catch {}
  }

  // 3. Score outbound anchor tags
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attrs = m[1] || '';
    const inner = m[2] || '';
    const hrefMatch = attrs.match(/\bhref\s*=\s*["'](https?:\/\/[^"'#\s]+)["']/i);
    if (!hrefMatch?.[1]) continue;
    let urlObj;
    try { urlObj = new URL(decodeBasicEntities(hrefMatch[1])); } catch { continue; }
    if (isDisqualified(urlObj)) continue;

    const bare = urlObj.hostname.toLowerCase().replace(/^www\./, '');
    const root = getRootDomain(bare);
    const aria = attrs.match(/\baria-label\s*=\s*["']([^"']+)["']/i)?.[1] || '';
    const text = decodeBasicEntities(inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    const labelText = `${text} ${aria}`.trim();

    let pts = 10;
    const reasons = ['outbound_link'];
    if (root && sourceRoot && root === sourceRoot) {
      pts += 30;
      reasons.push('same_root_domain');
    }
    if (MAIN_SITE_LABEL_RE.test(labelText)) {
      pts += 25;
      reasons.push('website_cta_label');
    }
    if (chromeHrefs.has(urlObj.origin.toLowerCase()) || /<img\b[^>]*alt=["'][^"']*logo/i.test(inner)) {
      pts += 20;
      reasons.push('header_nav_footer_or_logo');
    }
    const cleanPath = urlObj.pathname.replace(/\/+$/, '');
    if (!cleanPath || cleanPath === '') {
      pts += 10;
      reasons.push('root_homepage_url');
    }
    if (NON_MAIN_PATH_RE.test(urlObj.pathname) || /\b(?:privacy|terms|cookie|unsubscribe)\b/i.test(labelText)) {
      pts -= 30;
      reasons.push('legal_or_utility_penalty');
    }
    const hostTokens = tokenizeBrandText(bare.replace(/\./g, ' '));
    const overlap = brandTokens.filter(tok => hostTokens.some(ht => ht.includes(tok) || tok.includes(ht)));
    if (overlap.length) {
      pts += Math.min(30, overlap.length * 15);
      reasons.push('brand_name_match');
    }

    const originKey = urlObj.origin.toLowerCase();
    const existing = byOrigin.get(originKey);
    if (!existing) {
      byOrigin.set(originKey, {
        url: urlObj.origin,
        origin: urlObj.origin,
        hostname: bare,
        rootDomain: root,
        score: pts,
        reasons,
        anchorText: labelText.slice(0, 80)
      });
    } else if (pts > existing.score) {
      existing.score = Math.max(existing.score, pts);
      existing.reasons = [...new Set([...existing.reasons, ...reasons])];
      if (labelText && !existing.anchorText) existing.anchorText = labelText.slice(0, 80);
    } else {
      existing.reasons = [...new Set([...existing.reasons, ...reasons])];
    }
  }

  const candidates = [...byOrigin.values()]
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || a.hostname.length - b.hostname.length)
    .slice(0, 8);

  return {
    candidates,
    bestCandidate: candidates[0] || null
  };
}
