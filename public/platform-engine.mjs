/**
 * Multi-Platform Website, Ecommerce, Newsletter, Email CRM & Funnel Discovery Engine
 * Shared ESM module used by both server.mjs (discovery, verification, scoring) and public/app.js (UI metadata & filtering).
 */

export const PLATFORM_CATEGORIES = {
  ecommerce: 'Ecommerce Platform',
  newsletter: 'Newsletter & Publishing',
  email_crm: 'Email Marketing & CRM',
  landing_funnel: 'Landing Page & Funnel Builder'
};

/**
 * Extensible Platform Intelligence Registry.
 * Adding a new platform only requires appending an entry here — no core engine rewrites needed.
 */
export const PLATFORM_REGISTRY = [
  // ==================== A. ECOMMERCE PLATFORMS ====================
  {
    id: 'shopify',
    name: 'Shopify',
    category: 'ecommerce',
    hostedDomains: ['myshopify.com'],
    urlPatterns: [/\/collections\//i, /\/products\//i, /\/cart(?:\?|$)/i],
    queryTemplates: [
      'site:myshopify.com {industry} {location}',
      '"powered by Shopify" {industry} {location}',
      'inurl:collections {industry} {location} "add to cart"'
    ],
    htmlFingerprints: [/Shopify\.shop\s*=/i, /Shopify\.theme\s*=/i, /shopify-section-/i, /shopify-payment-button/i],
    jsFingerprints: [/cdn\.shopify\.com\/s\/files/i, /cdn\.shopify\.com\/shopifycloud/i, /window\.Shopify/i],
    cdnFingerprints: [/cdn\.shopify\.com/i, /shopifycdn\.net/i],
    formActionFingerprints: [/\/cart\/add/i, /checkout\.shopify\.com/i],
    metaFingerprints: [/<meta[^>]+name=["']shopify-digital-wallet["']/i, /<meta[^>]+name=["']shopify-checkout-api-token["']/i],
    trackingFingerprints: [/monorail-edge\.shopifysvc\.com/i, /trekkie\.storefront/i],
    textMentionPattern: /\bshopify\b/i,
    defaultHostRole: 'hosted_website'
  },
  {
    id: 'woocommerce',
    name: 'WooCommerce',
    category: 'ecommerce',
    hostedDomains: [],
    urlPatterns: [/\/product-category\//i, /\/shop\/?$/i, /\?add-to-cart=/i],
    queryTemplates: [
      '"wp-content/plugins/woocommerce" {industry} {location}',
      '"powered by WooCommerce" {industry} {location}',
      'inurl:product-category {industry} {location} "add to cart"'
    ],
    htmlFingerprints: [/class=["'][^"']*woocommerce\b/i, /wc-block-components/i, /woocommerce-page/i],
    jsFingerprints: [/wp-content\/plugins\/woocommerce/i, /wc-add-to-cart/i, /wc-ajax=/i],
    cdnFingerprints: [/wp-content\/plugins\/woocommerce\/assets/i],
    formActionFingerprints: [/\?wc-ajax=/i, /add-to-cart=\d+/i],
    metaFingerprints: [/<meta[^>]+name=["']generator["'][^>]+WooCommerce/i],
    trackingFingerprints: [/woocommerce_params/i],
    textMentionPattern: /\bwoocommerce\b/i,
    defaultHostRole: 'hosted_website'
  },
  {
    id: 'bigcommerce',
    name: 'BigCommerce',
    category: 'ecommerce',
    hostedDomains: ['mybigcommerce.com'],
    urlPatterns: [/\/cart\.php/i],
    queryTemplates: [
      'site:mybigcommerce.com {industry} {location}',
      '"powered by BigCommerce" {industry} {location}'
    ],
    htmlFingerprints: [/stencil-utils/i, /data-content-region/i, /bigcommerce-stencil/i],
    jsFingerprints: [/cdn\d*\.bigcommerce\.com/i, /stencil-utils/i],
    cdnFingerprints: [/cdn\d*\.bigcommerce\.com/i],
    formActionFingerprints: [/\/cart\.php\?action=add/i],
    metaFingerprints: [/<meta[^>]+content=["']BigCommerce["']/i],
    trackingFingerprints: [/bigcommerce\.com\/s-/i],
    textMentionPattern: /\bbigcommerce\b/i,
    defaultHostRole: 'hosted_website'
  },
  {
    id: 'wix_ecommerce',
    name: 'Wix Ecommerce',
    category: 'ecommerce',
    hostedDomains: ['wixsite.com'],
    urlPatterns: [/\/product-page\//i, /\/shop\b/i],
    queryTemplates: [
      'site:wixsite.com {industry} {location}',
      '"proudly created with Wix" {industry} {location}',
      'inurl:product-page "wixstatic" {industry} {location}'
    ],
    htmlFingerprints: [/wix-thunderbolt/i, /data-hook=["']product-item/i, /wix-stores/i, /wixui-button/i],
    jsFingerprints: [/static\.parastorage\.com/i, /static\.wixstatic\.com/i, /wix-stores-ooi/i],
    cdnFingerprints: [/static\.wixstatic\.com/i, /static\.parastorage\.com/i],
    formActionFingerprints: [/wixstores/i, /_api\/wix-ecommerce/i],
    metaFingerprints: [/<meta[^>]+name=["']generator["'][^>]+Wix\.com/i],
    trackingFingerprints: [/frog\.wix\.com/i],
    textMentionPattern: /\bwix\b/i,
    defaultHostRole: 'hosted_website'
  },
  {
    id: 'squarespace_commerce',
    name: 'Squarespace Commerce',
    category: 'ecommerce',
    hostedDomains: ['squarespace.com'],
    urlPatterns: [/\/shop\/p\//i, /\/store\/p\//i],
    queryTemplates: [
      'site:squarespace.com {industry} {location}',
      '"powered by Squarespace" {industry} {location}'
    ],
    htmlFingerprints: [/sqs-add-to-cart-button/i, /sqs-cart-dropzone/i, /squarespace-commerce/i, /sqs-block-/i],
    jsFingerprints: [/static\d*\.squarespace\.com/i, /assets\.squarespace\.com/i],
    cdnFingerprints: [/images\.squarespace-cdn\.com/i, /static\d*\.squarespace\.com/i],
    formActionFingerprints: [/\/api\/commerce\/shopping-cart/i],
    metaFingerprints: [/<!-- This is Squarespace\. -->/i],
    trackingFingerprints: [/Static\.SQUARESPACE_CONTEXT/i],
    textMentionPattern: /\bsquarespace\b/i,
    defaultHostRole: 'hosted_website'
  },

  // ==================== B. NEWSLETTER & PUBLISHING PLATFORMS ====================
  {
    id: 'beehiiv',
    name: 'beehiiv',
    category: 'newsletter',
    hostedDomains: ['beehiiv.com'],
    urlPatterns: [/\/p\/[a-z0-9-]+/i, /\/subscribe\/?$/i],
    queryTemplates: [
      'site:beehiiv.com {industry} newsletter',
      '"powered by beehiiv" {industry} {location}',
      '"beehiiv" "subscribe" {industry} {location}'
    ],
    htmlFingerprints: [/beehiiv\.com\/assets/i, /data-beehiiv/i, /beehiiv-embed/i, /bh-newsletter/i],
    jsFingerprints: [/embeds\.beehiiv\.com/i, /beehiiv\.com\/(?:assets|static)\//i],
    cdnFingerprints: [/media\.beehiiv\.com/i, /beehiiv-images-production\.s3/i],
    formActionFingerprints: [/embeds\.beehiiv\.com/i, /magic\.beehiiv\.com/i, /api\.beehiiv\.com/i],
    metaFingerprints: [/<meta[^>]+content=["'][^"']*beehiiv[^"']*["']/i],
    trackingFingerprints: [/attribution\.beehiiv\.com/i],
    textMentionPattern: /\bbeehiiv\b/i,
    defaultHostRole: 'hosted_website'
  },
  {
    id: 'substack',
    name: 'Substack',
    category: 'newsletter',
    hostedDomains: ['substack.com'],
    urlPatterns: [/\/p\/[a-z0-9-]+/i, /\/subscribe/i],
    queryTemplates: [
      'site:substack.com {industry} newsletter',
      '"substackcdn.com" {industry} {location}',
      'intitle:newsletter "substack" {industry} {location}'
    ],
    htmlFingerprints: [/substack-post-embed/i, /substackapi\.com/i, /substack\.com\/embed/i],
    jsFingerprints: [/substackcdn\.com\/bundle/i, /substack\.com\/embed/i],
    cdnFingerprints: [/substackcdn\.com/i, /substack-post-media\.s3/i],
    formActionFingerprints: [/substack\.com\/api\/v1\/free/i, /substackapi\.com/i],
    metaFingerprints: [/<meta[^>]+content=["']Substack["']/i, /<meta[^>]+name=["']generator["'][^>]+Substack/i],
    trackingFingerprints: [/substack\.com\/api\/v1\/track/i],
    textMentionPattern: /\bsubstack\b/i,
    defaultHostRole: 'hosted_website'
  },
  {
    id: 'ghost',
    name: 'Ghost',
    category: 'newsletter',
    hostedDomains: ['ghost.io'],
    urlPatterns: [/\/#\/portal\/signup/i],
    queryTemplates: [
      'site:ghost.io {industry} {location}',
      '"powered by Ghost" {industry} newsletter',
      '"ghost.org" "subscribe" {industry} {location}'
    ],
    htmlFingerprints: [/data-ghost/i, /kg-card/i, /gh-head/i, /#\/portal\/signup/i],
    jsFingerprints: [/ghost\.io\/assets/i, /@tryghost\/portal/i, /portal\.min\.js/i, /sodo-search/i],
    cdnFingerprints: [/cdn\.jsdelivr\.net\/ghost\//i],
    formActionFingerprints: [/\/members\/api\/send-magic-link/i],
    metaFingerprints: [/<meta[^>]+name=["']generator["'][^>]+Ghost\s*[\d.]/i],
    trackingFingerprints: [/ghost-sdk/i],
    textMentionPattern: /\bghost\s+cms\b/i,
    defaultHostRole: 'hosted_website'
  },
  {
    id: 'kit',
    name: 'Kit (ConvertKit)',
    category: 'newsletter',
    hostedDomains: ['kit.com', 'ck.page'],
    urlPatterns: [/\/profile\b/i, /\/posts\//i],
    queryTemplates: [
      'site:kit.com {industry} {location}',
      'site:ck.page {industry} {location}',
      '"convertkit" "subscribe" {industry} {location}'
    ],
    htmlFingerprints: [/formkit-form/i, /data-sv-form/i, /data-uid=["'][a-f0-9]{10}["']/i, /seva-form/i],
    jsFingerprints: [/f\.convertkit\.com\/ckjs/i, /convertkit\.com\/assets/i, /app\.kit\.com\/forms/i, /\.ck\.page\//i],
    cdnFingerprints: [/embed\.filekitcdn\.com/i, /pages\.convertkit\.com/i],
    formActionFingerprints: [/app\.convertkit\.com\/forms\/\d+\/subscriptions/i, /app\.kit\.com\/forms\/\d+\/subscriptions/i],
    metaFingerprints: [/<meta[^>]+content=["'][^"']*ConvertKit[^"']*["']/i],
    trackingFingerprints: [/convertkit\.com\/ckjs/i],
    textMentionPattern: /\bconvertkit\b/i,
    defaultHostRole: 'hosted_landing_page'
  },

  // ==================== C. EMAIL MARKETING & CRM PLATFORMS ====================
  {
    id: 'mailchimp',
    name: 'Mailchimp',
    category: 'email_crm',
    hostedDomains: ['mailchi.mp', 'eepurl.com'],
    urlPatterns: [/\/subscribe/i],
    queryTemplates: [
      'site:mailchi.mp {industry} {location}',
      '"mailchimp" "subscribe" {industry} {location}',
      '"newsletter" "subscribe" {industry} {location}'
    ],
    htmlFingerprints: [/mc_embed_signup/i, /mc-embedded-subscribe-form/i, /mce-EMAIL/i, /mc4wp-form/i],
    jsFingerprints: [/chimpstatic\.com\/mcjs-connected/i, /s3\.amazonaws\.com\/downloads\.mailchimp\.com/i],
    cdnFingerprints: [/cdn-images\.mailchimp\.com/i, /chimpstatic\.com/i],
    formActionFingerprints: [/list-manage\.com\/subscribe\/post/i, /mailchi\.mp\//i],
    metaFingerprints: [/<meta[^>]+content=["'][^"']*Mailchimp[^"']*["']/i],
    trackingFingerprints: [/chimpstatic\.com\/mcjs-connected/i],
    textMentionPattern: /\bmailchimp\b/i,
    defaultHostRole: 'embedded_form'
  },
  {
    id: 'mailerlite',
    name: 'MailerLite',
    category: 'email_crm',
    hostedDomains: ['mailerlite.io', 'subscribepage.io', 'subscribepage.com'],
    urlPatterns: [],
    queryTemplates: [
      'site:mailerlite.io {industry} {location}',
      'site:subscribepage.io {industry} {location}',
      '"MailerLite" "subscribe" {industry} {location}'
    ],
    htmlFingerprints: [/ml-form-embedContainer/i, /ml-subscribe-form/i, /ml-embedded/i, /data-form=["'][a-zA-Z0-9]+["'][^>]*mailerlite/i],
    jsFingerprints: [/assets\.mailerlite\.com\/js\/universal\.js/i, /groot\.mailerlite\.com/i, /static\.mailerlite\.com/i],
    cdnFingerprints: [/assets\.mailerlite\.com/i, /cdn\.mailerlite\.com/i, /mlcdn\.com/i],
    formActionFingerprints: [/assets\.mailerlite\.com\/jsonp/i, /mlsend\.com\/forms/i, /connect\.mailerlite\.com/i],
    metaFingerprints: [/<meta[^>]+content=["'][^"']*MailerLite[^"']*["']/i],
    trackingFingerprints: [/assets\.mailerlite\.com\/js\/universal\.js/i],
    textMentionPattern: /\bmailerlite\b/i,
    defaultHostRole: 'embedded_form'
  },
  {
    id: 'brevo',
    name: 'Brevo',
    category: 'email_crm',
    hostedDomains: ['sibforms.com'],
    urlPatterns: [],
    queryTemplates: [
      'site:sibforms.com {industry} {location}',
      '"Brevo" "subscribe" {industry} {location}',
      '"sibforms" {industry} {location}'
    ],
    htmlFingerprints: [/sib-form-container/i, /sib-container/i, /brevo-form/i],
    jsFingerprints: [/sibforms\.com\/forms\/end-form/i, /sibautomation\.com\/sa\.js/i, /cdn\.brevo\.com/i],
    cdnFingerprints: [/sibforms\.com/i, /cdn\.brevo\.com/i],
    formActionFingerprints: [/sibforms\.com\/serve\//i, /api\.brevo\.com/i],
    metaFingerprints: [],
    trackingFingerprints: [/sibautomation\.com\/sa\.js/i, /window\.sendinblue/i, /window\.Brevo/i],
    textMentionPattern: /\b(?:brevo|sendinblue)\b/i,
    defaultHostRole: 'embedded_form'
  },
  {
    id: 'aweber',
    name: 'AWeber',
    category: 'email_crm',
    hostedDomains: ['aweber.page'],
    urlPatterns: [],
    queryTemplates: [
      'site:aweber.page {industry} {location}',
      '"aweber" "subscribe" {industry} {location}'
    ],
    htmlFingerprints: [/af-form-wrapper/i, /aw-form-/i, /aweber-web-form/i],
    jsFingerprints: [/forms\.aweber\.com\/form\//i, /analytics\.aweber\.com/i],
    cdnFingerprints: [/forms\.aweber\.com/i, /hostedimages-cdn\.aweber-static\.com/i],
    formActionFingerprints: [/www\.aweber\.com\/scripts\/addlead\.pl/i],
    metaFingerprints: [],
    trackingFingerprints: [/analytics\.aweber\.com/i],
    textMentionPattern: /\baweber\b/i,
    defaultHostRole: 'embedded_form'
  },
  {
    id: 'getresponse',
    name: 'GetResponse',
    category: 'email_crm',
    hostedDomains: ['gr8.com', 'grwebsite.com'],
    urlPatterns: [],
    queryTemplates: [
      'site:gr8.com {industry} {location}',
      '"GetResponse" "landing page" {industry} {location}',
      '"getresponse" "subscribe" {industry} {location}'
    ],
    htmlFingerprints: [/gr-form/i, /wf-form-wrapper/i, /getresponse-form/i],
    jsFingerprints: [/app\.getresponse\.com\/view_webform/i, /ga\.getresponse\.com/i, /us-as\.gr-cdn\.com/i],
    cdnFingerprints: [/us-as\.gr-cdn\.com/i, /multimedia\.getresponse\.com/i],
    formActionFingerprints: [/app\.getresponse\.com\/add_subscriber\.html/i, /app\.getresponse\.com\/add_contact_webform/i],
    metaFingerprints: [],
    trackingFingerprints: [/ga\.getresponse\.com\/script\/ga\.js/i],
    textMentionPattern: /\bgetresponse\b/i,
    defaultHostRole: 'embedded_form'
  },
  {
    id: 'activecampaign',
    name: 'ActiveCampaign',
    category: 'email_crm',
    hostedDomains: ['activehosted.com'],
    urlPatterns: [],
    queryTemplates: [
      'site:activehosted.com {industry} {location}',
      '"ActiveCampaign" "subscribe" {industry} {location}'
    ],
    htmlFingerprints: [/_form_\d+/i, /_xfield/i, /activecampaign-form/i],
    jsFingerprints: [/\.activehosted\.com\/f\/embed\.php/i, /diffuser-cdn\.app-us1\.com/i],
    cdnFingerprints: [/diffuser-cdn\.app-us1\.com/i, /d226aj4ao1t61q\.cloudfront\.net/i],
    formActionFingerprints: [/\.activehosted\.com\/proc\.php/i],
    metaFingerprints: [],
    trackingFingerprints: [/trackcmp\.net\/t_prism/i, /vgo\(['"]setAccount/i],
    textMentionPattern: /\bactivecampaign\b/i,
    defaultHostRole: 'embedded_form'
  },
  {
    id: 'klaviyo',
    name: 'Klaviyo',
    category: 'email_crm',
    hostedDomains: [],
    urlPatterns: [],
    queryTemplates: [
      '"klaviyo" "subscribe" {industry} {location}',
      '"klaviyo" "add to cart" {industry} {location}'
    ],
    htmlFingerprints: [/klaviyo-form-/i, /klaviyo_styling/i, /klaviyo_gdpr_embed/i],
    jsFingerprints: [/static\.klaviyo\.com\/onsite\/js\/klaviyo\.js/i, /a\.klaviyo\.com\/media\/js/i],
    cdnFingerprints: [/static\.klaviyo\.com/i, /d3k81ch9hvuctc\.cloudfront\.net/i],
    formActionFingerprints: [/manage\.kmail-lists\.com\/subscriptions\/subscribe/i, /a\.klaviyo\.com\/client\/subscriptions/i],
    metaFingerprints: [],
    trackingFingerprints: [/window\._learnq/i, /_learnq\.push/i, /static\.klaviyo\.com/i],
    textMentionPattern: /\bklaviyo\b/i,
    defaultHostRole: 'tracking_script'
  },
  {
    id: 'constant_contact',
    name: 'Constant Contact',
    category: 'email_crm',
    hostedDomains: ['constantcontactpages.com', 'lp.constantcontactpages.com'],
    urlPatterns: [],
    queryTemplates: [
      'site:constantcontactpages.com {industry} {location}',
      '"Constant Contact" "subscribe" {industry} {location}'
    ],
    htmlFingerprints: [/ctct-inline-form/i, /ctct-form-embed/i, /ctct-popup/i],
    jsFingerprints: [/static\.ctctcdn\.com\/js\/signup-form-widget/i],
    cdnFingerprints: [/static\.ctctcdn\.com/i],
    formActionFingerprints: [/visitor2\.constantcontact\.com\/api\/signup/i, /lp\.constantcontactpages\.com/i],
    metaFingerprints: [],
    trackingFingerprints: [/static\.ctctcdn\.com/i],
    textMentionPattern: /\bconstant contact\b/i,
    defaultHostRole: 'embedded_form'
  },
  {
    id: 'hubspot',
    name: 'HubSpot',
    category: 'email_crm',
    hostedDomains: ['hubspotpagebuilder.com', 'hs-sites.com'],
    urlPatterns: [],
    queryTemplates: [
      'site:hubspotpagebuilder.com {industry} {location}',
      'site:hs-sites.com {industry} {location}',
      '"hs-scripts" OR "hsforms" {industry} {location}'
    ],
    htmlFingerprints: [/hs_cos_wrapper/i, /hs-content-id-/i, /hbspt-form/i, /hs-form-/i],
    jsFingerprints: [/js\.hs-scripts\.com\/\d+\.js/i, /js\.hsforms\.net\/forms/i, /hbspt\.forms\.create/i],
    cdnFingerprints: [/cdn2\.hubspot\.net/i, /f\.hubspotusercontent/i],
    formActionFingerprints: [/forms\.hsforms\.com/i, /api\.hsforms\.com/i],
    metaFingerprints: [/<meta[^>]+name=["']generator["'][^>]+HubSpot/i],
    trackingFingerprints: [/js\.hs-analytics\.net/i, /js\.hs-scripts\.com/i],
    textMentionPattern: /\bhubspot\b/i,
    defaultHostRole: 'tracking_script'
  },

  // ==================== D. LANDING PAGE & FUNNEL BUILDERS ====================
  {
    id: 'systeme_io',
    name: 'Systeme.io',
    category: 'landing_funnel',
    hostedDomains: ['systeme.io'],
    urlPatterns: [/\/optin/i, /\/funnel/i],
    queryTemplates: [
      'site:systeme.io {industry} {location}',
      '"systeme.io" {industry} landing page',
      '"powered by systeme.io" {industry} {location}'
    ],
    htmlFingerprints: [/systeme\.io/i, /sio-page/i, /data-sio-/i],
    jsFingerprints: [/d1yei2z3i6k35z\.cloudfront\.net/i, /systeme\.io\/assets/i],
    cdnFingerprints: [/d1yei2z3i6k35z\.cloudfront\.net/i, /assets\.systeme\.io/i],
    formActionFingerprints: [/systeme\.io\/embedded/i, /systeme\.io\/funnel/i],
    metaFingerprints: [/<meta[^>]+content=["'][^"']*systeme\.io[^"']*["']/i],
    trackingFingerprints: [/systeme\.io\/track/i],
    textMentionPattern: /\bsysteme\.io\b/i,
    defaultHostRole: 'hosted_landing_page'
  },
  {
    id: 'leadpages',
    name: 'Leadpages',
    category: 'landing_funnel',
    hostedDomains: ['lpages.co', 'leadpages.co', 'leadpages.net'],
    urlPatterns: [],
    queryTemplates: [
      'site:lpages.co {industry} {location}',
      'site:leadpages.co {industry} {location}',
      '"leadpages" {industry} {location}'
    ],
    htmlFingerprints: [/lp-pom-/i, /data-leadbox/i, /leadpages-form/i],
    jsFingerprints: [/static\.leadpages\.net/i, /js\.leadpages\.net/i, /embed\.leadpages\.net/i],
    cdnFingerprints: [/lh3\.googleusercontent\.com.*leadpages/i, /static\.leadpages\.net/i],
    formActionFingerprints: [/api\.leadpages\.io/i, /my\.leadpages\.net/i],
    metaFingerprints: [/<meta[^>]+name=["']leadpages-meta-id["']/i],
    trackingFingerprints: [/static\.leadpages\.net\/leadboxes/i],
    textMentionPattern: /\bleadpages\b/i,
    defaultHostRole: 'hosted_landing_page'
  },
  {
    id: 'unbounce',
    name: 'Unbounce',
    category: 'landing_funnel',
    hostedDomains: ['unbouncepages.com'],
    urlPatterns: [/\/lp\//i],
    queryTemplates: [
      'site:unbouncepages.com {industry} {location}',
      '"unbounce" landing page {industry} {location}'
    ],
    htmlFingerprints: [/lp-pom-root/i, /lp-pom-box/i, /lp-pom-button/i, /ub-emb-container/i],
    jsFingerprints: [/d9hhrg4mnvzow\.cloudfront\.net/i, /embed\.unbounce\.com/i, /ub\.page/i],
    cdnFingerprints: [/d9hhrg4mnvzow\.cloudfront\.net/i, /builder-assets\.unbounce\.com/i],
    formActionFingerprints: [/\/fsg\?pageId=/i, /unbounce\.com\/forms/i],
    metaFingerprints: [/<meta[^>]+name=["']lp-version["']/i],
    trackingFingerprints: [/ub\.page/i],
    textMentionPattern: /\bunbounce\b/i,
    defaultHostRole: 'hosted_landing_page'
  },
  {
    id: 'instapage',
    name: 'Instapage',
    category: 'landing_funnel',
    hostedDomains: ['pagedemo.co', 'instapage.com'],
    urlPatterns: [],
    queryTemplates: [
      'site:pagedemo.co {industry} {location}',
      '"instapage" {industry} {location}'
    ],
    htmlFingerprints: [/instapage-page/i, /page-block-/i, /__instapage/i],
    jsFingerprints: [/cdn\.instapagemetrics\.com/i, /v\.fastcdn\.co/i],
    cdnFingerprints: [/v\.fastcdn\.co/i, /cdn\.instapagemetrics\.com/i],
    formActionFingerprints: [/instapage\.com\/ajax\/pageserver/i],
    metaFingerprints: [/<meta[^>]+content=["']Instapage["']/i],
    trackingFingerprints: [/cdn\.instapagemetrics\.com/i],
    textMentionPattern: /\binstapage\b/i,
    defaultHostRole: 'hosted_landing_page'
  },
  {
    id: 'clickfunnels',
    name: 'ClickFunnels',
    category: 'landing_funnel',
    hostedDomains: ['clickfunnels.com', 'myclickfunnels.com'],
    urlPatterns: [/\/optin/i, /\/order-form/i],
    queryTemplates: [
      'site:clickfunnels.com {industry} {location}',
      '"clickfunnels" {industry} {location}'
    ],
    htmlFingerprints: [/cf-page-wrapper/i, /elButtonMain/i, /data-cf-product/i, /cfAR/i],
    jsFingerprints: [/assets\.clickfunnels\.com/i, /app\.clickfunnels\.com/i, /statics\.myclickfunnels\.com/i],
    cdnFingerprints: [/images\.clickfunnels\.com/i, /statics\.myclickfunnels\.com/i],
    formActionFingerprints: [/app\.clickfunnels\.com\/funnels/i],
    metaFingerprints: [/<meta[^>]+property=["']cf:app_domain["']/i],
    trackingFingerprints: [/assets\.clickfunnels\.com/i],
    textMentionPattern: /\bclickfunnels\b/i,
    defaultHostRole: 'hosted_landing_page'
  },
  {
    id: 'webflow',
    name: 'Webflow',
    category: 'landing_funnel',
    hostedDomains: ['webflow.io'],
    urlPatterns: [],
    queryTemplates: [
      'site:webflow.io {industry} {location}',
      '"website-files.com" {industry} {location}'
    ],
    htmlFingerprints: [/data-wf-site=["'][a-f0-9]+["']/i, /data-wf-page=["'][a-f0-9]+["']/i, /w-nav-menu/i],
    jsFingerprints: [/assets-global\.website-files\.com/i, /cdn\.prod\.website-files\.com/i, /webflow\.[a-f0-9]+\.js/i],
    cdnFingerprints: [/uploads-ssl\.webflow\.com/i, /cdn\.prod\.website-files\.com/i, /assets\.website-files\.com/i],
    formActionFingerprints: [/webflow\.com\/api\/v1\/form/i],
    metaFingerprints: [/<meta[^>]+content=["']Webflow["'][^>]+name=["']generator["']/i, /<meta[^>]+name=["']generator["'][^>]+Webflow/i],
    trackingFingerprints: [],
    textMentionPattern: /\bwebflow\b/i,
    defaultHostRole: 'hosted_website'
  },
  {
    id: 'carrd',
    name: 'Carrd',
    category: 'landing_funnel',
    hostedDomains: ['carrd.co'],
    urlPatterns: [],
    queryTemplates: [
      'site:carrd.co {industry} {location}',
      '"Made with Carrd" {industry} {location}'
    ],
    htmlFingerprints: [/data-scroll-behavior/i, /carrd\.co\/assets/i, /#wrapper > #main > \.inner/i],
    jsFingerprints: [/carrd\.co\/assets/i],
    cdnFingerprints: [/\.carrd\.co\/assets\/images/i],
    formActionFingerprints: [/carrd\.co\/api/i],
    metaFingerprints: [/<meta[^>]+name=["']generator["'][^>]+Carrd/i],
    trackingFingerprints: [],
    textMentionPattern: /\bcarrd\b/i,
    defaultHostRole: 'hosted_landing_page'
  },
  {
    id: 'framer',
    name: 'Framer',
    category: 'landing_funnel',
    hostedDomains: ['framer.website', 'framer.ai'],
    urlPatterns: [],
    queryTemplates: [
      'site:framer.website {industry} {location}',
      '"framerusercontent.com" {industry} {location}'
    ],
    htmlFingerprints: [/data-framer-hydrate-v2/i, /data-framer-name=/i, /framer-styles-preset/i],
    jsFingerprints: [/framerusercontent\.com\/sites\//i, /events\.framer\.com/i],
    cdnFingerprints: [/framerusercontent\.com/i],
    formActionFingerprints: [/api\.framer\.com\/forms/i],
    metaFingerprints: [/<meta[^>]+name=["']generator["'][^>]+Framer/i],
    trackingFingerprints: [/events\.framer\.com/i],
    textMentionPattern: /\bframer\b/i,
    defaultHostRole: 'hosted_website'
  }
];

export const PLATFORM_BY_ID = Object.fromEntries(PLATFORM_REGISTRY.map(p => [p.id, p]));
export const PLATFORM_BY_NAME = Object.fromEntries(PLATFORM_REGISTRY.map(p => [p.name.toLowerCase(), p]));

/**
 * Shared platform hosting domains where each path/subdomain is an independent business.
 * Never merge two businesses solely because they share one of these hosts.
 */
export const SHARED_PLATFORM_HOSTS = new Set([
  'myshopify.com', 'mybigcommerce.com', 'wixsite.com', 'squarespace.com',
  'beehiiv.com', 'substack.com', 'ghost.io', 'kit.com', 'ck.page',
  'mailchi.mp', 'eepurl.com', 'mailerlite.io', 'subscribepage.io', 'subscribepage.com',
  'sibforms.com', 'aweber.page', 'gr8.com', 'grwebsite.com', 'activehosted.com',
  'constantcontactpages.com', 'hubspotpagebuilder.com', 'hs-sites.com',
  'systeme.io', 'lpages.co', 'leadpages.co', 'leadpages.net', 'unbouncepages.com',
  'pagedemo.co', 'clickfunnels.com', 'myclickfunnels.com', 'webflow.io',
  'carrd.co', 'framer.website', 'framer.ai',
  'linktr.ee', 'beacons.ai', 'stan.store', 'bio.site', 'etsy.com', 'faire.com', 'ebay.com'
]);

// ==================== INDUSTRY & LOCATION INTERPRETATION ====================

const INDUSTRY_CONCEPT_MAP = [
  {
    match: /beauty|skincare|skin\s*care|cosmetic|makeup|aesthetics|spa|salon|hair/i,
    concepts: ['skincare brand', 'cosmetics store', 'beauty products', 'makeup brand', 'beauty salon', 'beauty ecommerce'],
    priorityPlatforms: ['shopify', 'woocommerce', 'klaviyo', 'mailchimp', 'mailerlite', 'leadpages', 'beehiiv', 'systeme_io', 'brevo']
  },
  {
    match: /coach|consult|mentor|course|creator|speaker|training|educat/i,
    concepts: ['business coach', 'online coaching', 'consulting firm', 'executive coach', 'course creator'],
    priorityPlatforms: ['kit', 'beehiiv', 'systeme_io', 'clickfunnels', 'activecampaign', 'mailchimp', 'leadpages', 'kajabi', 'substack']
  },
  {
    match: /newsletter|publish|media|journal|blog|writer|editorial|podcast/i,
    concepts: ['newsletter publication', 'independent media', 'weekly newsletter', 'digital publication'],
    priorityPlatforms: ['beehiiv', 'substack', 'ghost', 'kit', 'mailerlite', 'mailchimp']
  },
  {
    match: /real\s*estate|property|realtor|mortgage|housing|broker/i,
    concepts: ['real estate agency', 'property management', 'real estate agent', 'property investment', 'real estate consultant'],
    priorityPlatforms: ['hubspot', 'activecampaign', 'mailchimp', 'leadpages', 'unbounce', 'webflow', 'constant_contact', 'brevo']
  },
  {
    match: /fitness|gym|trainer|wellness|yoga|pilates|nutrition|health/i,
    concepts: ['fitness studio', 'personal trainer', 'fitness coach', 'online fitness program', 'wellness brand', 'fitness equipment store'],
    priorityPlatforms: ['shopify', 'kit', 'systeme_io', 'clickfunnels', 'mailchimp', 'klaviyo', 'beehiiv', 'activecampaign']
  },
  {
    match: /cloth|fashion|apparel|jewelry|jewellery|footwear|shoe|accessor|boutique|ecommerce|e-commerce|retail|supplement/i,
    concepts: ['online boutique', 'fashion brand', 'ecommerce store', 'apparel shop', 'direct to consumer brand'],
    priorityPlatforms: ['shopify', 'woocommerce', 'bigcommerce', 'klaviyo', 'mailchimp', 'mailerlite', 'unbounce', 'webflow']
  },
  {
    match: /saas|software|tech|startup|ai|agency|marketing|seo|design|b2b/i,
    concepts: ['software company', 'B2B agency', 'digital studio', 'SaaS platform', 'marketing consultancy'],
    priorityPlatforms: ['webflow', 'framer', 'hubspot', 'beehiiv', 'ghost', 'unbounce', 'instapage', 'activecampaign', 'brevo']
  },
  {
    match: /dent|clinic|medical|doctor|chiro|therapy|medspa|vet|healthcare/i,
    concepts: ['dental clinic', 'medical practice', 'wellness clinic', 'healthcare provider'],
    priorityPlatforms: ['squarespace_commerce', 'wix_ecommerce', 'webflow', 'hubspot', 'constant_contact', 'mailchimp', 'leadpages', 'unbounce']
  },
  {
    match: /restaurant|food|bakery|cafe|coffee|catering|beverage|hospitality/i,
    concepts: ['specialty food brand', 'artisan bakery', 'coffee roaster', 'restaurant group', 'catering service'],
    priorityPlatforms: ['shopify', 'squarespace_commerce', 'wix_ecommerce', 'mailchimp', 'klaviyo', 'constant_contact', 'toast']
  }
];

export function expandIndustryConcepts(industryInput = '') {
  const clean = String(industryInput || '').trim();
  if (!clean) return [];
  const concepts = [clean];
  for (const rule of INDUSTRY_CONCEPT_MAP) {
    if (rule.match.test(clean)) {
      for (const c of rule.concepts) {
        if (!concepts.some(x => x.toLowerCase() === c.toLowerCase())) concepts.push(c);
      }
      break;
    }
  }
  if (concepts.length === 1) {
    // Dynamic generic expansion for any arbitrary industry
    concepts.push(`${clean} company`, `${clean} brand`, `${clean} store`, `${clean} services`);
  }
  return concepts.slice(0, 6);
}

export function selectPrioritizedPlatformsForIndustry(industryInput = '', yieldScores = {}) {
  const clean = String(industryInput || '').trim();
  let prioritizedIds = ['shopify', 'woocommerce', 'klaviyo', 'mailchimp', 'mailerlite', 'beehiiv', 'substack', 'kit', 'systeme_io', 'webflow', 'brevo', 'getresponse', 'activecampaign', 'hubspot', 'ghost', 'leadpages'];
  for (const rule of INDUSTRY_CONCEPT_MAP) {
    if (rule.match.test(clean)) {
      prioritizedIds = rule.priorityPlatforms.filter(id => Object.hasOwn(PLATFORM_BY_ID, id));
      break;
    }
  }
  const restIds = PLATFORM_REGISTRY.map(p => p.id).filter(id => !prioritizedIds.includes(id));
  const ordered = [...prioritizedIds, ...restIds].map(id => PLATFORM_BY_ID[id]).filter(Boolean);

  // Boost platforms with strong verified yield history (capped so exploration never starves)
  return ordered.sort((a, b) => {
    const aPri = prioritizedIds.indexOf(a.id);
    const bPri = prioritizedIds.indexOf(b.id);
    const aBase = aPri >= 0 ? 100 - aPri * 4 : 30;
    const bBase = bPri >= 0 ? 100 - bPri * 4 : 30;
    const aBoost = Math.max(-15, Math.min(20, Number(yieldScores[a.id]) || 0));
    const bBoost = Math.max(-15, Math.min(20, Number(yieldScores[b.id]) || 0));
    return (bBase + bBoost) - (aBase + aBoost);
  });
}

const REGION_MAJOR_CITIES = {
  california: ['Los Angeles', 'San Francisco', 'San Diego', 'San Jose', 'Sacramento'],
  texas: ['Houston', 'Austin', 'Dallas', 'San Antonio', 'Fort Worth'],
  'new york': ['New York City', 'Brooklyn', 'Buffalo', 'Rochester'],
  florida: ['Miami', 'Orlando', 'Tampa', 'Jacksonville'],
  illinois: ['Chicago', 'Naperville', 'Evanston'],
  georgia: ['Atlanta', 'Savannah', 'Marietta'],
  washington: ['Seattle', 'Bellevue', 'Tacoma'],
  massachusetts: ['Boston', 'Cambridge', 'Worcester'],
  ontario: ['Toronto', 'Ottawa', 'Mississauga', 'Hamilton'],
  'british columbia': ['Vancouver', 'Victoria', 'Burnaby'],
  england: ['London', 'Manchester', 'Birmingham', 'Bristol', 'Leeds'],
  london: ['London', 'Shoreditch', 'Soho', 'Kensington'],
  lagos: ['Lagos', 'Victoria Island', 'Lekki', 'Ikeja', 'Yaba'],
  abuja: ['Abuja', 'Wuse', 'Garki', 'Maitama'],
  'new south wales': ['Sydney', 'Newcastle', 'Wollongong'],
  victoria: ['Melbourne', 'Geelong']
};

export function expandLocationContext({ country = '', state = '', city = '' } = {}) {
  const cleanCountry = String(country || '').trim();
  const cleanState = String(state || '').trim();
  const cleanCity = String(city || '').trim();
  const isOnline = /^(online|global|worldwide|remote|any)$/i.test(cleanState || cleanCity || cleanCountry);

  const primaryLocation = isOnline
    ? ''
    : [cleanCity || cleanState, cleanCity && cleanState && cleanCity.toLowerCase() !== cleanState.toLowerCase() ? cleanState : '', cleanCountry]
        .filter(Boolean)
        .join(', ');

  const shortLocation = isOnline ? '' : (cleanCity || cleanState || cleanCountry);
  const regionKey = (cleanState || cleanCity).toLowerCase();
  const metroCities = (!isOnline && REGION_MAJOR_CITIES[regionKey]) ? REGION_MAJOR_CITIES[regionKey] : [];

  const locationVariations = [];
  if (shortLocation) locationVariations.push(shortLocation);
  if (cleanState && cleanCountry && `${cleanState} ${cleanCountry}` !== shortLocation) {
    locationVariations.push(`${cleanState} ${cleanCountry}`);
  }
  for (const metro of metroCities.slice(0, 3)) {
    if (!locationVariations.some(v => v.toLowerCase() === metro.toLowerCase())) {
      locationVariations.push(metro);
    }
  }
  if (!locationVariations.length && cleanCountry && !isOnline) {
    locationVariations.push(cleanCountry);
  }

  return {
    country: cleanCountry,
    state: cleanState,
    city: cleanCity,
    isOnline,
    primaryLocation: primaryLocation || 'Online',
    shortLocation,
    metroCities,
    locationVariations
  };
}

// ==================== ADVANCED GOOGLE SEARCH OPERATOR ENGINE ====================

const DEFAULT_NEGATIVE_OPERATORS = '-jobs -vacancies -careers -wikipedia -pinterest -youtube';

function quoteIfMultiWord(str = '') {
  const clean = String(str || '').replaceAll('"', '').trim();
  if (!clean) return '';
  return /\s/.test(clean) ? `"${clean}"` : clean;
}

/**
 * Generates deduplicated, operator-rich Google search queries dynamically from Industry + Country + State/City.
 * Supports: site:, inurl:, intitle:, intext:, "exact phrase", OR, and negative - operators.
 */
export function generateDiscoveryQueries({
  industry = '',
  country = '',
  state = '',
  city = '',
  maxQueries = 24,
  yieldScores = {},
  includeCategories = null
} = {}) {
  const cleanIndustry = String(industry || '').trim();
  if (!cleanIndustry) return [];

  const concepts = expandIndustryConcepts(cleanIndustry);
  const loc = expandLocationContext({ country, state, city });
  const prioritizedPlatforms = selectPrioritizedPlatformsForIndustry(cleanIndustry, yieldScores)
    .filter(p => !includeCategories || includeCategories.includes(p.category));

  const seenNormalized = new Set();
  const queries = [];

  const addQuery = ({ query, platformId = '', platformName = '', category = 'general', angle = '', operators = [] }) => {
    const cleaned = String(query || '').replace(/\s+/g, ' ').trim();
    if (!cleaned) return false;
    const normKey = cleaned.toLowerCase().replace(/\s+/g, ' ');
    if (seenNormalized.has(normKey)) return false;
    seenNormalized.add(normKey);
    queries.push({
      query: cleaned,
      platformId,
      platformName,
      category,
      angle,
      operators
    });
    return true;
  };

  const locTerm = loc.shortLocation ? quoteIfMultiWord(loc.shortLocation) : '';
  const mainTerm = quoteIfMultiWord(cleanIndustry);
  const altTerm = concepts[1] ? quoteIfMultiWord(concepts[1]) : mainTerm;
  const metroTerm = loc.metroCities[0] ? quoteIfMultiWord(loc.metroCities[0]) : locTerm;

  // 1. Platform-specific hosted & custom-domain footprint queries (reserve slots for custom-domain operator & metro queries)
  const platformQuota = Math.max(4, maxQueries - 6);
  for (const plat of prioritizedPlatforms.slice(0, 12)) {
    if (queries.length >= platformQuota) break;
    const templates = plat.queryTemplates || [];
    for (let tIdx = 0; tIdx < templates.length && tIdx < 2; tIdx++) {
      if (queries.length >= platformQuota) break;
      const tpl = templates[tIdx];
      const chosenConcept = tIdx === 0 ? mainTerm : altTerm;
      const chosenLoc = tIdx === 0 ? locTerm : (metroTerm || locTerm);
      const rendered = tpl
        .replaceAll('{industry}', chosenConcept)
        .replaceAll('{location}', chosenLoc)
        .replace(/\s+/g, ' ')
        .trim();
      const fullQuery = `${rendered} ${DEFAULT_NEGATIVE_OPERATORS}`;
      const ops = [];
      if (/\bsite:/i.test(fullQuery)) ops.push('site:');
      if (/\binurl:/i.test(fullQuery)) ops.push('inurl:');
      if (/\bintitle:/i.test(fullQuery)) ops.push('intitle:');
      if (/\bintext:/i.test(fullQuery)) ops.push('intext:');
      if (/"[^"]+"/.test(fullQuery)) ops.push('phrase');
      if (/\bOR\b/.test(fullQuery)) ops.push('OR');
      if (/(?:^|\s)-\S+/.test(fullQuery)) ops.push('negative');

      addQuery({
        query: fullQuery,
        platformId: plat.id,
        platformName: plat.name,
        category: plat.category,
        angle: tIdx === 0 ? 'primary_footprint' : 'secondary_footprint',
        operators: ops
      });
    }
  }

  // 2. Custom-domain newsletter, signup & landing-page operator queries (independent of platform subdomains!)
  const customDomainTemplates = [
    {
      query: `"newsletter" "subscribe" (${mainTerm} OR ${altTerm}) ${locTerm} ${DEFAULT_NEGATIVE_OPERATORS}`,
      category: 'newsletter',
      angle: 'custom_domain_newsletter',
      operators: ['phrase', 'OR', 'negative']
    },
    {
      query: `inurl:newsletter ${mainTerm} ${locTerm} "subscribe" ${DEFAULT_NEGATIVE_OPERATORS}`,
      category: 'newsletter',
      angle: 'inurl_newsletter',
      operators: ['inurl:', 'phrase', 'negative']
    },
    {
      query: `(inurl:lp OR inurl:offer OR inurl:webinar) ${mainTerm} ${locTerm} ${DEFAULT_NEGATIVE_OPERATORS}`,
      category: 'landing_funnel',
      angle: 'inurl_landing_page',
      operators: ['inurl:', 'OR', 'negative']
    },
    {
      query: `intitle:${mainTerm} intext:"email" ${locTerm} ${DEFAULT_NEGATIVE_OPERATORS}`,
      category: 'general',
      angle: 'intitle_intext_contact',
      operators: ['intitle:', 'intext:', 'phrase', 'negative']
    }
  ];

  for (const item of customDomainTemplates) {
    if (queries.length >= maxQueries) break;
    addQuery(item);
  }

  // 3. Metro / city variation queries when user entered a State (e.g. California -> Los Angeles, San Francisco)
  for (const metro of loc.metroCities.slice(0, 2)) {
    if (queries.length >= maxQueries) break;
    addQuery({
      query: `${mainTerm} ${quoteIfMultiWord(metro)} ("shop" OR "subscribe" OR "contact") ${DEFAULT_NEGATIVE_OPERATORS}`,
      category: 'general',
      angle: `metro_expansion:${metro}`,
      operators: ['phrase', 'OR', 'negative']
    });
  }

  return queries.slice(0, maxQueries);
}

/**
 * Translates a Google-operator query safely for each search provider without corrupting operators.
 * - google_serper: preserves ALL Google operators intact (site:, inurl:, intitle:, intext:, "phrases", OR, -negatives)
 * - tavily: extracts site: -> include_domains and -site: -> exclude_domains while keeping quoted phrases & keywords clean
 * - bing / duckduckgo: preserves site:, quotes, and -negatives, adapting Google-only operators cleanly
 */
export function translateQueryForProvider(rawQuery = '', provider = 'google_serper') {
  const query = String(rawQuery || '').replace(/\s+/g, ' ').trim();
  if (provider === 'google_serper' || provider === 'google') {
    return { provider: 'google_serper', q: query, supportsAllOperators: true };
  }
  if (provider === 'tavily') {
    const includeDomains = [...query.matchAll(/(?:^|\s)site:([a-z0-9.-]+)/gi)].map(m => m[1].toLowerCase());
    const excludeDomains = [...query.matchAll(/(?:^|\s)-site:([a-z0-9.-]+)/gi)].map(m => m[1].toLowerCase());
    const cleaned = query
      .replace(/(?:^|\s)-?site:[a-z0-9.-]+/gi, ' ')
      .replace(/\b(?:inurl|intitle|intext):/gi, '')
      .replace(/(?:^|\s)-[a-z0-9_-]+/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return {
      provider: 'tavily',
      q: cleaned.slice(0, 400),
      includeDomains: [...new Set(includeDomains)],
      excludeDomains: [...new Set(excludeDomains)],
      supportsAllOperators: false
    };
  }
  if (provider === 'bing' || provider === 'duckduckgo') {
    // Bing & DDG support site:, "phrases", -negatives, and OR; replace Google-only intext: with plain token
    const adapted = query
      .replace(/\bintext:/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    return { provider, q: adapted, supportsAllOperators: false };
  }
  return { provider, q: query, supportsAllOperators: false };
}

/**
 * Query Yield Learner: tracks verified platform discoveries vs empty queries to improve future query selection,
 * while NEVER trusting unverified search snippets as confirmed platform fingerprints.
 */
export class QueryYieldLearner {
  constructor(initialStats = {}) {
    this.stats = { ...initialStats };
  }

  recordOutcome({ platformId = '', discoveredCount = 0, verifiedCount = 0 } = {}) {
    if (!platformId) return;
    const prev = this.stats[platformId] || { runs: 0, discovered: 0, verified: 0 };
    this.stats[platformId] = {
      runs: prev.runs + 1,
      discovered: prev.discovered + Math.max(0, Number(discoveredCount) || 0),
      verified: prev.verified + Math.max(0, Number(verifiedCount) || 0)
    };
  }

  getYieldScores() {
    const scores = {};
    for (const [id, s] of Object.entries(this.stats)) {
      if (!s || !s.runs) continue;
      // Only verified inspections produce positive learning boost!
      const verifiedRate = s.verified / Math.max(1, s.runs);
      const rawScore = s.verified > 0 ? Math.min(20, Math.round(verifiedRate * 10)) : (s.runs >= 3 ? -8 : 0);
      scores[id] = rawScore;
    }
    return scores;
  }
}

// ==================== MULTI-PLATFORM VERIFICATION & 0–100 CONFIDENCE SCORING ====================

export function confidenceTierLabel(score = 0) {
  const n = Number(score) || 0;
  if (n >= 90) return 'Strongly verified';
  if (n >= 75) return 'High confidence';
  if (n >= 50) return 'Possible platform usage';
  return 'Insufficient evidence';
}

function matchFirst(text, regexList = []) {
  for (const re of regexList) {
    const m = text.match(re);
    if (m) return m[0].slice(0, 120);
  }
  return '';
}

/**
 * Inspects actual HTML, URL, forms, scripts, CDNs, and metadata to verify ALL platforms independently.
 * Never trusts search snippets alone; distinguishes hosted website, hosted landing page,
 * embedded email form, tracking script, and mere text mention.
 */
export function inspectHtmlForPlatforms(html = '', siteUrl = '', { dnsCnames = [], responseHeaders = {} } = {}) {
  const rawHtml = String(html || '');
  let parsedUrl = null;
  try { parsedUrl = new URL(siteUrl); } catch {}
  const hostname = (parsedUrl?.hostname || '').toLowerCase().replace(/^www\./, '');
  const pathname = parsedUrl?.pathname || '';

  // Extract <form action="..."> endpoints
  const forms = [];
  for (const m of rawHtml.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
    const attrs = m[1] || '';
    const inner = m[2] || '';
    const actionMatch = attrs.match(/\baction\s*=\s*["']([^"']+)["']/i);
    const action = actionMatch ? actionMatch[1].trim() : '';
    const hasEmailInput = /type\s*=\s*["']email["']|name\s*=\s*["'][^"']*email[^"']*["']/i.test(inner);
    forms.push({ action, hasEmailInput, snippet: (attrs + ' ' + inner.slice(0, 300)).slice(0, 360) });
    if (forms.length >= 25) break;
  }
  const formActionBlob = forms.map(f => f.action).filter(Boolean).join('\n');

  // Extract <script src="..."> and <link href="...">
  const scriptSrcs = [...rawHtml.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)].map(m => m[1]).join('\n');
  const assetLinks = [...rawHtml.matchAll(/<(?:link|img|iframe)\b[^>]*\b(?:href|src)\s*=\s*["']([^"']+)["']/gi)].map(m => m[1]).join('\n');
  const headerBlob = Object.entries(responseHeaders || {}).map(([k, v]) => `${k}:${v}`).join('\n');
  const cnameBlob = (Array.isArray(dnsCnames) ? dnsCnames : []).join('\n');

  const detectedPlatforms = [];

  for (const plat of PLATFORM_REGISTRY) {
    let score = 0;
    const evidence = [];
    let usageRole = '';

    // 1. Hosted domain / subdomain check (strongest signal: +92)
    const matchedDomain = (plat.hostedDomains || []).find(d => hostname === d || hostname.endsWith('.' + d));
    if (matchedDomain) {
      score += 92;
      evidence.push({ type: 'hosted_domain', detail: `Hosted on ${hostname} (${matchedDomain})` });
      usageRole = plat.category === 'landing_funnel' || plat.id === 'kit' ? 'hosted_landing_page' : 'hosted_website';
    }

    // 2. DNS CNAME evidence for custom domains (+85)
    if (!matchedDomain && cnameBlob && (plat.hostedDomains || []).some(d => cnameBlob.toLowerCase().includes(d))) {
      score += 85;
      evidence.push({ type: 'dns_cname', detail: `Custom domain CNAME points to ${plat.name}` });
      usageRole = usageRole || plat.defaultHostRole;
    }

    // 3. Form action endpoint (+60 -> embedded email form!)
    const formMatch = matchFirst(formActionBlob || rawHtml, plat.formActionFingerprints);
    if (formMatch) {
      score += 60;
      evidence.push({ type: 'form_action', detail: `Form endpoint: ${formMatch}` });
      if (!usageRole) usageRole = 'embedded_form';
    }

    // 4. Meta generator / platform tag (+55)
    const metaMatch = matchFirst(rawHtml, plat.metaFingerprints);
    if (metaMatch) {
      score += 55;
      evidence.push({ type: 'meta_tag', detail: `Metadata tag: ${metaMatch}` });
      if (!usageRole) usageRole = plat.defaultHostRole;
    }

    // 5. JavaScript asset fingerprint (+45)
    const jsMatch = matchFirst(scriptSrcs + '\n' + rawHtml, plat.jsFingerprints);
    if (jsMatch) {
      score += 45;
      evidence.push({ type: 'js_asset', detail: `Script fingerprint: ${jsMatch}` });
      if (!usageRole) usageRole = plat.category === 'email_crm' ? 'embedded_form' : plat.defaultHostRole;
    }

    // 6. HTML structure / widget fingerprint (+40)
    const htmlMatch = matchFirst(rawHtml, plat.htmlFingerprints);
    if (htmlMatch) {
      score += 40;
      evidence.push({ type: 'html_fingerprint', detail: `HTML fingerprint: ${htmlMatch}` });
      if (!usageRole) usageRole = plat.defaultHostRole;
    }

    // 7. CDN / asset reference (+35)
    const cdnMatch = matchFirst(assetLinks + '\n' + rawHtml, plat.cdnFingerprints);
    if (cdnMatch) {
      score += 35;
      evidence.push({ type: 'cdn_asset', detail: `CDN reference: ${cdnMatch}` });
      if (!usageRole) usageRole = plat.defaultHostRole;
    }

    // 8. Tracking script (+35)
    const trackMatch = matchFirst(scriptSrcs + '\n' + rawHtml, plat.trackingFingerprints);
    if (trackMatch) {
      score += 35;
      evidence.push({ type: 'tracking_script', detail: `Tracking script: ${trackMatch}` });
      if (!usageRole) usageRole = 'tracking_script';
    }

    // 9. URL pattern bonus (+15 if paired with another signal)
    const urlPatMatch = matchFirst(pathname, plat.urlPatterns);
    if (urlPatMatch && score > 0) {
      score += 15;
      evidence.push({ type: 'url_pattern', detail: `URL pattern: ${urlPatMatch}` });
    }

    // 10. HTTP response header bonus (e.g. x-shopid, x-wix-request-id, x-ghost-cache)
    if (headerBlob) {
      if (plat.id === 'shopify' && /x-shopid:/i.test(headerBlob)) {
        score += 55;
        evidence.push({ type: 'http_header', detail: 'HTTP header: x-shopid' });
        if (!usageRole) usageRole = 'hosted_website';
      } else if (plat.id === 'wix_ecommerce' && /x-wix-/i.test(headerBlob)) {
        score += 50;
        evidence.push({ type: 'http_header', detail: 'HTTP header: x-wix-*' });
        if (!usageRole) usageRole = 'hosted_website';
      } else if (plat.id === 'ghost' && /x-ghost-/i.test(headerBlob)) {
        score += 55;
        evidence.push({ type: 'http_header', detail: 'HTTP header: x-ghost-*' });
        if (!usageRole) usageRole = 'hosted_website';
      }
    }

    // 11. Mere text mention (NEVER classified as verified: capped at 20 -> "Insufficient evidence")
    if (score === 0 && plat.textMentionPattern && plat.textMentionPattern.test(rawHtml)) {
      score = 20;
      usageRole = 'text_mention';
      evidence.push({ type: 'text_mention', detail: `Mentioned "${plat.name}" in text without technical integration` });
    }

    score = Math.min(100, score);
    if (score >= 50) {
      detectedPlatforms.push({
        id: plat.id,
        name: plat.name,
        category: plat.category,
        categoryLabel: PLATFORM_CATEGORIES[plat.category] || plat.category,
        confidence: score,
        confidenceTier: confidenceTierLabel(score),
        usageRole: usageRole || plat.defaultHostRole,
        isCustomDomain: !matchedDomain && ['hosted_website', 'hosted_landing_page'].includes(usageRole || plat.defaultHostRole),
        verified: score >= 75,
        evidence
      });
    }
  }

  detectedPlatforms.sort((a, b) => b.confidence - a.confidence);

  const byCategory = {
    ecommerce: detectedPlatforms.filter(p => p.category === 'ecommerce'),
    newsletter: detectedPlatforms.filter(p => p.category === 'newsletter'),
    email_crm: detectedPlatforms.filter(p => p.category === 'email_crm'),
    landing_funnel: detectedPlatforms.filter(p => p.category === 'landing_funnel')
  };

  return {
    detectedPlatforms,
    byCategory,
    forms: forms.map(({ action, hasEmailInput }) => ({ action, hasEmailInput })).slice(0, 15),
    verificationStatus: detectedPlatforms.some(p => p.confidence >= 90)
      ? 'strongly_verified'
      : detectedPlatforms.some(p => p.confidence >= 75)
        ? 'verified'
        : detectedPlatforms.length
          ? 'possible'
          : 'unverified'
  };
}

// ==================== PAGE CLASSIFICATION ====================

export function classifyPageTypes(html = '', urlStr = '', platformInspection = null) {
  const rawHtml = String(html || '');
  let pathname = '/';
  try { pathname = new URL(urlStr).pathname.toLowerCase(); } catch {}
  const titleMatch = rawHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = (titleMatch?.[1] || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const types = new Set();

  const plats = platformInspection?.detectedPlatforms || [];
  const hasEcom = plats.some(p => p.category === 'ecommerce' && p.confidence >= 50);
  const hasNewsletterPlat = plats.some(p => p.category === 'newsletter' && p.confidence >= 50);
  const hasFunnelPlat = plats.some(p => p.category === 'landing_funnel' && p.confidence >= 50);
  const hasEmailForm = (platformInspection?.forms || []).some(f => f.hasEmailInput) ||
    plats.some(p => p.usageRole === 'embedded_form');

  if (pathname === '/' || pathname === '') types.add('main_website');
  if (hasEcom || /add to cart|shopping cart|checkout/i.test(rawHtml)) types.add('ecommerce_store');
  if (/\/products?\/[^/]+/i.test(pathname) || /"@type"\s*:\s*"Product"/i.test(rawHtml)) types.add('product_page');
  if (hasNewsletterPlat || /\/newsletter\b/i.test(pathname) || /\bnewsletter\b/i.test(title)) types.add('newsletter_publication');
  if (/\/subscribe\b|\/join\b|\/newsletter-signup/i.test(pathname) || (hasEmailForm && /newsletter|weekly\s+digest|subscribe\s+to\s+our/i.test(rawHtml))) {
    types.add('newsletter_signup');
  }
  if (hasEmailForm) types.add('email_subscription_form');
  if (/\/webinar|register\s+for\s+(?:the\s+)?webinar|live\s+workshop/i.test(pathname + ' ' + title + ' ' + rawHtml.slice(0, 6000))) {
    types.add('webinar_registration');
  }
  if (/\/(lp|landing|offer|promo|get-started|free-guide|optin|lead-magnet)\b/i.test(pathname) || hasFunnelPlat) {
    types.add('sales_landing_page');
  }
  if (hasEmailForm && /free\s+(?:guide|ebook|checklist|audit|download|template)|claim\s+your|get\s+instant\s+access/i.test(rawHtml.slice(0, 12000))) {
    types.add('lead_capture_page');
  }
  if (/\/(funnel|oto|upsell|order-form|checkout)\b/i.test(pathname) || plats.some(p => ['clickfunnels', 'systeme_io'].includes(p.id))) {
    types.add('sales_funnel');
  }
  if (/\/contact(?:-us)?\b/i.test(pathname)) types.add('contact_page');

  if (!types.size) types.add('main_website');
  return [...types];
}

// ==================== STRUCTURED BUSINESS DATA & LOCATION EVIDENCE ====================

export function extractStructuredBusinessData(html = '', urlStr = '', searchLocation = {}) {
  const rawHtml = String(html || '');
  let base;
  try { base = new URL(urlStr); } catch { base = null; }

  const canonicalMatch =
    rawHtml.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i) ||
    rawHtml.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["']/i);
  let canonicalUrl = '';
  if (canonicalMatch?.[1] && base) {
    try {
      const cu = new URL(canonicalMatch[1].trim(), base);
      if (['http:', 'https:'].includes(cu.protocol)) canonicalUrl = cu.href;
    } catch {}
  }

  // Extract JSON-LD objects safely (no eval!)
  const jsonLdBlocks = [];
  for (const m of rawHtml.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const parsed = JSON.parse(m[1].trim());
      if (Array.isArray(parsed)) jsonLdBlocks.push(...parsed);
      else if (parsed && typeof parsed === 'object') jsonLdBlocks.push(parsed);
    } catch {}
  }

  let registeredLocation = '';
  let jsonLdName = '';
  let jsonLdPhone = '';
  let jsonLdEmail = '';
  for (const blk of jsonLdBlocks) {
    const node = blk['@graph'] && Array.isArray(blk['@graph'])
      ? blk['@graph'].find(n => /Organization|LocalBusiness|Store|Corporation/i.test(String(n?.['@type'] || ''))) || blk
      : blk;
    if (!jsonLdName && typeof node?.name === 'string') jsonLdName = node.name.trim().slice(0, 120);
    if (!jsonLdPhone && typeof node?.telephone === 'string') jsonLdPhone = node.telephone.trim().slice(0, 40);
    if (!jsonLdEmail && typeof node?.email === 'string') jsonLdEmail = node.email.replace(/^mailto:/i, '').trim().toLowerCase();
    const addr = node?.address;
    if (!registeredLocation && addr && typeof addr === 'object') {
      registeredLocation = [addr.streetAddress, addr.addressLocality, addr.addressRegion, addr.addressCountry]
        .filter(v => typeof v === 'string' && v.trim())
        .join(', ')
        .slice(0, 160);
    }
  }

  // Extract internal landing / newsletter / contact / about links
  const detectedLandingPages = new Set();
  const detectedNewsletterPages = new Set();
  let contactPage = '';
  let aboutPage = '';
  if (base) {
    for (const m of rawHtml.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["']/gi)) {
      let target;
      try { target = new URL(m[1].trim(), base); } catch { continue; }
      if (!['http:', 'https:'].includes(target.protocol)) continue;
      const p = target.pathname.toLowerCase();
      const sameOrigin = target.origin === base.origin;
      if (sameOrigin && !contactPage && /\/(contact|get-in-touch|reach-us|support)\b/.test(p)) contactPage = target.href;
      if (sameOrigin && !aboutPage && /\/(about|our-story|company|who-we-are|team)\b/.test(p)) aboutPage = target.href;
      if (/\/(newsletter|subscribe|digest|join-list)\b/.test(p) || /beehiiv\.com|substack\.com|mailchi\.mp|ck\.page|mailerlite\.io/i.test(target.hostname)) {
        if (detectedNewsletterPages.size < 6) detectedNewsletterPages.add(target.href);
      }
      if (/\/(lp|landing|offer|webinar|free-guide|optin|funnel|promo)\b/.test(p) || /unbouncepages\.com|lpages\.co|leadpages\.co|systeme\.io|clickfunnels\.com/i.test(target.hostname)) {
        if (detectedLandingPages.size < 6) detectedLandingPages.add(target.href);
      }
    }
  }

  // Location verification (separate registered/website location from search coverage!)
  const plainText = rawHtml.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const targetState = String(searchLocation.state || '').trim();
  const targetCountry = String(searchLocation.country || '').trim();
  const targetCity = String(searchLocation.city || '').trim();

  let locationConfidence = 25; // Default low confidence when only inferred from search query
  let locationEvidence = 'Matched search query only (unverified on website)';
  const checkStr = (registeredLocation + ' ' + plainText.slice(0, 12000)).toLowerCase();
  if (registeredLocation) {
    locationConfidence = 90;
    locationEvidence = `Structured address on website: ${registeredLocation}`;
  } else if (targetCity && checkStr.includes(targetCity.toLowerCase())) {
    locationConfidence = 80;
    locationEvidence = `Website mentions ${targetCity}`;
  } else if (targetState && checkStr.includes(targetState.toLowerCase())) {
    locationConfidence = 75;
    locationEvidence = `Website mentions ${targetState}`;
  } else if (targetCountry && checkStr.includes(targetCountry.toLowerCase())) {
    locationConfidence = 60;
    locationEvidence = `Website mentions ${targetCountry}`;
  }

  return {
    canonicalUrl,
    jsonLdName,
    jsonLdPhone,
    jsonLdEmail,
    registeredLocation: registeredLocation || null,
    serviceCoverage: [targetCity, targetState, targetCountry].filter(Boolean).join(', ') || 'Online',
    locationConfidence,
    locationEvidence,
    contactPage: contactPage || null,
    aboutPage: aboutPage || null,
    detectedLandingPages: [...detectedLandingPages],
    detectedNewsletterPages: [...detectedNewsletterPages]
  };
}

// ==================== EXPLAINABLE LEAD RELEVANCE SCORING ====================

export function computeExplainableRelevanceScore(business = {}, context = {}) {
  const breakdown = {
    industryMatch: 0,       // max 20
    locationMatch: 0,       // max 15
    websiteValidity: 0,     // max 15
    platformVerification: 0,// max 20
    contactAvailability: 0, // max 15
    businessActivity: 0,    // max 10
    searchQuality: 0        // max 5
  };
  const reasons = [];

  // 1. Industry match (0-20)
  const concepts = expandIndustryConcepts(context.industry || business.industry || '');
  const hay = [business.name, business.industry, business.about, business.website].join(' ').toLowerCase();
  const matchedConcept = concepts.find(c => hay.includes(c.toLowerCase()));
  if (matchedConcept) {
    breakdown.industryMatch = 20;
    reasons.push(`Matches industry concept "${matchedConcept}"`);
  } else if (business.industry) {
    breakdown.industryMatch = 12;
  }

  // 2. Location match (0-15)
  const locConf = Number(business.locationConfidence) || 0;
  if (locConf >= 80) {
    breakdown.locationMatch = 15;
    reasons.push('Location verified on website');
  } else if (locConf >= 60) {
    breakdown.locationMatch = 10;
  } else if (business.city || business.state || business.country) {
    breakdown.locationMatch = 6;
  }

  // 3. Website validity (0-15)
  if (business.website && /^https?:\/\//i.test(business.website)) {
    breakdown.websiteValidity = business.inspected ? 15 : 8;
  }

  // 4. Platform verification (0-20)
  const topConf = Math.max(0, ...(Array.isArray(business.detectedPlatforms) ? business.detectedPlatforms.map(p => Number(p.confidence) || 0) : []));
  if (topConf >= 90) {
    breakdown.platformVerification = 20;
    reasons.push('Strongly verified platform stack (90+)');
  } else if (topConf >= 75) {
    breakdown.platformVerification = 16;
    reasons.push('High-confidence platform detected');
  } else if (topConf >= 50) {
    breakdown.platformVerification = 10;
  }

  // 5. Contact availability (0-15)
  if (business.email && business.phone) {
    breakdown.contactAvailability = 15;
    reasons.push('Public email & phone available');
  } else if (business.email) {
    breakdown.contactAvailability = 12;
    reasons.push('Public business email found');
  } else if (business.phone || business.contactPage) {
    breakdown.contactAvailability = 6;
  }

  // 6. Business activity signals (0-10)
  const hasSocials = Boolean(business.facebook || business.instagram || business.linkedin || business.twitter);
  const hasPages = (business.detectedLandingPages?.length || 0) + (business.detectedNewsletterPages?.length || 0) > 0;
  if (hasSocials && hasPages) breakdown.businessActivity = 10;
  else if (hasSocials || hasPages) breakdown.businessActivity = 6;

  // 7. Search quality (0-5)
  if (['Google web', 'Google (Serper)', 'Tavily web', 'Bing Maps'].includes(business.discoveryProvider)) {
    breakdown.searchQuality = 5;
  } else if (business.discoveryProvider) {
    breakdown.searchQuality = 3;
  }

  const total = Object.values(breakdown).reduce((a, b) => a + b, 0);
  return {
    score: Math.min(100, total),
    grade: total >= 80 ? 'A' : total >= 65 ? 'B' : total >= 50 ? 'C' : 'D',
    breakdown,
    reasons
  };
}

// ==================== MULTI-PAGE DEDUPLICATION & RECORD MERGING ====================

/**
 * Computes a collision-safe deduplication key for a business URL.
 * - Independent domains normalize to root domain (so /lp/offer and /newsletter merge under ONE company!).
 * - Shared platform hosts (e.g. mailchi.mp/brand, substack.com/@writer, site.beehiiv.com, brand.myshopify.com)
 *   preserve subdomain or first path segment so unrelated companies are NEVER merged!
 */
export function normalizeBusinessDedupeKey(item = {}) {
  const rawUrl = item.canonicalUrl || item.website || item.source || '';
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const segments = u.pathname.split('/').filter(Boolean);

    // Subdomain on a shared platform (e.g. glow.myshopify.com, daily.beehiiv.com, brand.substack.com)
    for (const shared of SHARED_PLATFORM_HOSTS) {
      if (host === shared) {
        // Root shared host — MUST scope by first 1–2 path segments so unrelated tenants never collide!
        if (segments.length) return `shared:${host}/${segments.slice(0, 2).join('/').toLowerCase()}`;
        return `shared:${host}:${String(item.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
      }
      if (host.endsWith('.' + shared)) {
        // Dedicated tenant subdomain (e.g. glowskin.myshopify.com) — keep full subdomain!
        return `sub:${host}`;
      }
    }
    return `dom:${host}`;
  } catch {
    const normName = String(item.name || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
    const normLoc = String(item.city || item.state || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
    return normName ? `biz:${normName}:${normLoc}` : '';
  }
}

/**
 * Merges a newly discovered landing/newsletter/product page into an existing business record
 * without overwriting stronger verified fields or duplicating pages.
 */
export function mergeBusinessRecords(existing = {}, incoming = {}) {
  const mergedPages = new Map();
  for (const p of [...(existing.discoveredPages || []), ...(incoming.discoveredPages || [])]) {
    if (p?.url) mergedPages.set(p.url, p);
  }
  if (incoming.website && !mergedPages.has(incoming.website)) {
    mergedPages.set(incoming.website, {
      url: incoming.website,
      pageTypes: incoming.pageTypes || [],
      discoverySource: incoming.discoveryProvider || '',
      discoveryQuery: incoming.discoveryQuery || ''
    });
  }

  // Merge detected platforms keeping highest confidence per platform ID
  const platMap = new Map();
  for (const p of [...(existing.detectedPlatforms || []), ...(incoming.detectedPlatforms || [])]) {
    if (!p?.id) continue;
    const prev = platMap.get(p.id);
    if (!prev || (Number(p.confidence) || 0) > (Number(prev.confidence) || 0)) {
      platMap.set(p.id, p);
    }
  }
  const detectedPlatforms = [...platMap.values()].sort((a, b) => (b.confidence || 0) - (a.confidence || 0));

  const mergeList = (a = [], b = [], max = 12) => [...new Set([...(a || []), ...(b || [])].filter(Boolean))].slice(0, max);
  const preferredWebsite = (existing.mainWebsiteResolved && existing.website)
    ? existing.website
    : (incoming.mainWebsiteResolved && incoming.website)
      ? incoming.website
      : (existing.website || incoming.website || '');

  return {
    ...existing,
    website: preferredWebsite,
    name: existing.name && existing.name.length >= 3 ? existing.name : (incoming.name || existing.name),
    email: existing.email || incoming.email || '',
    phone: existing.phone || incoming.phone || '',
    contactPage: existing.contactPage || incoming.contactPage || null,
    aboutPage: existing.aboutPage || incoming.aboutPage || null,
    facebook: existing.facebook || incoming.facebook || '',
    instagram: existing.instagram || incoming.instagram || '',
    linkedin: existing.linkedin || incoming.linkedin || '',
    twitter: existing.twitter || incoming.twitter || '',
    hostedLandingPageUrl: existing.hostedLandingPageUrl || incoming.hostedLandingPageUrl || '',
    mainWebsiteResolved: Boolean(existing.mainWebsiteResolved || incoming.mainWebsiteResolved),
    mainWebsiteResolution: existing.mainWebsiteResolution || incoming.mainWebsiteResolution || null,
    suggestedMainWebsite: existing.suggestedMainWebsite || incoming.suggestedMainWebsite || '',
    platformLinkEvidence: existing.platformLinkEvidence || incoming.platformLinkEvidence || null,
    businessModel: existing.businessModel || incoming.businessModel || null,
    suggestedFolder: existing.suggestedFolder || incoming.suggestedFolder || '',
    semanticFitScore: Number.isFinite(existing.semanticFitScore) ? existing.semanticFitScore : (Number.isFinite(incoming.semanticFitScore) ? incoming.semanticFitScore : undefined),
    detectedPlatforms,
    pageTypes: mergeList(existing.pageTypes, incoming.pageTypes, 12),
    detectedLandingPages: mergeList(existing.detectedLandingPages, incoming.detectedLandingPages, 12),
    detectedNewsletterPages: mergeList(existing.detectedNewsletterPages, incoming.detectedNewsletterPages, 12),
    discoveredPages: [...mergedPages.values()].slice(0, 15),
    discoverySources: mergeList(
      existing.discoverySources || (existing.discoveryProvider ? [existing.discoveryProvider] : []),
      incoming.discoverySources || (incoming.discoveryProvider ? [incoming.discoveryProvider] : []),
      8
    )
  };
}
