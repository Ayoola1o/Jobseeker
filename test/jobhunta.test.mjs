import { test } from 'node:test';
import { assessLead, industryAngle, normalizeLeadProfiles } from '../public/qualification.mjs';
import {
  googleQueries,
  platformFootprintQueries,
  businessKeys,
  websiteIdentity,
  PLATFORM_DISCOVERY_GROUPS,
  SOCIAL_DIRECTORY_PACKS,
  LAUNCH_DOMAIN_MODES,
  REDDIT_SUBREDDIT_PACKS,
  classifyRentedOrIntermediaryUrl,
  isLandingPageBuilderHost,
  isHostedFunnelOrNewsletterUrl,
  extractHostedTenantSlug,
  rankMainWebsiteCandidates,
  getRootDomain,
  resolveMainWebpage,
  resolveCanonicalDomain,
  attachWebsiteHierarchy
} from '../public/discovery.mjs';
import assert from 'node:assert/strict';
import { readBusinessCsv, writeBusinessCsv, writeDiscoveredBusinessCsv, getVerifiedEmailsForExport } from '../public/csv.mjs';
import {
  DEFAULT_STARTER_TAGS,
  getTagPalette,
  normalizeCustomTags,
  normalizeLeadTagIds,
  getLeadTags,
  countLeadsByTag,
  matchesTagFilter,
  buildTagSearchText
} from '../public/tags.mjs';
import {
  detectPlatform,
  analyzePageAudit,
  analyzeGoogleBusinessPresence,
  generateClientOutreach,
  generateLeadSolutionPack,
  buildSolutionPackHtml,
  PERSONA_CATALOG,
  getActivePersonaModules
} from '../public/audit.mjs';
import {
  extractSignatureDetails,
  computeIntentSignals,
  scoreLead,
  SALES_SEQUENCES_CATALOG,
  generateColdCallPlaybook,
  STARTER_LEADGEN_TIPS
} from '../public/intelligence.mjs';
import {
  PLATFORM_REGISTRY,
  expandIndustryConcepts,
  selectPrioritizedPlatformsForIndustry,
  expandLocationContext,
  generateDiscoveryQueries,
  translateQueryForProvider,
  QueryYieldLearner,
  inspectHtmlForPlatforms,
  classifyPageTypes,
  extractStructuredBusinessData,
  computeExplainableRelevanceScore,
  normalizeBusinessDedupeKey,
  mergeBusinessRecords
} from '../public/platform-engine.mjs';
import {
  extractMessageBody,
  outreachMessageKind,
  extractEmailsFromHtml,
  extractSocialsFromHtml,
  extractWebsiteInsights,
  detectPlatformAndTech,
  buildLeadIntelligence,
  buildRawMimeMessage,
  parseBingMapsHtml,
  parseBingWebSearchHtml,
  parseBingRssXml,
  parseDuckDuckGoHtml,
  parseCrtShCertificates,
  classifyRedditPostIntent,
  decodeCloudflareEmail,
  rankDiscoveredEmails,
  getMaxSearchPagesForTier,
  getSearchOffsets,
  resolveSearchLocations,
  hashPassword,
  verifyPassword,
  USER_TIERS,
  SUPER_ADMIN_EMAIL,
  isAdminUser,
  getEffectiveTierCatalog,
  computeAdminOverview,
  upsertB2bCompanyRecord,
  b2bRecordKey,
  SCRAPE_CHUNK_BUDGET_MS,
  createScrapeContinuationToken,
  verifyScrapeContinuationToken,
  buildScrapeStagePlan,
  streamSearch,
  CRON_SAFE_BUDGET_MS,
  PAUSED_BATCH_SENTINEL_ISO,
  JOBS_PER_CRON_INVOCATION,
  normalizeResearchConfig,
  normalizeResearchBatches,
  previewFolderResearch,
  computeFolderBatchRollups,
  computeResearchCapacityForecast,
  classifyResearchAttention,
  isJobPausedByBatches,
  runResearchJob,
  attachResearchReceipts,
  validateResearchDraft,
  isPrivateAddress,
  assertSafePublicUrl,
  safeFetchPublicPage,
  inspectBusinessWebsite,
  getUserQuotaStatus,
  getAdvancedSearchUsage,
  tryReserveOmnichannelQuota,
  computePaystackPlanAmount,
  inferUsdFromPaystackPayment,
  detectUserCurrency,
  PAYSTACK_SUPPORTED_CURRENCIES,
  verifyPaystackSignature,
  verifyTimingSafeString,
  PAID_TIER_KEYS,
  industries,
  processBillingWebhookEvent,
  ANNUAL_BILLING_DISCOUNT,
  normalizeBillingCycle,
  logPaystackEvent,
  findValidDiscountVoucher,
  getPublicActivePromoBanner,
  recordVoucherUseOnState,
  detectEcommerceWebsite,
  extractFooterAndContactCandidates
} from '../server.mjs';
import { advanceAgentRun, pauseAgentRun, cancelAgentRun } from '../agents/orchestrator.mjs';
import { detectEcommerceStorefront, crawlBusinessWebsite } from '../agents/crawlee-site-crawler.mjs';
import { planBusinessInvestigation } from '../agents/task-planner.mjs';

test('research receipts restore confirmed sends and leave unrelated drafts ready', () => {
  const created = '2026-11-30T06:00:00Z';
  const time = Date.parse('2026-11-30T08:00:00Z');
  const contact = { email: 'hello@business.example' };
  const jobs = [
    { fingerprint: 'exact', stage: 'ready', created_at: created, dossier: { contact } },
    { fingerprint: 'unsent', stage: 'ready', created_at: created, dossier: { contact } },
    { fingerprint: 'legacy', stage: 'sent', created_at: created, business: { id: 'saved-lead' }, dossier: { contact } }
  ];
  const registration = { time, recipient: contact.email, mailbox: 'sender@example.com', subject: 'Actual sent subject' };
  const [exact, unsent, legacy] = attachResearchReceipts(jobs, {
    'exact-thread': { ...registration, messageId: 'gmail-1', researchFingerprint: 'exact' },
    'legacy-thread': { ...registration, messageId: 'gmail-2', leadId: 'saved-lead' },
    'other-thread': { ...registration, messageId: 'gmail-3', leadId: 'other-lead' }
  });
  assert.equal(exact.stage, 'sent');
  assert.equal(exact.receipt.subject, 'Actual sent subject');
  assert.equal(unsent.stage, 'ready');
  assert.equal(unsent.receipt, undefined);
  assert.equal(legacy.receipt.threadId, 'legacy-thread');
});

test('outreach separates client replies, delivery failures and automatic messages', () => {
  const registration = { recipient: 'client@example.com' };
  assert.equal(outreachMessageKind({ sent: true, to: 'Client <CLIENT@example.com>' }, registration), 'sent');
  assert.equal(outreachMessageKind({ sent: true, to: 'other@example.com' }, registration), 'unrelated');
  assert.equal(outreachMessageKind({ from: 'Client <client@example.com>' }, registration), 'reply');
  assert.equal(outreachMessageKind({ from: 'client@example.com', autoSubmitted: 'auto-replied' }, registration), 'automatic');
  assert.equal(outreachMessageKind({ from: 'mailer-daemon@example.com' }, registration), 'bounce');
  assert.equal(outreachMessageKind({ from: 'different@example.com' }, registration), 'review');
});

test('lead qualification distinguishes industry fit, platform evidence and contactability', () => {
  const [profile] = normalizeLeadProfiles([{ folder: ' Skincare ', industry: 'skincare',
    platform: 'Shopify', requireContact: true, exclude: 'directory', templateId: 'intro' }]);
  assert.equal(profile.folder, 'skincare');
  assert.equal(profile.templateId, 'intro');
  const lead = { name: 'Glow', industry: 'Skincare store', platform: 'Shopify',
    platformConfidence: 'Confirmed', email: 'hello@glow.example' };
  assert.equal(assessLead(lead, profile).fit, 'Matches target');
  assert.equal(assessLead({ ...lead, platformConfidence: 'Likely' }, profile).fit, 'Needs research');
  assert.equal(assessLead({ ...lead, suppressed: ['HELLO@GLOW.EXAMPLE'] }, profile).fit, 'Needs research');
  assert.equal(assessLead({ ...lead, name: 'Store directory' }, profile).fit, 'Excluded');
  assert.equal(assessLead({ ...lead, industry: 'Dentists' }, profile).fit, 'Outside target');
  assert.match(industryAngle(lead, profile), /repeat customers/);
  assert.match(industryAngle({ industry: 'Dentists' }), /book appointments/);
});

test('platform discovery generates hosted and custom-domain queries and preserves separate branches', () => {
  const queries = googleQueries('skin care', '', 'Shopify', true);
  assert.ok(queries[0].startsWith('site:myshopify.com'));
  assert.match(queries[1], /"add to cart"/);
  const both = googleQueries('skin care', 'Ikeja', 'Shopify', 'both');
  assert.deepEqual(both, [
    '"skin care" "Ikeja" -jobs -vacancies',
    'site:myshopify.com "skin care" "Ikeja" -jobs -vacancies',
    '"skin care" "Ikeja" "add to cart" -jobs -vacancies'
  ]);
  const first = { id: 'one', name: 'Clinic', city: 'Ikeja', address: '12 Allen Ave', website: 'https://clinic.example' };
  const second = { ...first, id: 'two', address: '18 Allen Ave' };
  assert.equal(businessKeys(first, false).some(key => businessKeys(second, false).includes(key)), false);
  assert.ok(businessKeys(first, true).some(key => businessKeys(second, true).includes(key)));

  const hosted = detectPlatformAndTech('', 'https://newsletter.beehiiv.com');
  assert.equal(hosted.platform, 'Beehiiv');
  assert.equal(hosted.platformConfidence, 'Confirmed');
  const marketing = detectPlatformAndTech('<script src="https://js.hs-scripts.com/123.js"></script>');
  assert.equal(marketing.platformConfidence, 'Unknown');
  assert.ok(marketing.techStack.includes('HubSpot Marketing'));
  assert.equal(detectPlatformAndTech('', 'https://writer.substack.com').platform, 'Substack');
  assert.equal(detectPlatformAndTech('', 'https://creator.ck.page').platform, 'Kit');
  assert.equal(detectPlatformAndTech('', 'https://mailchi.mp/example/newsletter').platform, 'Mailchimp');
  assert.ok(googleQueries('fitness', '', 'Kit', true).some(query => query.startsWith('site:ck.page')));
  const shop = detectPlatformAndTech('<script src="https://cdn.shopify.com/store.js"></script><form action="https://brand.list-manage.com/subscribe"></form>');
  assert.equal(shop.platform, 'Shopify');
  assert.ok(shop.techStack.includes('Mailchimp'));
  assert.ok(detectPlatformAndTech('<script src="https://f.convertkit.com/example.js"></script>').techStack.includes('Kit'));
});

test('CSV import supports standard Jobhunta columns and round-trips via writeBusinessCsv', () => {
  const sampleLeads = [
    {
      name: 'Lagoon Dental Care',
      email: 'hello@lagoondental.ng',
      phone: '+234 800 123 4567',
      website: 'https://lagoondental.ng/',
      about: 'Family dental clinic, open Saturdays',
      industry: 'Dentists',
      address: '12 Allen Ave, Ikeja',
      city: 'Ikeja',
      classification: 'interested',
      due: '2026-11-20',
      source: 'https://www.openstreetmap.org/node/123',
      openHours: 'Open until 5 pm',
      rating: '4.5',
      facebook: 'https://www.facebook.com/lagoondental',
      instagram: 'https://www.instagram.com/lagoondental',
      twitter: 'https://x.com/lagoondental'
    }
  ];

  const csvText = writeBusinessCsv(sampleLeads);
  const { businesses, errors } = readBusinessCsv(csvText);
  assert.equal(errors.length, 0);
  assert.equal(businesses.length, 1);
  assert.equal(businesses[0].name, 'Lagoon Dental Care');
  assert.equal(businesses[0].email, 'hello@lagoondental.ng');
  assert.equal(businesses[0].about, 'Family dental clinic, open Saturdays');
  assert.equal(businesses[0].classification, 'interested');
  assert.equal(businesses[0].due, '2026-11-20');
  assert.equal(businesses[0].facebook, 'https://www.facebook.com/lagoondental');
  assert.equal(businesses[0].instagram, 'https://www.instagram.com/lagoondental');
  assert.equal(businesses[0].twitter, 'https://x.com/lagoondental');
});

test('CSV import supports Bing Maps Scraper (mapleedsscapper) format and cleans placeholders', () => {
  const bingCsv = [
    'ID,Name,Address,Category,Website,Phone,Emails,Bing Maps URL',
    '1,"Sunrise Bakery","45 Marina Rd",Bakeries,sunrisebakery.com,+23480999,"info@sunrisebakery.com,sales@sunrisebakery.com",https://www.bing.com/maps?osid=1',
    '2,"Apex Motors","10 Broad St",Car repair,apexmotors.ng,+23480111,"***PRO***",https://www.bing.com/maps?osid=2',
    '3,"Upgrade to Pro plan for unlimited scraping!",,,,,,'
  ].join('\r\n');

  const { businesses, errors } = readBusinessCsv(bingCsv);
  assert.equal(errors.length, 0);
  assert.equal(businesses.length, 2);
  assert.equal(businesses[0].name, 'Sunrise Bakery');
  assert.equal(businesses[0].industry, 'Bakeries');
  assert.equal(businesses[0].email, 'info@sunrisebakery.com');
  assert.equal(businesses[0].website, 'https://sunrisebakery.com/');
  assert.equal(businesses[1].name, 'Apex Motors');
  assert.equal(businesses[1].email, '');
});

test('parseBingMapsHtml extracts data-entity JSON, openHours, rating, and Bing Maps URL like mapleedsscapper', () => {
  const entityPayload = JSON.stringify({
    entity: {
      id: 'ypid:YN7EB4C1F617D5A121',
      title: 'Luxe Dental Clinic',
      address: 'Oba Aladejobi St, Ikeja',
      primaryCategoryName: 'Dentist',
      phone: '0904 437 4007',
      website: 'https://www.luxedental.com.ng/',
      openHoursText: 'Open until 5 pm',
      infoboxHtml: '<div class="bm_ib_ratings"><span class="csrc"><span class="sw_st"></span><span class="sw_st"></span><span class="sw_st"></span><span class="sw_st"></span><span class="sw_sth"></span></span> (24)</div>'
    },
    routablePoint: { latitude: 6.5855, longitude: 3.3494 }
  }).replace(/"/g, '&quot;');

  const html = `<li><a class="listings-item" data-entity="${entityPayload}"><div><span class="opHours"><span>Open · Closes 17:00</span></span></div></a></li>`;
  const parsed = parseBingMapsHtml(html, 'Dentists', 'Ikeja');
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].id, 'ypid:YN7EB4C1F617D5A121');
  assert.equal(parsed[0].name, 'Luxe Dental Clinic');
  assert.equal(parsed[0].phone, '0904 437 4007');
  assert.equal(parsed[0].website, 'https://www.luxedental.com.ng/');
  assert.equal(parsed[0].rating, '4.5');
  assert.equal(parsed[0].openHours, 'Open · Closes 17:00');
  assert.match(parsed[0].source, /^https:\/\/www\.bing\.com\/maps\?cp=6\.5855%7E3\.3494/);
});

test('extractMessageBody parses HTML-only Gmail messages cleanly', () => {
  const htmlContent = '<html><head><style>body{color:red}</style></head><body><p>Hello <b>Alex</b>,</p><p>We would love to chat!<br>Call us &amp; let us know.</p></body></html>';
  const payload = {
    mimeType: 'text/html',
    body: {
      data: Buffer.from(htmlContent, 'utf8').toString('base64url')
    }
  };
  const text = extractMessageBody(payload, 'snippet fallback');
  assert.match(text, /Hello Alex,/);
  assert.match(text, /We would love to chat!\nCall us & let us know\./);
  assert.ok(!text.includes('<p>'));
});

test('extractEmailsFromHtml and extractSocialsFromHtml extract emails and social profiles cleanly', () => {
  const html = `
    <html>
      <body>
        <a href="mailto:Contact@BrightSmileClinic.com?subject=Hello">Email Us</a>
        <img src="banner@2x.png" />
        <p>Or reach out to support@brightsmileclinic.com or test@example.com.</p>
        <a href="https://www.facebook.com/tr?id=12345&ev=PageView">Pixel</a>
        <a href="https://www.facebook.com/brightsmileclinic">FB</a>
        <a href="https://www.instagram.com/brightsmile_ng">IG</a>
        <a href="https://x.com/brightsmile">X</a>
      </body>
    </html>
  `;
  const emails = extractEmailsFromHtml(html);
  assert.deepEqual(emails, ['contact@brightsmileclinic.com', 'support@brightsmileclinic.com']);
  const socials = extractSocialsFromHtml(html);
  assert.equal(socials.facebook, 'https://www.facebook.com/brightsmileclinic');
  assert.equal(socials.instagram, 'https://www.instagram.com/brightsmile_ng');
  assert.equal(socials.twitter, 'https://x.com/brightsmile');
});

test('Expanded industry catalog has over 20 presets', () => {
  assert.ok(Object.keys(industries).length >= 20);
});

test('extractWebsiteInsights and buildLeadIntelligence extract about info, digital signals, gaps, and pitch', () => {
  const html = `
    <html>
      <head>
        <title>Downtown Pharmacy | Prescription & Wellness in NYC</title>
        <meta name="description" content="Downtown Pharmacy provides fast prescription delivery and compounding services in Lower Manhattan." />
      </head>
      <body>
        <h1>Downtown Pharmacy NYC</h1>
        <h2>Same-Day Prescription Delivery</h2>
        <p>We are an independent neighborhood pharmacy serving Lower Manhattan with personalized care, vaccinations, and free local delivery.</p>
      </body>
    </html>
  `;
  const insights = extractWebsiteInsights(html, 'https://downtownpharmacy.com');
  assert.equal(insights.siteTitle, 'Downtown Pharmacy | Prescription & Wellness in NYC');
  assert.match(insights.aboutSummary, /independent neighborhood pharmacy/);
  assert.equal(insights.signals.https, true);
  assert.equal(insights.signals.hasMetaDescription, true);

  const brief = buildLeadIntelligence({
    name: 'Downtown Pharmacy',
    industry: 'Pharmacies',
    city: 'New York',
    rating: '4',
    ratingInfo: 'Yelp (38)',
    website: 'https://downtownpharmacy.com',
    ...insights
  }, { senderName: 'Ayoola', senderService: 'automated patient booking & local SEO' });

  assert.ok(brief.gaps.length >= 1);
  assert.match(brief.pitchSubject, /Downtown Pharmacy/);
  assert.match(brief.pitchBody, /Ayoola/);
});

test('detectPlatformAndTech detects Shopify stores, theme, currency, and installed apps', () => {
  const shopifyHtml = `
    <html>
      <head>
        <link href="https://cdn.shopify.com/s/files/1/0001/assets/base.css" rel="stylesheet">
        <script>
          Shopify.shop = "glow-skincare-ng.myshopify.com";
          Shopify.theme = {"name":"Dawn","id":123};
          Shopify.currency = {"active":"USD","rate":"1.0"};
        </script>
        <script src="https://static.klaviyo.com/onsite/js/klaviyo.js"></script>
        <script src="https://connect.facebook.net/en_US/fbevents.js"></script>
      </head>
      <body></body>
    </html>
  `;
  const detected = detectPlatformAndTech(shopifyHtml);
  assert.equal(detected.platform, 'Shopify');
  assert.equal(detected.shopifyMeta.myshopifyDomain, 'glow-skincare-ng.myshopify.com');
  assert.equal(detected.shopifyMeta.themeName, 'Dawn');
  assert.equal(detected.shopifyMeta.currency, 'USD');
  assert.ok(detected.techStack.includes('Klaviyo'));
  assert.ok(detected.techStack.includes('Meta Pixel'));
});

test('resolveSearchLocations expands a State into constituent sub-cities for bit-by-bit scraping', async () => {
  const lagosCities = await resolveSearchLocations('Lagos State');
  assert.ok(lagosCities.length >= 8);
  assert.ok(lagosCities.some(c => c.startsWith('Ikeja')));
  assert.ok(lagosCities.some(c => c.startsWith('Lekki')));

  const texasCities = await resolveSearchLocations('Texas');
  assert.ok(texasCities.length >= 6);
  assert.ok(texasCities.some(c => c.startsWith('Houston')));
});

test('hashPassword and verifyPassword securely hash and verify user passwords', () => {
  const hash = hashPassword('MySecretPass123!');
  assert.ok(hash.includes(':'));
  assert.equal(verifyPassword('MySecretPass123!', hash), true);
  assert.equal(verifyPassword('WrongPassword', hash), false);
});

test('USER_TIERS and getUserQuotaStatus enforce Basic through Diamond limits with updated email quotas', () => {
  assert.equal(USER_TIERS.basic.dailySearchLimit, 10);
  assert.equal(USER_TIERS.basic.dailyResultLimit, 50);
  assert.equal(USER_TIERS.basic.dailyEmailLimit, 150);
  assert.equal(USER_TIERS.basic.level, 1);

  assert.equal(USER_TIERS.silver.dailySearchLimit, 40);
  assert.equal(USER_TIERS.silver.dailyResultLimit, 300);
  assert.equal(USER_TIERS.silver.dailyEmailLimit, 300);
  assert.equal(USER_TIERS.silver.level, 2);

  assert.equal(USER_TIERS.gold.dailySearchLimit, 150);
  assert.equal(USER_TIERS.gold.dailyResultLimit, 1000);
  assert.equal(USER_TIERS.gold.dailyEmailLimit, 500);
  assert.equal(USER_TIERS.gold.level, 3);

  assert.equal(USER_TIERS.premium.dailySearchLimit, 500);
  assert.equal(USER_TIERS.premium.dailyResultLimit, 4000);
  assert.equal(USER_TIERS.premium.dailyEmailLimit, 700);
  assert.equal(USER_TIERS.premium.level, 4);

  assert.equal(USER_TIERS.diamond.dailySearchLimit, null);
  assert.equal(USER_TIERS.diamond.dailyResultLimit, null);
  assert.equal(USER_TIERS.diamond.dailyEmailLimit, 1000);
  assert.equal(USER_TIERS.diamond.level, 5);

  const diamondStatus = getUserQuotaStatus({ tier: 'diamond\r\n', searches_today: 999, emails_today: 500 });
  assert.equal(diamondStatus.tier, 'diamond');
  assert.equal(diamondStatus.level, 5);
  assert.equal(diamondStatus.dailySearchLimit, null);
  assert.equal(diamondStatus.dailyEmailLimit, 1000);

  const philipStatus = getUserQuotaStatus({ email: 'philipibitade@gmail.com', tier: 'basic' });
  assert.equal(philipStatus.tier, 'diamond');
  assert.equal(philipStatus.level, 5);

  const today = new Date().toISOString().slice(0, 10);
  assert.equal(getUserQuotaStatus({ tier: 'basic', usage_date: today, results_today: 49 }).resultsToday, 49);
  assert.equal(getUserQuotaStatus({ tier: 'basic', usage_date: '2020-01-01', results_today: 50 }).resultsToday, 0);
});

test('buildLeadIntelligence incorporates user-spotted issues into a detailed lead-generation email', () => {
  const brief = buildLeadIntelligence(
    { name: 'Glow Skincare', industry: 'Cosmetics & Skincare', city: 'Lagos', website: 'https://glow.example.com', signals: { https: true, hasBookingOrForm: false } },
    { senderName: 'Ayoola', senderService: 'Shopify CRO & lead generation' },
    'Mobile checkout button is cut off\nHomepage hero image loads slowly',
    'We also recorded a free 2-minute video audit walking through your mobile checkout'
  );
  assert.ok(brief.gaps[0].includes('Mobile checkout button is cut off'));
  assert.ok(brief.gaps[1].includes('Homepage hero image loads slowly'));
  assert.ok(brief.pitchBody.includes('Mobile checkout button is cut off'));
  assert.ok(brief.pitchBody.includes('Homepage hero image loads slowly'));
  assert.ok(brief.pitchBody.includes('Social Media Presence:'));
  assert.ok(!brief.pitchBody.includes('Lack of Social Media Presence'), 'Unscanned social data must not become a finding');
  assert.ok(brief.pitchBody.includes('We also recorded a free 2-minute video audit walking through your mobile checkout.'));
  assert.ok(brief.pitchBody.length > 500, 'Expected detailed multi-paragraph outreach email with all business data');
});

test('buildRawMimeMessage creates multipart/mixed MIME email with image and file attachments', () => {
  const pngB64 = Buffer.from('fake-png-bytes').toString('base64');
  const pdfB64 = Buffer.from('fake-pdf-bytes').toString('base64');
  const rawB64Url = buildRawMimeMessage({
    from: 'sender@example.com',
    to: 'lead@example.com',
    encodedSubject: '=?UTF-8?B?VGVzdA==?=',
    body: 'Hello with attachments!',
    attachments: [
      { filename: 'audit.png', mimeType: 'image/png', dataBase64: pngB64 },
      { filename: 'proposal.pdf', mimeType: 'application/pdf', dataBase64: pdfB64 }
    ]
  });
  const decoded = Buffer.from(rawB64Url, 'base64url').toString('utf8');
  assert.ok(decoded.includes('Content-Type: multipart/mixed; boundary="jobhunta_'));
  assert.ok(decoded.includes('Content-Type: image/png; name="audit.png"'));
  assert.ok(decoded.includes('Content-Disposition: attachment; filename="audit.png"'));
  assert.ok(decoded.includes('Content-Type: application/pdf; name="proposal.pdf"'));
  assert.ok(decoded.includes(pngB64));
  assert.ok(decoded.includes(pdfB64));
});

test('parseBingWebSearchHtml extracts site:myshopify.com and custom-domain stores from Bing web results', () => {
  const sampleHtml = `
    <ol id="b_results">
      <li class="b_algo">
        <h2><a href="https://lagosglow.myshopify.com/collections/all">Lagos Glow Skincare | Official Store</a></h2>
        <div class="b_caption"><p>Natural organic skincare products shipped across Lagos and Nigeria.</p></div>
      </li>
      <li class="b_algo">
        <h2><a href="https://www.bing.com/ck/a?!&&p=123&u=a1aHR0cHM6Ly92ZWx2ZXRib3V0aXF1ZS5jb20v">Velvet Boutique - Fashion &amp; Apparel</a></h2>
        <div class="b_caption"><p>Add to cart and shop our latest dresses.</p></div>
      </li>
    </ol>
  `;
  const results = parseBingWebSearchHtml(sampleHtml, 'Cosmetics & Skincare', 'Lagos', 1, 1, 'site:myshopify.com "Cosmetics & Skincare" "Lagos"');
  assert.equal(results.length, 2);
  assert.equal(results[0].name, 'Lagos Glow Skincare');
  assert.equal(results[0].website, 'https://lagosglow.myshopify.com');
  assert.equal(results[0].platform, 'Shopify');
  assert.equal(results[0].shopifyMeta?.myshopifyDomain, 'lagosglow.myshopify.com');
  assert.equal(results[1].name, 'Velvet Boutique');
  assert.equal(results[1].website, 'https://velvetboutique.com');
});

test('detectPlatform, analyzePageAudit, and generateClientOutreach perform multi-layer audit and generate outreach variants', () => {
  const sampleHtml = `
    <!doctype html>
    <html>
      <head>
        <title>Short</title>
        <script src="https://cdn.shopify.com/s/files/1/shop.js"></script>
        <script src="http://insecure.example.com/jquery-1.11.3.min.js"></script>
      </head>
      <body>
        <img src="/hero.jpg">
        <form><input type="text"></form>
      </body>
    </html>
  `;
  const stack = detectPlatform(sampleHtml, 'https://demo.myshopify.com', {});
  assert.equal(stack.platform, 'Shopify');
  assert.ok(stack.cms.includes('Shopify'));

  const audit = analyzePageAudit({
    url: 'https://demo.myshopify.com',
    status: 200,
    ttfbMs: 950,
    headers: {},
    html: sampleHtml,
    robotsTxtOk: false,
    sitemapXmlOk: false,
    brokenLinks: [{ url: 'https://demo.myshopify.com/dead', status: 404 }],
    brokenAssets: []
  });
  assert.ok(audit.overallScore < 85);
  assert.ok(audit.counts.critical >= 3);
  assert.ok(audit.findings.some(f => f.category === 'bugs' && f.title.includes('viewport')));
  assert.ok(audit.findings.some(f => f.category === 'bugs' && f.title.includes('broken internal')));
  assert.ok(audit.findings.some(f => f.category === 'seo' && f.title.includes('meta name="description"')));
  assert.ok(audit.findings.some(f => f.category === 'performance' && f.title.includes('render-blocking')));
  assert.ok(audit.findings.some(f => f.category === 'security' && f.title.includes('mixed-content')));

  const outreach = generateClientOutreach(audit, { name: 'Demo Shop', city: 'Lagos', industry: 'Fashion' }, { senderName: 'Ayoola', senderService: 'Shopify CRO' });
  assert.ok(outreach.executiveSummary.includes('Demo Shop (Platform: Shopify'));
  assert.ok(outreach.executiveSummary.includes('Socials: None linked'));
  assert.ok(outreach.variants.coldEmail.body.includes('Shopify'));
  assert.ok(outreach.variants.detailedEmail.body.length > 250);
  assert.ok(outreach.variants.dmMessage.includes('Demo Shop'));
  assert.ok(outreach.variants.loomTalkingPoints.includes('Finding #1'));

  const solutionPack = generateLeadSolutionPack(
    { name: 'Demo Shop', city: 'Lagos', industry: 'Fashion', platform: 'Shopify', searchRank: 28, auditReport: audit, userSpottedIssues: 'Checkout button hidden on mobile' },
    { senderName: 'Ayoola', senderService: 'Shopify CRO' }
  );
  assert.equal(solutionPack.phases.length, 4);
  assert.ok(solutionPack.matrix.length >= 4);
  assert.ok(solutionPack.replyProposalBody.includes('PHASE 1'));
  assert.ok(solutionPack.replyProposalBody.includes('PHASE 4'));
  const htmlDoc = buildSolutionPackHtml(solutionPack, { name: 'Demo Shop', auditReport: audit }, { senderName: 'Ayoola' });
  assert.ok(htmlDoc.includes('Client Solution Pack &amp; 4-Phase Growth Roadmap'));
});

test('6 Personas filter AI pitches, audit outreach, and solution packs to persona core modules and enforce Added Tools checkbox tier limits', () => {
  assert.equal(PERSONA_CATALOG.length, 6);
  const sampleLead = {
    name: 'Apex Dental Studio',
    industry: 'Dentists',
    city: 'Lagos',
    website: 'https://apexdental.example.com',
    searchRank: 27,
    searchPage: 3,
    rating: '3.9',
    signals: {
      https: false,
      hasMetaDescription: false,
      hasBookingOrForm: false,
      hasChatWidget: false,
      hasAnalytics: false
    }
  };

  // 1. Web Developer persona (only web_tech by default — no social media or paid ad pixel noise)
  const webDevBrief = buildLeadIntelligence(sampleLead, {
    senderName: 'Ayoola',
    persona: 'web_dev',
    addedTools: []
  }, '', '', 5);
  assert.equal(webDevBrief.personaId, 'web_dev');
  assert.deepEqual(webDevBrief.activeModuleKeys, ['web_tech']);
  assert.ok(webDevBrief.pitchBody.includes('HTTPS'));
  assert.ok(!webDevBrief.pitchBody.includes('Lack of Social Media Presence'), 'Web Dev pitch should not include Social Media gaps when unchecked');
  assert.ok(!webDevBrief.pitchBody.includes('Missing Ad & Conversion Tracking Pixels'), 'Web Dev pitch should not include Digital Marketing pixel gaps when unchecked');

  // 2. Digital Marketer persona (only ads_funnel by default)
  const marketerBrief = buildLeadIntelligence(sampleLead, {
    senderName: 'Ayoola',
    persona: 'digital_marketer',
    addedTools: []
  }, '', '', 5);
  assert.equal(marketerBrief.personaId, 'digital_marketer');
  assert.deepEqual(marketerBrief.activeModuleKeys, ['ads_funnel']);
  assert.ok(marketerBrief.pitchBody.includes('Missing Ad & Conversion Tracking Pixels'));
  assert.ok(marketerBrief.pitchBody.includes('Missing Online Lead Capture / Booking Form'));
  assert.ok(!marketerBrief.pitchBody.includes('Lack of Social Media Presence'));

  // 3. Added Tools Checkbox Tier Limits: Basic = 0, Silver = 1, Gold = 2, Premium/Diamond = All
  const requestedExtras = ['social_brand', 'seo_local', 'ads_funnel'];
  const basicState = getActivePersonaModules({ persona: 'web_dev', addedTools: requestedExtras }, 1);
  assert.equal(basicState.addedTools.length, 0);

  const silverState = getActivePersonaModules({ persona: 'web_dev', addedTools: requestedExtras }, 2);
  assert.equal(silverState.addedTools.length, 1);
  assert.deepEqual(silverState.addedTools, ['social_brand']);

  const goldState = getActivePersonaModules({ persona: 'web_dev', addedTools: requestedExtras }, 3);
  assert.equal(goldState.addedTools.length, 2);
  assert.deepEqual(goldState.addedTools, ['social_brand', 'seo_local']);

  const diamondState = getActivePersonaModules({ persona: 'web_dev', addedTools: requestedExtras }, 5);
  assert.equal(diamondState.addedTools.length, 3);

  // When Web Dev checks 'social_brand' on Silver+, Social Media gaps ARE added to their pitch!
  const webDevPlusSocial = buildLeadIntelligence({ ...sampleLead, crawledPages: [sampleLead.website] }, {
    senderName: 'Ayoola',
    persona: 'web_dev',
    addedTools: ['social_brand']
  }, '', '', 2);
  assert.ok(webDevPlusSocial.pitchBody.includes('Social Links Not Detected'));
});

test('Cloudflare cfemail, obfuscated [at]/[dot], JSON-LD, and email ranking work accurately', () => {
  // Encode "founder@glowbrand.co" with XOR key 0x2a -> "2a4c455f444e4f586a4d46455d48584b444e044945"
  const plain = 'founder@glowbrand.co';
  const key = 0x2a;
  const hex = key.toString(16).padStart(2, '0') + [...plain].map(ch => (ch.charCodeAt(0) ^ key).toString(16).padStart(2, '0')).join('');
  assert.equal(decodeCloudflareEmail(hex), plain);

  const html = `
    <html>
      <script type="application/ld+json">{"@type":"LocalBusiness","email":"sales@glowbrand.co"}</script>
      <a class="__cf_email__" data-cfemail="${hex}">[email&#160;protected]</a>
      <p>Contact us at noreply@glowbrand.co or hello [at] glowbrand [dot] co or user@sentry.io</p>
    </html>
  `;
  const extracted = extractEmailsFromHtml(html, 'glowbrand.co');
  assert.ok(extracted.includes('founder@glowbrand.co'));
  assert.ok(extracted.includes('sales@glowbrand.co'));
  assert.ok(extracted.includes('hello@glowbrand.co'));
  assert.ok(!extracted.includes('user@sentry.io'));
  // noreply@ must rank last behind founder/sales/hello
  assert.equal(extracted.at(-1), 'noreply@glowbrand.co');
  assert.ok(['founder@glowbrand.co', 'sales@glowbrand.co', 'hello@glowbrand.co'].includes(extracted[0]));
});

test('Bing RSS, DuckDuckGo Lite, Platform Footprints, Reddit Buyer Filter, and Gold 1/day quota rules work cleanly', () => {
  // 1. Tier Advanced Discovery Limits: Basic=0, Silver=0, Gold=1/day, Premium=null, Diamond=null
  assert.equal(USER_TIERS.basic.dailyAdvancedSearchLimit, 0);
  assert.equal(USER_TIERS.silver.dailyAdvancedSearchLimit, 0);
  assert.equal(USER_TIERS.gold.dailyAdvancedSearchLimit, 1);
  assert.equal(USER_TIERS.premium.dailyAdvancedSearchLimit, null);
  assert.equal(USER_TIERS.diamond.dailyAdvancedSearchLimit, null);

  // 2. Bing RSS XML parser filters directories & extracts clean stores
  const rssXml = `<?xml version="1.0"?><rss><channel>
    <item><title>Aura Skincare | Official Store</title><link>https://auraskincare.myshopify.com/collections/all</link><description>Organic skincare in Austin.</description></item>
    <item><title>Top 10 Skincare on Yelp</title><link>https://www.yelp.com/search?find_desc=skincare</link><description>Directory noise</description></item>
  </channel></rss>`;
  const rssItems = parseBingRssXml(rssXml, 'Skincare', 'Austin', 1, 'site:myshopify.com skincare');
  assert.equal(rssItems.length, 1);
  assert.equal(rssItems[0].platform, 'Shopify');
  assert.equal(rssItems[0].website, 'https://auraskincare.myshopify.com');

  // 3. DuckDuckGo HTML Lite parser decodes uddg= redirect links and skips Yelp/directories
  const ddgHtml = `
    <div class="result__body">
      <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fvelvetcoffee.co%2Fshop&amp;rut=123">Velvet Coffee Roasters - Shop</a>
      <a class="result__snippet">Specialty coffee roasters with Klaviyo newsletter.</a>
    </div>
    <div class="result__body">
      <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.tripadvisor.com%2FRestaurant">TripAdvisor</a>
    </div>
  `;
  const ddgItems = parseDuckDuckGoHtml(ddgHtml, 'Coffee', 'Denver', 1, 'coffee klaviyo');
  assert.equal(ddgItems.length, 1);
  assert.equal(ddgItems[0].website, 'https://velvetcoffee.co');
  assert.equal(ddgItems[0].discoveryProvider, 'DuckDuckGo');

  // 4. Platform & Email-Marketing footprint queries
  assert.ok(PLATFORM_DISCOVERY_GROUPS.length >= 2);
  assert.ok(Object.keys(REDDIT_SUBREDDIT_PACKS).includes('hiring'));
  const klaviyoQueries = platformFootprintQueries('skincare', 'London', 'Klaviyo');
  assert.ok(klaviyoQueries.some(q => /klaviyo/i.test(q)));

  // 5. Reddit Buyer-Intent Classifier accepts [Hiring] & owner pain points, rejects [For Hire] sellers
  const seller = classifyRedditPostIntent('[For Hire] Experienced Shopify & Web Developer ($40/hr)', 'Check my portfolio...', 'For Hire', 'forhire');
  assert.equal(seller.validBuyer, false);

  const buyer = classifyRedditPostIntent('[Hiring] Looking for a Shopify developer to redesign our store ($1,500 budget)', 'Our site is https://lumina-pets.com and email founder@lumina-pets.com', 'Hiring', 'forhire');
  assert.equal(buyer.validBuyer, true);
  assert.equal(buyer.intentType, 'Hiring Now');
  assert.equal(buyer.budgetHint, '$1,500 budget');
  assert.equal(buyer.externalWebsite, 'https://lumina-pets.com');
  assert.equal(buyer.extractedEmail, 'founder@lumina-pets.com');

  const ownerPain = classifyRedditPostIntent('Why is my Shopify store getting traffic from Facebook ads but not converting?', 'We get 400 clicks a day to my store https://nordicgear.shop but 0 sales.', '', 'smallbusiness');
  assert.equal(ownerPain.validBuyer, true);
  assert.equal(ownerPain.intentType, 'Business Pain Point');
  assert.equal(ownerPain.externalWebsite, 'https://nordicgear.shop');
});

test('extractWebsiteInsights captures ogImage, siteImages with missing-alt flags, and keyLinks for AI Research Evidence', () => {
  const sampleHtml = `
    <html>
      <head>
        <title>Bright Smile Dental | Austin TX</title>
        <meta property="og:image" content="https://brightsmile.example/assets/social-share.jpg">
        <link rel="apple-touch-icon" href="/apple-icon.png">
      </head>
      <body>
        <h1>Modern Cosmetic Dentistry in Austin</h1>
        <a href="/book-online">Book Appointment</a>
        <a href="/pricing">Services & Pricing</a>
        <img src="/images/clinic-hero.jpg" alt="Bright Smile Reception">
        <img src="/images/before-after.jpg">
        <img src="/images/pixel.gif" width="1" height="1">
      </body>
    </html>
  `;
  const info = extractWebsiteInsights(sampleHtml, 'https://brightsmile.example');
  assert.equal(info.logoUrl, 'https://brightsmile.example/apple-icon.png');
  assert.equal(info.ogImage, 'https://brightsmile.example/assets/social-share.jpg');
  assert.equal(info.siteImages.length, 2);
  assert.equal(info.siteImages[0].url, 'https://brightsmile.example/images/clinic-hero.jpg');
  assert.equal(info.siteImages[0].missingAlt, false);
  assert.equal(info.siteImages[1].url, 'https://brightsmile.example/images/before-after.jpg');
  assert.equal(info.siteImages[1].missingAlt, true);
  assert.ok(info.keyLinks.some(l => l.url === 'https://brightsmile.example/book-online' && l.label === 'Book Appointment'));
  assert.ok(info.ctaButtons.includes('Book Appointment'));

  // Verify deep schemaTypes + blockingScriptUrls + rich multipart/alternative + attachment MIME
  const deepHtml = `
    <html>
      <head>
        <script type="application/ld+json">{"@type":"DentalClinic","name":"Bright Smile"}</script>
        <script src="https://brightsmile.example/js/render-blocker.js"></script>
        <script src="https://brightsmile.example/js/async-bundle.js" defer></script>
      </head>
      <body><a href="/quote">Get a Free Quote</a></body>
    </html>
  `;
  const deep = extractWebsiteInsights(deepHtml, 'https://brightsmile.example');
  assert.deepEqual(deep.schemaTypes, ['DentalClinic']);
  assert.deepEqual(deep.blockingScriptUrls, ['https://brightsmile.example/js/render-blocker.js']);
  assert.ok(deep.ctaButtons.includes('Get a Free Quote'));

  const rawRich = buildRawMimeMessage({
    from: 'sender@example.com',
    to: 'client@brightsmile.example',
    encodedSubject: 'Audit Report',
    body: 'Plain text audit summary',
    htmlBody: '<div><p>Rich HTML audit summary with <a href="https://brightsmile.example">clickable link</a></p></div>',
    attachments: [
      { filename: 'research-evidence.html', mimeType: 'text/html', dataBase64: Buffer.from('<h1>Proof</h1>').toString('base64') },
      { filename: 'hero-shot.png', mimeType: 'image/png', dataBase64: Buffer.from('fakepng').toString('base64') }
    ]
  });
  const decodedMime = Buffer.from(rawRich, 'base64url').toString('utf8');
  assert.match(decodedMime, /Content-Type: multipart\/mixed/);
  assert.match(decodedMime, /Content-Type: multipart\/alternative/);
  assert.match(decodedMime, /Content-Type: text\/html; charset="UTF-8"/);
  assert.match(decodedMime, /filename="research-evidence\.html"/);
  assert.match(decodedMime, /filename="hero-shot\.png"/);
});

test('Progressive search page depth ladder enforces Basic=8, Silver=11, Gold=15, Premium=19, Diamond=25+ Full', () => {
  assert.equal(getMaxSearchPagesForTier(1), 8);
  assert.equal(getMaxSearchPagesForTier(2), 11);
  assert.equal(getMaxSearchPagesForTier(3), 15);
  assert.equal(getMaxSearchPagesForTier(4), 19);
  assert.equal(getMaxSearchPagesForTier(5), 25);

  assert.equal(USER_TIERS.basic.maxSearchPages, 8);
  assert.equal(USER_TIERS.silver.maxSearchPages, 11);
  assert.equal(USER_TIERS.gold.maxSearchPages, 15);
  assert.equal(USER_TIERS.premium.maxSearchPages, 19);
  assert.equal(USER_TIERS.diamond.maxSearchPages, 25);

  const basicAll = getSearchOffsets('all', false, 1);
  assert.equal(basicAll.at(0).page, 1);
  assert.equal(basicAll.at(-1).page, 8);

  const silverAll = getSearchOffsets('all', false, 2);
  assert.equal(silverAll.at(-1).page, 11);
  const silverLow = getSearchOffsets('low', false, 2);
  assert.equal(silverLow.at(0).page, 3);
  assert.equal(silverLow.at(-1).page, 11);

  const goldDeep = getSearchOffsets('deep_15', false, 3);
  assert.equal(goldDeep.at(0).page, 6);
  assert.equal(goldDeep.at(-1).page, 15);

  const premiumUltra = getSearchOffsets('deep_19', false, 4);
  assert.equal(premiumUltra.at(0).page, 9);
  assert.equal(premiumUltra.at(-1).page, 19);

  const diamondFull = getSearchOffsets('deep_full', false, 5);
  assert.equal(diamondFull.at(0).page, 1);
  assert.equal(diamondFull.at(-1).page, 25);
  assert.equal(diamondFull.at(-1).first, 241);
});

test('Omnichannel discovery packs, intermediary URL classifier, crt.sh parser, and channel-aware Dossier pitches work end-to-end', () => {
  // 1. Discovery packs & marketplace footprint queries
  assert.ok(SOCIAL_DIRECTORY_PACKS.link_in_bio.sites.includes('linktr.ee'));
  assert.ok(SOCIAL_DIRECTORY_PACKS.booking_beauty.sites.includes('booksy.com'));
  assert.ok(LAUNCH_DOMAIN_MODES.both && LAUNCH_DOMAIN_MODES.crt_sh && LAUNCH_DOMAIN_MODES.product_launch);
  assert.equal(REDDIT_SUBREDDIT_PACKS.job_boards.kind, 'job_boards');
  assert.equal(REDDIT_SUBREDDIT_PACKS.ad_funnels.kind, 'ad_funnels');

  const etsyQueries = platformFootprintQueries('candles', 'Austin', 'Etsy Shop');
  assert.ok(etsyQueries[0].startsWith('site:etsy.com/shop'));
  assert.ok(etsyQueries[0].includes('"Austin"'));

  // 2. Intermediary / rented platform URL classifier & multi-tenant identity preservation
  assert.deepEqual(classifyRentedOrIntermediaryUrl('https://linktr.ee/glowstudio'), {
    isIntermediary: true,
    host: 'linktr.ee',
    kind: 'link_in_bio'
  });
  assert.deepEqual(classifyRentedOrIntermediaryUrl('https://boards.greenhouse.io/acmecorp'), {
    isIntermediary: true,
    host: 'boards.greenhouse.io',
    kind: 'job_board'
  });
  assert.deepEqual(classifyRentedOrIntermediaryUrl('https://www.etsy.com/shop/LuxeCandles'), {
    isIntermediary: true,
    host: 'etsy.com',
    kind: 'marketplace'
  });
  assert.deepEqual(classifyRentedOrIntermediaryUrl('https://www.producthunt.com/posts/superflow'), {
    isIntermediary: true,
    host: 'producthunt.com',
    kind: 'launch'
  });
  assert.equal(classifyRentedOrIntermediaryUrl('https://acmedental.com').isIntermediary, false);

  assert.equal(websiteIdentity(new URL('https://linktr.ee/glowstudio')), 'linktr.ee/glowstudio');
  assert.equal(websiteIdentity(new URL('https://boards.greenhouse.io/acmecorp/jobs/123')), 'boards.greenhouse.io/acmecorp');
  assert.equal(websiteIdentity(new URL('https://www.etsy.com/shop/LuxeCandles')), 'etsy.com/shop/LuxeCandles');

  // 3. allowAllHosts preserves Linktree / directory URLs in Bing RSS & DuckDuckGo parsers
  const linkBioRss = `<?xml version="1.0"?><rss><channel>
    <item><title>Glow Brow Studio | Linktree</title><link>https://linktr.ee/glowbrowstudio</link><description>Book lashes &amp; brows in Miami.</description></item>
  </channel></rss>`;
  const parsedBio = parseBingRssXml(linkBioRss, 'Beauty Salon', 'Miami', 1, 'site:linktr.ee "Miami"', true);
  assert.equal(parsedBio.length, 1);
  assert.equal(parsedBio[0].website, 'https://linktr.ee/glowbrowstudio');

  // 4. crt.sh Certificate Transparency parser cleans wildcards and filters infra/staging noise
  const crtRows = [
    { id: 901, name_value: '*.brightdentalclinic.com\nbrightdentalclinic.com', entry_timestamp: '2026-11-26T10:15:00' },
    { id: 902, name_value: 'staging.brightdentalclinic.com', entry_timestamp: '2026-11-27T08:00:00' },
    { id: 903, name_value: 'cdn.cloudflare.net', entry_timestamp: '2026-11-27T09:00:00' },
    { id: 904, name_value: 'lumina-wellness.co', entry_timestamp: '2026-11-27T11:30:00' }
  ];
  const crtLeads = parseCrtShCertificates(crtRows, 'Dental', 'Austin');
  assert.equal(crtLeads.length, 2);
  assert.equal(crtLeads[0].website, 'https://lumina-wellness.co');
  assert.equal(crtLeads[0].channelMeta.channel, 'new_domain');
  assert.equal(crtLeads[0].channelMeta.certIssuedAt, '2026-11-27');
  assert.equal(crtLeads[1].website, 'https://brightdentalclinic.com');

  // 5. Channel-aware Business Dossier intelligence & gap pitches
  const newDomainBrief = buildLeadIntelligence({
    name: 'Lumina Wellness',
    industry: 'Wellness',
    city: 'Austin',
    website: 'https://lumina-wellness.co',
    channelMeta: { channel: 'new_domain', certIssuedAt: '2026-11-27', hasStandaloneSite: true }
  }, { senderName: 'Ayoola' });
  assert.match(newDomainBrief.overview, /newly registered business domain/i);
  assert.ok(newDomainBrief.gaps.some(g => /Brand-New Domain Launch Readiness/i.test(g)));

  const linkBioBrief = buildLeadIntelligence({
    name: 'Glow Brow Studio',
    industry: 'Beauty Salon',
    city: 'Miami',
    website: 'https://linktr.ee/glowbrowstudio',
    signals: { rentedPlatformOnly: true },
    channelMeta: { channel: 'link_in_bio', rentedPlatform: 'linktr.ee', hasStandaloneSite: false }
  }, { senderName: 'Ayoola' });
  assert.match(linkBioBrief.overview, /without a dedicated standalone website/i);
  assert.ok(linkBioBrief.gaps.some(g => /Relying on Rented Platform/i.test(g)));

  const jobBoardBrief = buildLeadIntelligence({
    name: 'Acme Health',
    industry: 'Healthcare SaaS',
    city: 'Remote',
    website: 'https://acmehealth.io',
    discoveryProvider: 'Greenhouse',
    channelMeta: { channel: 'job_board', openRole: 'Senior Shopify & Growth Marketer', hasStandaloneSite: true }
  }, { senderName: 'Ayoola', persona: 'digital_marketer' });
  assert.match(jobBoardBrief.overview, /actively hiring \(Senior Shopify & Growth Marketer\)/i);
  assert.ok(jobBoardBrief.gaps.some(g => /Active Hiring Bottleneck/i.test(g)));
});

test('Omnichannel tier reservation grants unlimited runs to Premium & Diamond, 1/day to Gold, and skips without throwing on Basic/Silver', async () => {
  const basicQuota = getUserQuotaStatus({ tier: 'basic' });
  const silverQuota = getUserQuotaStatus({ tier: 'silver' });
  const goldQuota = getUserQuotaStatus({ tier: 'gold' });
  const premiumQuota = getUserQuotaStatus({ tier: 'premium' });
  const diamondQuota = getUserQuotaStatus({ tier: 'diamond' });

  // Verify getAdvancedSearchUsage preserves null (unlimited) for Premium & Diamond instead of coalescing to 0
  assert.equal(getAdvancedSearchUsage('test-basic-u', basicQuota).limit, 0);
  assert.equal(getAdvancedSearchUsage('test-silver-u', silverQuota).limit, 0);
  assert.equal(getAdvancedSearchUsage('test-gold-u', goldQuota).limit, 1);
  assert.equal(getAdvancedSearchUsage('test-premium-u', premiumQuota).limit, null);
  assert.equal(getAdvancedSearchUsage('test-diamond-u', diamondQuota).limit, null);

  // Basic & Silver skip omnichannel cleanly without throwing
  const basicRes = await tryReserveOmnichannelQuota('test-basic-u', basicQuota);
  assert.equal(basicRes.allowed, false);
  assert.equal(basicRes.reason, 'tier_locked');

  const silverRes = await tryReserveOmnichannelQuota('test-silver-u', silverQuota);
  assert.equal(silverRes.allowed, false);

  // Gold allows 1st run of the day, then gracefully skips 2nd run without throwing
  const goldUser = 'test-gold-run-' + Date.now();
  const goldFirst = await tryReserveOmnichannelQuota(goldUser, goldQuota);
  assert.equal(goldFirst.allowed, true);
  assert.ok(goldFirst.chargedOn);
  const goldSecond = await tryReserveOmnichannelQuota(goldUser, goldQuota);
  assert.equal(goldSecond.allowed, false);
  assert.equal(goldSecond.reason, 'daily_gold_used');

  // Premium & Diamond allow unlimited runs consecutively
  for (let i = 0; i < 5; i++) {
    const premRes = await tryReserveOmnichannelQuota('test-premium-u', premiumQuota);
    assert.equal(premRes.allowed, true);
    assert.equal(premRes.unlimited, true);
    const diaRes = await tryReserveOmnichannelQuota('test-diamond-u', diamondQuota);
    assert.equal(diaRes.allowed, true);
    assert.equal(diaRes.unlimited, true);
  }
});

test('Admin cPanel RBAC, Super-Admin provisioning (admin@jobhunta.com), MRR calculation, and overview metrics work cleanly', async () => {
  assert.equal(SUPER_ADMIN_EMAIL, 'admin@jobhunta.com');
  assert.equal(isAdminUser('admin@jobhunta.com'), true);
  assert.equal(isAdminUser('ADMIN@JOBHUNTA.COM'), true);
  assert.equal(isAdminUser({ email: 'regular-user@example.com' }), false);

  const superQuota = getUserQuotaStatus({ email: 'admin@jobhunta.com', tier: 'basic' });
  assert.equal(superQuota.tier, 'diamond');
  assert.equal(superQuota.level, 5);
  assert.equal(superQuota.dailySearchLimit, null);

  const catalog = getEffectiveTierCatalog();
  assert.equal(catalog.silver.monthlyUsd, 29);
  assert.equal(catalog.gold.monthlyUsd, 79);
  assert.equal(catalog.premium.monthlyUsd, 199);
  assert.equal(catalog.diamond.monthlyUsd, 499);

  const overview = await computeAdminOverview();
  assert.ok(overview.kpis.totalUsers >= 1);
  assert.ok(Array.isArray(overview.users));
  assert.ok(overview.users.some(u => u.email === 'admin@jobhunta.com' && u.isAdmin === true));
  assert.equal(overview.dailySeries.length, 14);
  assert.ok(Array.isArray(overview.promoCodes));
  assert.ok(overview.systemHealth && typeof overview.systemHealth.memoryRssMb === 'number');
  assert.equal(typeof overview.systemHealth.paystackConfigured, 'boolean');
  assert.ok(['Auto', ...PAYSTACK_SUPPORTED_CURRENCIES].includes(overview.systemHealth.paystackCurrency));
  assert.ok(typeof overview.systemHealth.paystackNgnRate === 'number' && overview.systemHealth.paystackNgnRate >= 100);
  assert.ok(overview.systemHealth.fxRates && typeof overview.systemHealth.fxRates.NGN === 'number');
  assert.ok(Array.isArray(overview.pendingPaystackRefs));

  // Verify standalone /admin HTML & JS assets exist and exclude customer workspace tabs
  const { readFile: rf } = await import('node:fs/promises');
  const adminHtml = await rf(new URL('../public/admin.html', import.meta.url), 'utf8');
  const adminJs = await rf(new URL('../public/admin.js', import.meta.url), 'utf8');
  assert.match(adminHtml, /ADMIN CPANEL &amp; CRM/);
  assert.ok(!adminHtml.includes('Business Dossier'));
  assert.ok(!adminHtml.includes('Find Businesses'));
  assert.ok(adminJs.includes('/api/admin/billing/verify-paystack'));
  assert.ok(adminJs.includes('Paystack Payment Gateway & Reconciliation'));
});

test('B2B Intelligence: signature & job-change extractor, Bombora/visitor intent surge, AI Lead Scoring, 5 multichannel sequences, Cold Call battlecards, and B2B Index deduplication work end-to-end', () => {
  // 1. Business Signature & Job-Change Detector
  const replyWithSig = `Hi Ayoola,\n\nLet's chat Thursday afternoon.\n\nBest regards,\nSarah Miller\nMarketing Director\nLumina Dental Group\n+1 (512) 555-0194\nhttps://luminadental.com`;
  const sig = extractSignatureDetails(replyWithSig);
  assert.equal(sig.roleTitle, 'Marketing Director');
  assert.match(sig.businessPhone, /512/);
  assert.equal(sig.website, 'https://luminadental.com');
  assert.equal(sig.jobChangeDetected, false);

  const autoLeft = `Automatic reply: Sarah Miller is no longer with the company. Please direct inquiries to info@luminadental.com.`;
  const leftSig = extractSignatureDetails(autoLeft);
  assert.equal(leftSig.jobChangeDetected, true);

  // 2. Buyer-Intent Surge + AI Lead Scoring (Hot A+ vs Bounced/Cold)
  const hotProspect = {
    name: 'Glow Botanics',
    industry: 'Skincare',
    city: 'Austin',
    website: 'https://glowbotanics.myshopify.com',
    platform: 'Shopify',
    techStack: ['Meta Pixel'],
    email: 'founder@glowbotanics.com',
    emailStatus: 'verified_active',
    phone: '+15125550188',
    searchRank: 34,
    auditReport: { overallScore: 51 },
    visitorHits: [{ pageUrl: '/pricing', time: new Date().toISOString() }],
    intentTopics: [{ topic: 'Conversion Rate Optimization', surgeScore: 85 }]
  };
  const intentRes = computeIntentSignals(hotProspect);
  assert.equal(intentRes.surgeLevel, 'High Surge');
  assert.ok(intentRes.surgeScore >= 65);
  assert.ok(intentRes.signals.some(s => s.type === 'website_visitor'));
  assert.ok(intentRes.signals.some(s => s.type === 'bombora_surge'));

  const scoredHot = scoreLead(hotProspect, { persona: 'shopify_cro' }, 5);
  assert.ok(scoredHot.score >= 82, `Expected Hot A+ score >= 82, got ${scoredHot.score}`);
  assert.equal(scoredHot.grade, 'A+');
  assert.equal(scoredHot.label, 'Hot');

  const bouncedLead = { ...hotProspect, visitorHits: [], intentTopics: [], emailStatus: 'bounced', classification: 'bounced' };
  const scoredBounced = scoreLead(bouncedLead, { persona: 'shopify_cro' }, 5);
  assert.equal(scoredBounced.breakdown.reachability, 4); // 0 for bounced email + 4 for valid phone fallback
  const bouncedNoPhone = { ...bouncedLead, phone: '' };
  assert.equal(scoreLead(bouncedNoPhone, { persona: 'shopify_cro' }, 5).breakdown.reachability, 0);

  // 3. 5 Multichannel Sequences + Cold Call Battlecards + Starter Playbook
  assert.equal(SALES_SEQUENCES_CATALOG.length, 5);
  assert.ok(SALES_SEQUENCES_CATALOG[0].steps.some(s => s.channel === 'email'));
  assert.ok(SALES_SEQUENCES_CATALOG[0].steps.some(s => s.channel === 'call'));
  assert.equal(STARTER_LEADGEN_TIPS.length, 3);

  const callScript = generateColdCallPlaybook(hotProspect, { senderName: 'Ayoola', senderService: 'Shopify CRO' });
  assert.match(callScript.opener, /Glow Botanics/);
  assert.equal(callScript.objections.length, 4);

  // 4. Shared B2B Contact Index key & deduplicated upsert
  assert.equal(b2bRecordKey({ website: 'https://www.luminadental.com/contact' }), 'dom:luminadental.com');
  const rec1 = upsertB2bCompanyRecord({ name: 'Lumina Dental', website: 'https://luminadental.com', techStack: ['WordPress'], email: 'hello@luminadental.com' }, { mxValid: true });
  const rec2 = upsertB2bCompanyRecord({ name: 'Lumina Dental', website: 'https://www.luminadental.com', techStack: ['Google Analytics'] }, { verifiedActive: true, roleTitle: 'Owner' });
  assert.equal(rec1.key, rec2.key);
  assert.equal(rec2.emailStatus, 'verified_active');
  assert.equal(rec2.roleTitle, 'Owner');
  assert.ok(rec2.techStack.includes('WordPress') && rec2.techStack.includes('Google Analytics'));
});

test('Non-Stop 35s Auto-Relay: stage planner, encrypted relay token, and multi-chunk stream continuation work with zero duplicates', async () => {
  assert.equal(SCRAPE_CHUNK_BUDGET_MS, 35000);

  // 1. Sealed Relay Continuation Token round-trips and enforces userId ownership
  const token = createScrapeContinuationToken({
    uid: 'user-777',
    runId: 'search-fixture',
    industry: 'Dentists',
    city: 'Houston',
    rankMode: 'all',
    sourceType: 'all',
    tierLevel: 4,
    omnichannelAllowed: true,
    nonStop: true
  });
  const verified = verifyScrapeContinuationToken(token, 'user-777');
  assert.ok(verified);
  assert.equal(verified.industry, 'Dentists');
  assert.equal(verified.runId, 'search-fixture');
  assert.equal(verified.omnichannelAllowed, true);
  assert.equal(verifyScrapeContinuationToken(token, 'another-user'), null);
  assert.equal(verifyScrapeContinuationToken('tampered.token.value', 'user-777'), null);

  // 2. Stage Planner generates Local Batches, Omnichannel Waves 1–3, Query Variations, Shifted-Pin Zones & Active OSM Sweep
  const stages = buildScrapeStagePlan({
    cleanIndustry: 'Dentists',
    cleanCity: 'Houston',
    rankMode: 'all',
    tierLevel: 5,
    sourceType: 'all',
    omnichannelAllowed: true,
    subLocations: ['Houston'],
    nonStop: true
  });
  const stageIds = stages.map(s => s.id);
  assert.ok(stageIds.includes('omni-wave-1') && stageIds.includes('omni-wave-2') && stageIds.includes('omni-wave-3'));
  assert.ok(stageIds.includes('nonstop-query-variations'));
  assert.ok(stageIds.some(id => id.startsWith('nonstop-zones-')));
  assert.ok(stageIds.includes('osm-directory-sweep'));
  assert.ok(stages.length >= 10, `Expected >= 10 resumable stages, got ${stages.length}`);

  // 3. Multi-Chunk Stream Handoff: emits {type: 'continue', nextStage} on chunk budget and finishes with {type: 'done'} on next chunk
  const makeMockRes = () => {
    const lines = [];
    return {
      lines,
      writableEnded: false,
      writeHead() {},
      on() {},
      write(str) { lines.push(...String(str).split('\n').filter(Boolean).map(l => JSON.parse(l))); },
      end() { this.writableEnded = true; }
    };
  };

  const mockStages = [
    {
      id: 's0',
      label: 'Stage 0',
      run: async ({ emitBusinesses }) => {
        await emitBusinesses([
          { id: 'lead-1', name: 'Alpha Dental', website: 'https://alphadental.com', industry: 'Dentists', city: 'Houston' },
          { id: 'lead-2', name: 'Beta Dental', website: 'https://betadental.com', industry: 'Dentists', city: 'Houston' }
        ]);
        await new Promise(r => setTimeout(r, 230));
      }
    },
    {
      id: 's1',
      label: 'Stage 1',
      run: async ({ emitBusinesses }) => {
        await emitBusinesses([
          // Duplicate domain from Chunk #1 should be skipped cleanly!
          { id: 'lead-dup', name: 'Alpha Dental Copy', website: 'https://www.alphadental.com/about', industry: 'Dentists', city: 'Houston' },
          { id: 'lead-3', name: 'Gamma Orthodontics', website: 'https://gammaortho.com', industry: 'Dentists', city: 'Houston' }
        ]);
      }
    }
  ];

  // Chunk #1 (startStage = 0, budget = 200ms) -> completes Stage 0 and hands off with 'continue' for nextStage = 1
  const res1 = makeMockRes();
  await streamSearch(res1, 'Dentists', 'Houston', 'all', async n => n, async () => {}, 4, {
    userId: 'user-777',
    startStage: 0,
    chunkBudgetMs: 200,
    overrideSubLocations: ['Houston'],
    customStages: mockStages
  });
  const contEvt = res1.lines.find(e => e.type === 'continue');
  assert.ok(contEvt, 'Expected Chunk #1 to emit a continue handoff event');
  assert.equal(contEvt.nextStage, 1);
  assert.ok(contEvt.relayToken);
  const chunk1Biz = res1.lines.filter(e => e.type === 'business').map(e => e.item.id);
  assert.deepEqual(chunk1Biz, ['lead-1', 'lead-2']);

  // Chunk #2 (resuming at startStage = 1 with priorSeenIds + priorSeenDomains) -> skips duplicate & finishes with 'done'
  const res2 = makeMockRes();
  await streamSearch(res2, 'Dentists', 'Houston', 'all', async n => n, async () => {}, 4, {
    userId: 'user-777',
    startStage: contEvt.nextStage,
    relayToken: contEvt.relayToken,
    priorSeenIds: ['lead-1', 'lead-2'],
    priorSeenDomains: ['alphadental.com', 'betadental.com'],
    totalFoundSoFar: 2,
    chunkBudgetMs: 200,
    overrideSubLocations: ['Houston'],
    customStages: mockStages
  });
  const chunk2Biz = res2.lines.filter(e => e.type === 'business').map(e => e.item.id);
  assert.deepEqual(chunk2Biz, ['lead-3']);
  const doneEvt = res2.lines.find(e => e.type === 'done');
  assert.ok(doneEvt, 'Expected Chunk #2 to finish with done event');
  const limited = makeMockRes();
  const outcomes = [];
  await streamSearch(limited, 'Dentists', 'Houston', 'all', async () => 1, async () => {}, 4, {
    overrideSubLocations: ['Houston'],
    customStages: mockStages,
    recordOutcome: (status, count) => outcomes.push({ status, count })
  });
  assert.equal(limited.lines.at(-1).type, 'limit');
  assert.deepEqual(outcomes, [{ status: 'limited', count: 1 }]);
  assert.equal(doneEvt.totalFound, 3);
});

test('cron-job.org <24s budget: CRON_SAFE_BUDGET_MS=22000 checkpoints evidence before 30s timeout and completes draft on next tick', async () => {
  assert.equal(CRON_SAFE_BUDGET_MS, 22000);

  let storedJob = {
    user_id: 'user-cron-1',
    fingerprint: 'fp-brightsmile',
    business: { name: 'Bright Smile Dental', city: 'Lagos', website: 'https://brightsmile.example' },
    stage: 'queued',
    evidence: null,
    dossier: null,
    attempts: 0,
    lease_until: null
  };

  const mockRowsFn = async (_table, _filters, method, patchBody) => {
    if (method === 'PATCH') {
      storedJob = { ...storedJob, ...patchBody };
      return [storedJob];
    }
    return [storedJob];
  };

  let crawlCalls = 0;
  let draftCalls = 0;
  const mockCollectEvidence = async () => {
    crawlCalls++;
    return {
      sources: [{ url: 'https://brightsmile.example/about', title: 'About', content: 'Family dental clinic in Victoria Island offering implants and whitening.', kind: 'website' }],
      contacts: [{ email: 'hello@brightsmile.example', url: 'https://brightsmile.example/contact' }],
      webSearchAvailable: true
    };
  };
  const mockDraftOutreach = async (_biz, evidence) => {
    draftCalls++;
    return validateResearchDraft({
      summary: 'Dental clinic in Lagos',
      reason: 'Strong local fit',
      fit: 'fit',
      subject: 'Quick idea for Bright Smile Dental',
      body: 'Hi team, noticed you are a Family dental clinic in Victoria Island offering implants and whitening.',
      findings: [{ source: 0, statement: 'Offers implants and whitening', quote: 'Family dental clinic in Victoria Island' }]
    }, evidence);
  };

  // Tick #1: Tight remaining clock (5.5s left -> <7.0s Gemini threshold): saves evidence & defers cleanly under <24s!
  const tick1 = await runResearchJob(storedJob, {
    deadline: Date.now() + 5500,
    discoveryRowsFn: mockRowsFn,
    preloadedAccount: { id: 'user-cron-1', email: 'owner@example.com' },
    preloadedWorkspace: { settings: { senderName: 'Ayoola', senderService: 'Web & SEO' }, leads: [] },
    collectEvidenceFn: mockCollectEvidence,
    draftOutreachFn: mockDraftOutreach
  });
  assert.equal(tick1.outcome, 'deferred');
  assert.equal(tick1.stage, 'evidence');
  assert.equal(crawlCalls, 1);
  assert.equal(draftCalls, 0);
  assert.equal(storedJob.lease_until, null);
  assert.equal(storedJob.attempts, 0);
  assert.ok(storedJob.evidence?.sources?.length === 1);

  // Tick #2 (next 5-minute cron-job.org tick): Skips crawling, runs Gemini draft, and finishes as 'ready'!
  const tick2 = await runResearchJob(storedJob, {
    deadline: Date.now() + CRON_SAFE_BUDGET_MS,
    discoveryRowsFn: mockRowsFn,
    preloadedAccount: { id: 'user-cron-1', email: 'owner@example.com' },
    preloadedWorkspace: { settings: { senderName: 'Ayoola', senderService: 'Web & SEO' }, leads: [] },
    collectEvidenceFn: mockCollectEvidence,
    draftOutreachFn: mockDraftOutreach
  });
  assert.equal(tick2.outcome, 'completed');
  assert.equal(tick2.stage, 'ready');
  assert.equal(crawlCalls, 1, 'Should reuse checkpointed evidence without re-crawling');
  assert.equal(draftCalls, 1);
  assert.equal(storedJob.dossier?.outreach?.subject, 'Quick idea for Bright Smile Dental');
});

test('Folder intake preview deduplicates across folders, links existing jobs, isolates snapshot batches, and separates Research complete from Sent', () => {
  const existingSharedJob = {
    fingerprint: 'a'.repeat(64),
    stage: 'ready',
    research_mode: 'standard',
    business: { id: 'lead-shared', name: 'Apex Skincare', city: 'Lagos', website: 'https://apexskincare.com', industry: 'Skincare' }
  };

  const savedLeads = [
    // 1. Fresh eligible lead
    { id: 'l-1', folder: 'Skincare · Lagos', name: 'velvet glow', city: 'Lagos', website: 'https://velvetglow.ng', industry: 'Skincare', threads: [] },
    // 2. Duplicate domain inside the same folder (should be deduplicated!)
    { id: 'l-1-dup', folder: 'Skincare · Lagos', name: 'Velvet Glow Store', city: 'Lagos', website: 'https://www.velvetglow.ng/shop', industry: 'Skincare', threads: [] },
    // 3. Already in research from another folder (should link existing job without duplicating!)
    { id: 'lead-shared', folder: 'Skincare · Lagos', name: 'Apex Skincare', city: 'Lagos', website: 'https://www.apexskincare.com', industry: 'Skincare', threads: [] },
    // 4. Previously contacted via Gmail thread (should be excluded/skipped)
    { id: 'l-contacted', folder: 'Skincare · Lagos', name: 'Nectar Beauty', city: 'Lagos', website: 'https://nectarbeauty.ng', industry: 'Skincare', threads: [{ id: 'th-1' }] },
    // 5. Bounced classification (should be excluded/skipped)
    { id: 'l-bounced', folder: 'Skincare · Lagos', name: 'Old Derma', city: 'Lagos', website: 'https://oldderma.ng', industry: 'Skincare', classification: 'bounced', threads: [] },
    // 6. Matched exclude term (should be excluded/skipped)
    { id: 'l-dir', folder: 'Skincare · Lagos', name: 'Lagos Skincare Directory', city: 'Lagos', website: 'https://skincaredir.ng', industry: 'Skincare', threads: [] },
    // 7. Lead in a different folder (should be ignored)
    { id: 'l-other', folder: 'Dentists · Abuja', name: 'Smile Care', city: 'Abuja', website: 'https://smilecare.ng', industry: 'Dentists', threads: [] }
  ];

  const config = normalizeResearchConfig({ dailyLimit: 10, defaultExcludeTerms: 'directory, wikipedia' });
  const preview = previewFolderResearch({
    leads: savedLeads,
    folderName: 'Skincare · Lagos',
    existingJobs: [existingSharedJob],
    registry: {},
    config,
    runsToday: 4
  });

  assert.equal(preview.totalInFolder, 6);
  assert.equal(preview.duplicateInFolderCount, 1);
  assert.equal(preview.willQueueCount, 1);
  assert.equal(preview.alreadyInResearchCount, 1);
  assert.equal(preview.alreadyInResearch[0].fingerprint, existingSharedJob.fingerprint);
  assert.equal(preview.excludedOrContactedCount, 3);
  assert.equal(preview.breakdown.previouslyContacted, 1);
  assert.equal(preview.breakdown.suppressedOrBounced, 1);
  assert.equal(preview.breakdown.excludedByTerms, 1);

  // Build snapshot batch and verify adding a new lead to the folder later leaves the batch snapshot untouched
  const fpQueued = preview.willQueue[0].fingerprint;
  const fpSent = 'b'.repeat(64);
  const fpFailed = 'c'.repeat(64);
  const snapshotBatch = normalizeResearchBatches([{
    id: 'batch-skincare-1',
    folderName: 'Skincare · Lagos',
    mode: 'standard',
    status: 'active',
    items: [
      { fingerprint: fpQueued, leadId: 'l-1', name: 'Velvet Glow', intakeState: 'queued' },
      { fingerprint: existingSharedJob.fingerprint, leadId: 'lead-shared', name: 'Apex Skincare', intakeState: 'linked' },
      { fingerprint: fpSent, leadId: 'l-sent', name: 'Sent Brand', intakeState: 'queued' },
      { fingerprint: fpFailed, leadId: 'l-fail', name: 'Down Site', intakeState: 'queued' },
      ...preview.excluded.map(e => ({ fingerprint: e.fingerprint, leadId: e.leadId, name: e.business.name, intakeState: 'skipped', skipReason: e.reason }))
    ]
  }]);

  // Simulate live jobs: 1 collecting evidence, 1 ready (unsent), 1 sent, 1 failed
  const liveJobs = [
    { fingerprint: fpQueued, stage: 'evidence' },
    { fingerprint: existingSharedJob.fingerprint, stage: 'ready' },
    { fingerprint: fpSent, stage: 'sent' },
    { fingerprint: fpFailed, stage: 'failed' },
    // Unrelated job added later should NOT inflate snapshot batch counts!
    { fingerprint: 'd'.repeat(64), stage: 'ready' }
  ];

  const [rollup] = computeFolderBatchRollups(snapshotBatch, liveJobs);
  assert.equal(rollup.counts.businessesQueued, 4);
  assert.equal(rollup.counts.inProgress, 1);
  assert.equal(rollup.counts.readyToReview, 1);
  assert.equal(rollup.counts.sent, 1);
  // Research complete = readyToReview (1) + sent (1) = 2, strictly separate from sent (1)!
  assert.equal(rollup.counts.researchComplete, 2);
  assert.notEqual(rollup.counts.researchComplete, rollup.counts.sent);
  assert.equal(rollup.counts.failed, 1);
  assert.equal(rollup.counts.skipped, 3);
});

test('Daily capacity forecast, batch pause parking, and configurable retry controls work accurately', async () => {
  assert.equal(JOBS_PER_CRON_INVOCATION, 4);

  const fpActive1 = '1'.repeat(64);
  const fpActive2 = '2'.repeat(64);
  const fpPausedOnly = '3'.repeat(64);
  const fpSharedActive = '4'.repeat(64);

  const batches = normalizeResearchBatches([
    {
      id: 'b-paused',
      folderName: 'Paused Folder',
      status: 'paused',
      items: [
        { fingerprint: fpPausedOnly, name: 'Paused Co', intakeState: 'queued' },
        { fingerprint: fpSharedActive, name: 'Shared Co', intakeState: 'queued' }
      ]
    },
    {
      id: 'b-active',
      folderName: 'Active Folder',
      status: 'active',
      items: [
        { fingerprint: fpSharedActive, name: 'Shared Co', intakeState: 'linked' },
        { fingerprint: fpActive1, name: 'Active 1', intakeState: 'queued' },
        { fingerprint: fpActive2, name: 'Active 2', intakeState: 'queued' }
      ]
    }
  ]);

  assert.equal(isJobPausedByBatches(fpPausedOnly, batches), true);
  assert.equal(isJobPausedByBatches(fpSharedActive, batches), false, 'Shared job in an active batch should remain eligible');

  // Capacity drain forecast: 25 unpaused queued jobs + 1 paused job, dailyLimit=10, runsToday=6 -> 4 today + 10 day 2 + 10 day 3 + 1 day 4 = 4 scheduled days
  const manyJobs = [
    { fingerprint: fpPausedOnly, stage: 'queued', research_mode: 'standard' },
    ...Array.from({ length: 25 }, (_, idx) => ({
      fingerprint: String(idx + 10).padStart(64, 'a'),
      stage: 'queued',
      research_mode: idx < 5 ? 'deep' : 'standard'
    }))
  ];
  const forecast = computeResearchCapacityForecast({
    jobs: manyJobs,
    config: { dailyLimit: 10, runTime: '09:00', timeZone: 'UTC', paused: false },
    runsToday: 6,
    batches,
    nowMs: Date.parse('2026-12-07T12:00:00Z')
  });
  assert.equal(forecast.unpausedActiveJobs, 25);
  assert.equal(forecast.pausedActiveJobs, 1);
  assert.equal(forecast.remainingToday, 4);
  assert.equal(forecast.estimatedScheduledDays, 4);
  assert.equal(forecast.deepActiveJobs, 5);
  // 20 standard * 1 pass + 5 deep * 2 passes = 30 passes -> ceil(30 / 4) = 8 worker ticks
  assert.equal(forecast.remainingWorkerPasses, 30);
  assert.equal(forecast.estimatedWorkerTicks, 8);

  // Worker parks exclusively paused-batch job with PAUSED_BATCH_SENTINEL_ISO without running crawl
  let parkedJob = {
    user_id: 'u-cap',
    fingerprint: fpPausedOnly,
    stage: 'queued',
    business: { name: 'Paused Co', website: 'https://paused.example' },
    attempts: 0
  };
  let crawledPaused = false;
  const pauseRes = await runResearchJob(parkedJob, {
    discoveryRowsFn: async (_t, _f, method, patch) => {
      if (method === 'PATCH') parkedJob = { ...parkedJob, ...patch };
      return [parkedJob];
    },
    preloadedAccount: { id: 'u-cap', email: 'u@example.com' },
    preloadedWorkspace: { settings: { senderService: 'SEO', researchBatches: batches }, leads: [] },
    collectEvidenceFn: async () => { crawledPaused = true; return { sources: [], contacts: [] }; }
  });
  assert.equal(pauseRes.outcome, 'skipped');
  assert.equal(pauseRes.paused, true);
  assert.equal(crawledPaused, false);
  assert.equal(parkedJob.next_run_at, PAUSED_BATCH_SENTINEL_ISO);

  // Configurable maxRetries=2 and retryBackoffMinutes=30 fails on 2nd failure
  let failingJob = {
    user_id: 'u-cap',
    fingerprint: fpActive1,
    stage: 'queued',
    business: { name: 'Flaky Site', website: 'https://flaky.example' },
    attempts: 1
  };
  const beforeFail = Date.now();
  const failRes = await runResearchJob(failingJob, {
    discoveryRowsFn: async (_t, _f, method, patch) => {
      if (method === 'PATCH') failingJob = { ...failingJob, ...patch };
      return [failingJob];
    },
    preloadedAccount: { id: 'u-cap', email: 'u@example.com' },
    preloadedWorkspace: {
      settings: { senderService: 'SEO', researchConfig: { maxRetries: 2, retryBackoffMinutes: 30 } },
      leads: []
    },
    collectEvidenceFn: async () => { throw new Error('Connection reset'); }
  });
  assert.equal(failRes.outcome, 'failed');
  assert.equal(failRes.stage, 'failed');
  assert.equal(failingJob.attempts, 2);
  assert.ok(Date.parse(failingJob.next_run_at) >= beforeFail + 2 * 30 * 60000 - 2000);
});

test('Multi-run Deep Research collects evidence across 2 worker runs, attributes pitch sources, enforces contact settings, and classifies Needs Attention reasons', async () => {
  let deepJob = {
    user_id: 'u-deep',
    fingerprint: 'f'.repeat(64),
    research_mode: 'deep',
    stage: 'queued',
    business: { name: 'Lumina Aesthetics', city: 'Austin', website: 'https://lumina.example', _researchMode: 'deep' },
    evidence: null,
    dossier: null,
    attempts: 0
  };

  const passCalls = [];
  const mockRowsFn = async (_t, _f, method, patch) => {
    if (method === 'PATCH') deepJob = { ...deepJob, ...patch };
    return [deepJob];
  };
  const mockDeepCollect = async (_biz, _sig, opts = {}) => {
    passCalls.push(opts.pass);
    if (opts.pass === 1) {
      return {
        mode: 'deep',
        pass: 1,
        targetPasses: 2,
        pagesScanned: 5,
        sources: [
          { url: 'https://lumina.example/services', title: 'Services', content: 'We offer laser facials and medical skincare consultations in Austin.', kind: 'website', pass: 1 }
        ],
        contacts: [{ email: 'info@lumina.example', url: 'https://lumina.example/contact', mxValid: true, isGeneric: true }],
        candidateContacts: [{ email: 'info@lumina.example', url: 'https://lumina.example/contact', mxValid: true, isGeneric: true }],
        webSearchAvailable: false
      };
    }
    return {
      mode: 'deep',
      pass: 2,
      targetPasses: 2,
      pagesScanned: 7,
      sources: [
        ...(opts.priorEvidence?.sources || []),
        { url: 'https://austinnews.example/lumina-expansion', title: 'Lumina Expands', content: 'Lumina Aesthetics opened a second clinic downtown without online booking.', kind: 'news', pass: 2 }
      ],
      contacts: [
        { email: 'founder@lumina.example', url: 'https://lumina.example/about', mxValid: true, isGeneric: false },
        ...(opts.priorEvidence?.contacts || [])
      ],
      candidateContacts: [
        { email: 'founder@lumina.example', url: 'https://lumina.example/about', mxValid: true, isGeneric: false },
        { email: 'info@lumina.example', url: 'https://lumina.example/contact', mxValid: true, isGeneric: true }
      ],
      webSearchAvailable: true
    };
  };

  const mockDraft = async (_biz, evidence, settings) => validateResearchDraft({
    summary: 'Growing Austin aesthetics clinic expanding downtown.',
    reason: 'Expanded to a second location while still lacking online booking.',
    fit: 'fit',
    subject: 'Online booking idea for Lumina Aesthetics',
    body: 'Hi team, saw you opened a second clinic downtown without online booking and offer laser facials.',
    findings: [
      { source: 0, statement: 'Offers laser facials in Austin', quote: 'We offer laser facials and medical skincare consultations' },
      { source: 1, statement: 'Second clinic lacks online booking', quote: 'opened a second clinic downtown without online booking' }
    ]
  }, evidence, settings.researchConfig);

  // Worker Run #1: Executes Pass 1 (website crawl) and checkpoints/defers for Pass 2
  const run1 = await runResearchJob(deepJob, {
    deadline: Date.now() + CRON_SAFE_BUDGET_MS,
    discoveryRowsFn: mockRowsFn,
    preloadedAccount: { id: 'u-deep', email: 'u@example.com' },
    preloadedWorkspace: { settings: { senderName: 'Ayoola', senderService: 'Booking Funnels', researchConfig: { requireMxValid: true, allowGenericEmails: false } }, leads: [] },
    collectEvidenceFn: mockDeepCollect,
    draftOutreachFn: mockDraft
  });
  assert.equal(run1.outcome, 'deferred');
  assert.equal(run1.stage, 'evidence');
  assert.deepEqual(passCalls, [1]);
  assert.equal(deepJob.evidence.pass, 1);

  // Worker Run #2: Executes Pass 2 (external web/news) + Synthesis -> completes as 'ready' with pitchSources & diagnostics!
  const run2 = await runResearchJob(deepJob, {
    deadline: Date.now() + CRON_SAFE_BUDGET_MS,
    discoveryRowsFn: mockRowsFn,
    preloadedAccount: { id: 'u-deep', email: 'u@example.com' },
    preloadedWorkspace: { settings: { senderName: 'Ayoola', senderService: 'Booking Funnels', researchConfig: { requireMxValid: true, allowGenericEmails: false } }, leads: [] },
    collectEvidenceFn: mockDeepCollect,
    draftOutreachFn: mockDraft
  });
  assert.equal(run2.outcome, 'completed');
  assert.equal(run2.stage, 'ready');
  assert.deepEqual(passCalls, [1, 2]);
  assert.equal(deepJob.dossier.contact.email, 'founder@lumina.example');
  assert.equal(deepJob.dossier.pitchSources.length, 2);
  assert.equal(deepJob.dossier.diagnostics.passesCompleted, 2);
  assert.equal(deepJob.dossier.diagnostics.externalSourcesCount, 1);

  // Verify contact quality gates & Needs Attention triage categories:
  // 1) Generic inbox held when allowGenericEmails=false and no named contact exists -> preserves suggestedDraft!
  const heldGenericDossier = validateResearchDraft({
    summary: 'Clinic summary',
    reason: 'Good fit',
    fit: 'fit',
    subject: 'Idea for Clinic',
    body: 'Hi team, noticed we offer laser facials and medical skincare consultations.',
    findings: [{ source: 0, statement: 'Laser facials', quote: 'We offer laser facials and medical skincare consultations' }]
  }, {
    mode: 'deep',
    pass: 2,
    sources: deepJob.evidence.sources,
    contacts: [{ email: 'info@lumina.example', url: 'https://lumina.example/contact', mxValid: true, isGeneric: true }]
  }, { allowGenericEmails: false });

  assert.equal(heldGenericDossier.outreach, null);
  assert.equal(heldGenericDossier.suggestedDraft.subject, 'Idea for Clinic');
  assert.equal(heldGenericDossier.diagnostics.contactStatus, 'generic_held');

  const attGeneric = classifyResearchAttention(
    { stage: 'review', business: deepJob.business, dossier: heldGenericDossier },
    { senderService: 'Booking Funnels' },
    []
  );
  assert.equal(attGeneric.category, 'unverified_contact');
  assert.equal(attGeneric.hasDraftText, true);

  // 2) Missing sender offer classification
  const attMissingOffer = classifyResearchAttention(
    { stage: 'review', business: deepJob.business, dossier: { reason: 'Set your service or offer in Settings, then retry.' } },
    { senderService: '' },
    []
  );
  assert.equal(attMissingOffer.category, 'missing_offer');

  // 3) Exhausted worker retries classification
  const attFailed = classifyResearchAttention(
    { stage: 'failed', attempts: 3, last_error: 'Timeout', business: deepJob.business },
    { senderService: 'SEO' },
    []
  );
  assert.equal(attFailed.category, 'worker_failed');
});

test('Google Query Generation: dynamic industry/location expansion, operators, deduplication, provider routing, and yield learning', () => {
  // 1. Dynamic industry expansion (including arbitrary niche)
  const beautyConcepts = expandIndustryConcepts('Beauty and Skincare');
  assert.ok(beautyConcepts.some(c => /skincare/i.test(c)));
  assert.ok(beautyConcepts.some(c => /cosmetics/i.test(c)));
  const customNiche = expandIndustryConcepts('Solar Battery Recycling');
  assert.ok(customNiche.length >= 3);

  // 2. Country + State location expansion
  const loc = expandLocationContext({ country: 'United States', state: 'California' });
  assert.equal(loc.primaryLocation, 'California, United States');
  assert.ok(loc.metroCities.includes('Los Angeles'));
  assert.ok(loc.metroCities.includes('San Francisco'));

  // 3. Operator-rich deduplicated Google queries
  const queries = generateDiscoveryQueries({
    industry: 'Beauty and Skincare',
    country: 'United States',
    state: 'California',
    maxQueries: 24
  });
  assert.ok(queries.length >= 16);
  const uniqueStrings = new Set(queries.map(q => q.query.toLowerCase()));
  assert.equal(uniqueStrings.size, queries.length, 'Should eliminate duplicate queries');
  const allText = queries.map(q => q.query).join('\n');
  assert.match(allText, /site:/i, 'Should include site: operator');
  assert.match(allText, /inurl:/i, 'Should include inurl: operator');
  assert.match(allText, /intitle:/i, 'Should include intitle: operator');
  assert.match(allText, /intext:/i, 'Should include intext: operator');
  assert.match(allText, /"[^"]+"/, 'Should include exact phrase quotes');
  assert.match(allText, /\bOR\b/, 'Should include OR operator');
  assert.match(allText, /-jobs/, 'Should include negative operators');

  // 4. Provider-specific query translation (preserves Google operators; cleanly translates for Tavily & Bing)
  const sampleQ = 'site:beehiiv.com "Beauty and Skincare" "California" inurl:newsletter -jobs -pinterest';
  const gTr = translateQueryForProvider(sampleQ, 'google_serper');
  assert.equal(gTr.q, sampleQ, 'Google/Serper must preserve all operators intact');
  const tTr = translateQueryForProvider(sampleQ, 'tavily');
  assert.deepEqual(tTr.includeDomains, ['beehiiv.com']);
  assert.ok(!tTr.q.includes('site:'), 'Tavily query must extract site: into includeDomains');
  const bTr = translateQueryForProvider('intext:"email" site:myshopify.com skincare -jobs', 'bing');
  assert.ok(bTr.q.includes('site:myshopify.com') && bTr.q.includes('-jobs') && !bTr.q.includes('intext:'));

  // 5. QueryYieldLearner only boosts verified outcomes
  const learner = new QueryYieldLearner();
  learner.recordOutcome({ platformId: 'beehiiv', discoveredCount: 5, verifiedCount: 4 });
  learner.recordOutcome({ platformId: 'carrd', discoveredCount: 5, verifiedCount: 0 });
  learner.recordOutcome({ platformId: 'carrd', discoveredCount: 4, verifiedCount: 0 });
  learner.recordOutcome({ platformId: 'carrd', discoveredCount: 3, verifiedCount: 0 });
  const scores = learner.getYieldScores();
  assert.ok(scores.beehiiv > 0);
  assert.ok(scores.carrd < 0);
});

test('Platform Detection: verifies all 13+ core platforms across ecommerce, newsletter, email CRM, and funnel builders and rejects text-only mentions', () => {
  assert.ok(PLATFORM_REGISTRY.length >= 26, 'Registry should cover all 26 platforms');

  const cases = [
    ['shopify', 'https://glowskin.com', '<script src="https://cdn.shopify.com/s/files/1/app.js"></script><script>Shopify.shop="glow.myshopify.com";</script>'],
    ['woocommerce', 'https://botanics.com', '<link href="/wp-content/plugins/woocommerce/assets/css/wc.css"><body class="woocommerce-page">'],
    ['beehiiv', 'https://dailyglow.com', '<script src="https://embeds.beehiiv.com/embed.js"></script><img src="https://media.beehiiv.com/logo.png">'],
    ['substack', 'https://skincaredigest.com', '<meta content="Substack"><script src="https://substackcdn.com/bundle/app.js"></script>'],
    ['kit', 'https://coachjen.com', '<form action="https://app.convertkit.com/forms/12345/subscriptions" class="formkit-form"></form>'],
    ['mailchimp', 'https://radiantbeauty.com', '<form action="https://brand.us12.list-manage.com/subscribe/post" id="mc-embedded-subscribe-form"><input type="email"></form>'],
    ['mailerlite', 'https://purebotanicals.com', '<script src="https://assets.mailerlite.com/js/universal.js"></script><div class="ml-embedded"></div>'],
    ['ghost', 'https://beautyjournal.org', '<meta name="generator" content="Ghost 5.82"><script src="https://cdn.jsdelivr.net/ghost/portal.min.js"></script>'],
    ['systeme_io', 'https://funnels.beautycoach.com', '<script src="https://d1yei2z3i6k35z.cloudfront.net/app.js"></script><form action="https://systeme.io/embedded/123"></form>'],
    ['getresponse', 'https://offers.glamstudio.com', '<form action="https://app.getresponse.com/add_subscriber.html"><input type="email"></form><script src="https://ga.getresponse.com/script/ga.js"></script>'],
    ['brevo', 'https://velvetcosmetics.com', '<form action="https://sibforms.com/serve/abc" class="sib-form-container"></form><script src="https://sibautomation.com/sa.js"></script>'],
    ['activecampaign', 'https://acbeauty.com', '<form action="https://acbeauty.activehosted.com/proc.php"></form><script src="https://trackcmp.net/t_prism.js"></script>'],
    ['klaviyo', 'https://luxeskin.com', '<script src="https://static.klaviyo.com/onsite/js/klaviyo.js"></script><script>_learnq.push(["track"]);</script>']
  ];

  for (const [expectedId, url, html] of cases) {
    const res = inspectHtmlForPlatforms(html, url);
    const match = res.detectedPlatforms.find(p => p.id === expectedId);
    assert.ok(match, `Expected to detect platform "${expectedId}" on ${url}`);
    assert.ok(match.confidence >= 75, `Expected confidence >= 75 for "${expectedId}", got ${match.confidence}`);
    assert.ok(match.evidence.length >= 1);
  }

  // Mere text mention must NOT be classified as verified platform usage!
  const textMentionOnly = inspectHtmlForPlatforms('<p>We wrote a blog post comparing Shopify, Mailchimp, and Klaviyo.</p>', 'https://techblog.example');
  assert.equal(textMentionOnly.detectedPlatforms.length, 0, 'Text-only mentions must stay below confidence threshold 50');
});

test('Website Inspection, Custom Domains, Multi-Platform Stack, Page Classification, Business Extraction & Deduplication', async () => {
  // Multi-platform custom domain: Shopify ecommerce + Klaviyo tracking + Mailchimp embedded form + JSON-LD business info
  const multiHtml = `<!doctype html><html><head>
    <title>Solstice Skincare | Organic Beauty in Los Angeles</title>
    <link rel="canonical" href="https://solsticeskincare.com/">
    <meta name="description" content="Organic skincare products crafted in California.">
    <script type="application/ld+json">{"@type":"Organization","name":"Solstice Skincare","telephone":"+1-310-555-0199","email":"hello@solsticeskincare.com","address":{"addressLocality":"Los Angeles","addressRegion":"California","addressCountry":"United States"}}</script>
    <script src="https://cdn.shopify.com/s/files/1/theme.js"></script>
    <script src="https://static.klaviyo.com/onsite/js/klaviyo.js"></script>
  </head><body>
    <script>Shopify.shop="solstice-ca.myshopify.com"; _learnq.push(["track"]);</script>
    <a href="/contact">Contact Us</a>
    <a href="/about">About</a>
    <a href="/lp/glow-offer">Special Offer</a>
    <a href="/newsletter">Join Newsletter</a>
    <a href="https://instagram.com/solsticeskincare">IG</a>
    <form action="https://solstice.us14.list-manage.com/subscribe/post"><input type="email" name="EMAIL"><button>Subscribe to our newsletter</button></form>
  </body></html>`;

  const inspection = await inspectBusinessWebsite('https://solsticeskincare.com/', {
    industry: 'Beauty and Skincare',
    searchLocation: { country: 'United States', state: 'California' },
    forceRefresh: true,
    checkCname: false,
    fetchPageFn: async () => ({
      url: 'https://solsticeskincare.com/',
      status: 200,
      ttfbMs: 120,
      headers: { 'content-type': 'text/html; charset=utf-8', 'x-shopid': '99123' },
      html: multiHtml,
      redirectChain: ['https://solsticeskincare.com/']
    })
  });

  assert.equal(inspection.name, 'Solstice Skincare');
  assert.equal(inspection.email, 'hello@solsticeskincare.com');
  assert.equal(inspection.phone, '+1-310-555-0199');
  assert.equal(inspection.instagram, 'https://instagram.com/solsticeskincare');
  assert.equal(inspection.ecommercePlatform, 'Shopify');
  assert.ok(inspection.detectedPlatforms.some(p => p.id === 'shopify' && p.usageRole === 'hosted_website' && p.isCustomDomain === true));
  assert.ok(inspection.detectedPlatforms.some(p => p.id === 'mailchimp' && p.usageRole === 'embedded_form'));
  assert.ok(inspection.detectedPlatforms.some(p => p.id === 'klaviyo'));
  assert.ok(inspection.pageTypes.includes('ecommerce_store'));
  assert.ok(inspection.pageTypes.includes('email_subscription_form'));
  assert.ok(inspection.detectedLandingPages.some(u => u.includes('/lp/glow-offer')));
  assert.ok(inspection.detectedNewsletterPages.some(u => u.includes('/newsletter')));
  assert.equal(inspection.locationConfidence, 90);
  assert.ok(inspection.relevance.score >= 80);

  // Multi-page deduplication: different pages of same brand merge under ONE record; shared platform hosts NEVER collide!
  const k1 = normalizeBusinessDedupeKey({ website: 'https://solsticeskincare.com/' });
  const k2 = normalizeBusinessDedupeKey({ website: 'https://www.solsticeskincare.com/lp/glow-offer' });
  assert.equal(k1, k2, 'Different landing pages on same company domain should share dedupe key');
  const merged = mergeBusinessRecords(
    { name: 'Solstice Skincare', website: 'https://solsticeskincare.com/', detectedPlatforms: [{ id: 'shopify', name: 'Shopify', confidence: 95 }] },
    { name: 'Glow Offer', website: 'https://solsticeskincare.com/lp/glow-offer', detectedPlatforms: [{ id: 'unbounce', name: 'Unbounce', confidence: 85 }], pageTypes: ['sales_landing_page'] }
  );
  assert.equal(merged.detectedPlatforms.length, 2);
  assert.ok(merged.discoveredPages.some(p => p.url.includes('/lp/glow-offer')));

  const sharedA = normalizeBusinessDedupeKey({ website: 'https://mailchi.mp/brand-a/signup' });
  const sharedB = normalizeBusinessDedupeKey({ website: 'https://mailchi.mp/brand-b/signup' });
  assert.notEqual(sharedA, sharedB, 'Unrelated businesses on mailchi.mp must NEVER merge');
  const subA = normalizeBusinessDedupeKey({ website: 'https://alpha.beehiiv.com' });
  const subB = normalizeBusinessDedupeKey({ website: 'https://beta.beehiiv.com' });
  assert.notEqual(subA, subB, 'Unrelated beehiiv subdomains must NEVER merge');
});

test('Security: rejects private IPv4, IPv6, IPv4-mapped IPv6, unsupported protocols, redirect SSRF, DNS rebinding, and oversized responses', async () => {
  // 1. Private & reserved IPv4/IPv6/IPv4-mapped IPv6
  for (const badIp of ['127.0.0.1', '10.0.0.5', '172.16.0.1', '192.168.1.10', '169.254.169.254', '100.64.0.1', '224.0.0.1', '::1', '::', 'fc00::1', 'fd12::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:169.254.169.254', '::ffff:7f00:1']) {
    assert.equal(isPrivateAddress(badIp), true, `Expected ${badIp} to be rejected as private/reserved`);
  }
  assert.equal(isPrivateAddress('93.184.216.34'), false);
  assert.equal(isPrivateAddress('2606:2800:220:1:248:1893:25c8:1946'), false);

  // 2. Unsupported protocols & localhost
  await assert.rejects(() => assertSafePublicUrl('file:///etc/passwd'), /public http or https/i);
  await assert.rejects(() => assertSafePublicUrl('ftp://example.com/file'), /public http or https/i);
  await assert.rejects(() => assertSafePublicUrl('http://localhost:8080/admin'), /public http or https/i);
  await assert.rejects(() => assertSafePublicUrl('http://169.254.169.254/latest/meta-data/'), /Private network addresses/i);

  // 3. DNS rebinding & redirect-based SSRF protection
  await assert.rejects(() => safeFetchPublicPage('https://public-site.example/', {
    checkRobots: false,
    lookupFn: async host => host === 'public-site.example'
      ? [{ address: '93.184.216.34' }]
      : [{ address: '127.0.0.1' }],
    fetchFn: async () => ({
      status: 302,
      headers: new Headers({ location: 'http://internal-rebind.example/secret' }),
      body: { cancel: async () => {} }
    })
  }), /could not be verified as a public host/i);

  // 4. Oversized response rejection (HTTP 413)
  await assert.rejects(() => safeFetchPublicPage('https://huge-site.example/', {
    checkRobots: false,
    maxBytes: 2048,
    lookupFn: async () => [{ address: '93.184.216.34' }],
    fetchFn: async () => ({
      status: 200,
      headers: new Headers({ 'content-type': 'text/html', 'content-length': '9999999' }),
      body: { cancel: async () => {} }
    })
  }), /exceeded maximum allowed size/i);
});

test('Main webpage tracking resolves Etsy shops, landing pages, subdomains, multi-part TLDs, and backfills from parent homepage', async () => {
  // Root domain extraction handles multi-part public suffixes
  assert.equal(getRootDomain('www.etsy.com'), 'etsy.com');
  assert.equal(getRootDomain('shop.acme.co.uk'), 'acme.co.uk');
  assert.equal(getRootDomain('lp.acmeplumbing.com'), 'acmeplumbing.com');
  assert.equal(getRootDomain('dreknows.systeme.io'), 'systeme.io');

  // Shared marketplace page (exact user example)
  const etsy = resolveMainWebpage('https://www.etsy.com/shop/CoinsForAnythingET');
  assert.equal(etsy.mainWebpage, 'https://www.etsy.com');
  assert.equal(etsy.rootDomain, 'etsy.com');
  assert.equal(etsy.relation, 'platform_page');
  assert.equal(etsy.isSharedPlatform, true);
  assert.equal(etsy.isDeepPage, true);
  assert.equal(etsy.identity, 'etsy.com/shop/CoinsForAnythingET');

  // Two Etsy shops keep distinct identities while tracking the same main webpage
  const etsyAttached = attachWebsiteHierarchy({
    name: 'CoinsForAnythingET',
    website: 'https://www.etsy.com/shop/CoinsForAnythingET',
    source: 'https://www.etsy.com/shop/CoinsForAnythingET'
  });
  assert.equal(etsyAttached.website, 'https://www.etsy.com/shop/CoinsForAnythingET');
  assert.equal(etsyAttached.mainWebpage, 'https://www.etsy.com');
  assert.equal(etsyAttached.rootDomain, 'etsy.com');

  // Independent landing page on subdomain
  const sub = resolveMainWebpage('https://lp.acmeplumbing.com/free-quote?utm_source=meta');
  assert.equal(sub.mainWebpage, 'https://acmeplumbing.com');
  assert.equal(sub.pageOrigin, 'https://lp.acmeplumbing.com');
  assert.equal(sub.relation, 'subdomain');
  assert.equal(sub.isLandingPage, true);
  assert.equal(sub.isSubdomain, true);
  assert.equal(sub.isSharedPlatform, false);

  // Multi-part TLD subdomain
  const ukSub = resolveMainWebpage('https://shop.acme.co.uk/products/widget');
  assert.equal(ukSub.mainWebpage, 'https://acme.co.uk');
  assert.equal(ukSub.rootDomain, 'acme.co.uk');
  assert.equal(ukSub.relation, 'subdomain');

  // Deep landing page on root domain
  const lp = resolveMainWebpage('https://www.acmeplumbing.com/lp/summer-special');
  assert.equal(lp.mainWebpage, 'https://www.acmeplumbing.com');
  assert.equal(lp.relation, 'landing_page');

  // Shared platform tenant subdomain preserves tenantHome while tracking platform root
  const shopifySub = resolveMainWebpage('https://lindas-fit-club.myshopify.com/collections/all');
  assert.equal(shopifySub.mainWebpage, 'https://myshopify.com');
  assert.equal(shopifySub.tenantHome, 'https://lindas-fit-club.myshopify.com');
  assert.equal(shopifySub.relation, 'platform_subdomain');
  assert.equal(shopifySub.isSharedPlatform, true);

  // Standard homepage
  const home = resolveMainWebpage('https://acmeplumbing.com/');
  assert.equal(home.mainWebpage, 'https://acmeplumbing.com');
  assert.equal(home.relation, 'homepage');

  // inspectBusinessWebsite backfills missing contact info from the main root webpage for independent subdomains
  const fetchedUrls = [];
  const inspected = await inspectBusinessWebsite('https://lp.acmeplumbing.com/free-quote', {
    forceRefresh: true,
    checkCname: false,
    fetchPageFn: async url => {
      fetchedUrls.push(url);
      if (url.includes('lp.acmeplumbing.com')) {
        return {
          url,
          status: 200,
          headers: { 'content-type': 'text/html' },
          html: '<html><head><title>Free Quote Offer</title></head><body><h1>Get a Quote</h1></body></html>'
        };
      }
      return {
        url,
        status: 200,
        headers: { 'content-type': 'text/html' },
        html: '<html><head><title>Acme Plumbing</title></head><body><a href="mailto:hello@acmeplumbing.com">Email</a><a href="tel:+15125550199">Call</a></body></html>'
      };
    }
  });
  assert.deepEqual(fetchedUrls, ['https://lp.acmeplumbing.com/free-quote', 'https://acmeplumbing.com', 'https://acmeplumbing.com/contact', 'https://acmeplumbing.com/about']);
  assert.equal(inspected.mainWebpage, 'https://acmeplumbing.com');
  assert.equal(inspected.parentHomepageInspected, true);
  assert.equal(inspected.email, 'hello@acmeplumbing.com');
  assert.equal(inspected.phone, '+15125550199');

  // resolveCanonicalDomain builds structured breadcrumbs for Shopify subdomains and Etsy shops
  const shopifyCanon = resolveCanonicalDomain('https://store.myshopify.com/collections/all');
  assert.equal(shopifyCanon.rootDomain, 'myshopify.com');
  assert.equal(shopifyCanon.canonicalDomainUrl, 'https://myshopify.com');
  assert.deepEqual(
    shopifyCanon.breadcrumb.map(b => [b.kind, b.label]),
    [
      ['root', 'myshopify.com'],
      ['tenant', 'store.myshopify.com'],
      ['page', 'store.myshopify.com/collections/all']
    ]
  );

  const etsyCanon = resolveCanonicalDomain('https://www.etsy.com/shop/CoinsForAnythingET');
  assert.equal(etsyCanon.rootDomain, 'etsy.com');
  assert.equal(etsyCanon.canonicalDomainUrl, 'https://www.etsy.com');
  assert.deepEqual(
    etsyCanon.breadcrumb.map(b => [b.kind, b.label]),
    [
      ['root', 'etsy.com'],
      ['page', 'etsy.com/shop/CoinsForAnythingET']
    ]
  );
});

test('Batch CSV export outputs canonical root domains, verified email status, and keeps shared-platform tenants distinct', () => {
  const sample = [
    {
      name: 'Acme Plumbing',
      website: 'https://lp.acme.co.uk/free-quote',
      source: 'https://lp.acme.co.uk/free-quote',
      email: 'info@acme.co.uk',
      emails: ['info@acme.co.uk', 'not-an-email'],
      candidateContacts: [{ email: 'owner@acme.co.uk', mxValid: true, domainMatch: true }],
      city: 'London',
      country: 'UK',
      platform: 'WordPress'
    },
    {
      name: 'Acme Plumbing Blog',
      website: 'https://blog.acme.co.uk/tips',
      source: 'https://blog.acme.co.uk/tips',
      email: 'hello@acme.co.uk',
      emailSources: { 'hello@acme.co.uk': 'https://acme.co.uk/contact' }
    },
    {
      name: 'CoinsForAnythingET',
      website: 'https://www.etsy.com/shop/CoinsForAnythingET',
      source: 'https://www.etsy.com/shop/CoinsForAnythingET',
      email: 'shop@coinsforanything.com',
      emailSources: { 'shop@coinsforanything.com': 'https://www.etsy.com/shop/CoinsForAnythingET' }
    },
    {
      name: 'MapCuts',
      website: 'https://www.etsy.com/shop/MapCuts',
      source: 'https://www.etsy.com/shop/MapCuts',
      email: 'hello@mapcuts.com',
      emailVerified: true
    },
    {
      name: '=HYPERLINK("bad")',
      website: 'https://store.myshopify.com/collections/all',
      source: 'https://store.myshopify.com/collections/all',
      email: ''
    }
  ];

  // Email helper picks MX-verified first and ignores malformed addresses
  const acmeMail = getVerifiedEmailsForExport(sample[0]);
  assert.equal(acmeMail.primaryEmail, 'owner@acme.co.uk');
  assert.equal(acmeMail.emailVerificationStatus, 'mx_verified');
  assert.equal(acmeMail.isVerified, true);
  assert.deepEqual(acmeMail.allEmails, ['owner@acme.co.uk', 'info@acme.co.uk']);

  // Deduplicated export collapses both acme.co.uk pages into 1 while keeping both Etsy shops & Shopify store
  const full = writeDiscoveredBusinessCsv(sample, { dedupeByCanonicalDomain: true });
  assert.equal(full.count, 4);
  assert.equal(full.dedupedCount, 1);
  assert.equal(full.uniqueRootDomains, 3); // acme.co.uk, etsy.com, myshopify.com
  assert.match(full.csv, /^canonical_root_domain,canonical_domain_url,discovered_url,/);
  assert.match(full.csv, /acme\.co\.uk,https:\/\/acme\.co\.uk,https:\/\/lp\.acme\.co\.uk\/free-quote/);
  assert.match(full.csv, /etsy\.com,https:\/\/www\.etsy\.com,https:\/\/www\.etsy\.com\/shop\/CoinsForAnythingET/);
  assert.match(full.csv, /etsy\.com,https:\/\/www\.etsy\.com,https:\/\/www\.etsy\.com\/shop\/MapCuts/);
  assert.match(full.csv, /myshopify\.com,https:\/\/myshopify\.com,https:\/\/store\.myshopify\.com\/collections\/all/);
  // Formula injection neutralized
  assert.match(full.csv, /'=HYPERLINK/);

  // Verified-only filter excludes unverified external discovery & missing email rows
  const verifiedOnly = writeDiscoveredBusinessCsv(sample, {
    dedupeByCanonicalDomain: true,
    onlyVerifiedEmails: true
  });
  assert.equal(verifiedOnly.count, 2); // Acme (mx_verified) and MapCuts (emailVerified: true)
  assert.equal(verifiedOnly.verifiedEmailCount, 2);
});

test('Custom tag management normalizes presets/hex colors, deduplicates names, counts leads, and filters cleanly', () => {
  assert.ok(DEFAULT_STARTER_TAGS.length >= 4);
  const normalized = normalizeCustomTags([
    { id: 't1', name: 'Hot Priority', color: 'rose', category: 'priority' },
    { id: 't2', name: 'hot priority', color: 'blue', category: 'campaign' }, // duplicate name dropped
    { id: 't3', name: 'Q2 Campaign', color: '#12ab34', category: 'campaign' },
    { id: 't4', name: '   ', color: 'amber' }, // blank dropped
    { id: 't5', name: 'Fallback Color', color: 'invalid-color', category: 'unknown' }
  ]);
  assert.equal(normalized.length, 3);
  assert.equal(normalized[0].color, 'rose');
  assert.equal(normalized[1].color, '#12ab34');
  assert.equal(normalized[2].color, 'emerald');
  assert.equal(normalized[2].category, 'custom');

  // Palette supports both presets and hex
  assert.equal(getTagPalette('rose').dot, '#e11d48');
  assert.equal(getTagPalette('#12ab34').bg, '#12ab3418');
  assert.equal(getTagPalette('nope').key, 'emerald');

  const sampleLeads = [
    { id: 'l1', name: 'Alpha', tags: ['t1', 't3', 'deleted-id'] },
    { id: 'l2', name: 'Beta', tags: ['t1', 't1'] },
    { id: 'l3', name: 'Gamma', tags: [] },
    { id: 'l4', name: 'Delta', tags: ['deleted-id'] }
  ];
  const validIds = new Set(normalized.map(t => t.id));
  assert.deepEqual(normalizeLeadTagIds(sampleLeads[0].tags, validIds), ['t1', 't3']);
  assert.deepEqual(getLeadTags(sampleLeads[0], normalized).map(t => t.name), ['Hot Priority', 'Q2 Campaign']);
  assert.equal(buildTagSearchText(sampleLeads[0], normalized), 'Hot Priority Q2 Campaign');

  const { counts, untagged } = countLeadsByTag(sampleLeads, normalized);
  assert.equal(counts.get('t1'), 2);
  assert.equal(counts.get('t3'), 1);
  assert.equal(counts.get('t5'), 0);
  assert.equal(untagged, 2); // l3 has none, l4 only has deleted tag

  assert.equal(matchesTagFilter(sampleLeads[0], 't3', normalized), true);
  assert.equal(matchesTagFilter(sampleLeads[1], 't3', normalized), false);
  assert.equal(matchesTagFilter(sampleLeads[3], '__untagged__', normalized), true);
  assert.equal(matchesTagFilter(sampleLeads[0], '__untagged__', normalized), false);
  assert.equal(matchesTagFilter(sampleLeads[2], '', normalized), true);
});

test('buildLeadTimeline merges emails sent, replies received, bounces, notes, and saved milestone chronologically', async () => {
  const { buildLeadTimeline, normalizeLeadNotes } = await import('../public/timeline.mjs');
  const lead = {
    id: 'lead-1',
    name: 'Acme Bakery',
    industry: 'Bakery',
    city: 'Lagos',
    email: 'hello@acmebakery.example',
    savedAt: 1000,
    about: 'Great corner bakery with slow mobile checkout.',
    replied: true,
    threads: [
      { id: 'thr-1', mailbox: 'me@example.com', subject: 'Quick website idea', to: 'hello@acmebakery.example', time: 2000 },
      { id: 'thr-2', mailbox: 'me@example.com', subject: 'Follow-up note', to: 'hello@acmebakery.example', time: 5000 }
    ],
    notes: [
      { id: 'n1', text: 'Called owner; asked to email Tuesday.', createdAt: 4000 },
      { id: 'n1', text: 'Duplicate id ignored', createdAt: 4100 },
      { id: 'n2', text: '   ', createdAt: 4200 }
    ]
  };
  assert.equal(normalizeLeadNotes(lead.notes).length, 1);

  const threadMessages = [
    {
      thread: lead.threads[0],
      messages: [
        { id: 'm1', sent: true, subject: 'Quick website idea', body: 'Hi team, noticed checkout lag.', time: 2100 },
        { id: 'm2', sent: false, kind: 'reply', from: 'hello@acmebakery.example', body: 'Thanks, let us chat!', time: 3000 }
      ]
    },
    {
      thread: lead.threads[1],
      messages: [
        { id: 'm3', sent: false, kind: 'bounce', from: 'mailer-daemon@example.com', body: 'Mailbox unavailable.', time: 6000 }
      ]
    }
  ];

  const desc = buildLeadTimeline(lead, { threadMessages, sort: 'desc' });
  // Expect: bounce (6000), thr-2 fallback sent (5000), structured note (4000), reply (3000), thr-1 sent msg m1 (2100, deduplicating thr-1 fallback), saved (1000), legacy about (1000)
  assert.equal(desc.length, 7);
  assert.equal(desc[0].type, 'email_bounced');
  assert.equal(desc[1].type, 'email_sent');
  assert.equal(desc[1].subtitle, 'Follow-up note');
  assert.equal(desc[2].type, 'note');
  assert.equal(desc[2].deletable, true);
  assert.equal(desc[3].type, 'reply_received');
  assert.equal(desc[4].type, 'email_sent');
  assert.equal(desc[4].detail, 'Hi team, noticed checkout lag.');
  assert.equal(desc.filter(e => e.type === 'email_sent' && e.subtitle === 'Quick website idea').length, 1);
  assert.equal(desc.filter(e => e.type === 'reply_received').length, 1); // no duplicate fallback flag

  const asc = buildLeadTimeline(lead, { threadMessages, sort: 'asc' });
  assert.equal(asc[0].timestamp, 1000);
  assert.equal(asc[asc.length - 1].type, 'email_bounced');
});

test('Investigation upgrades: landing-page builder detection, ranked main-site tracing, GBP presence audit, and link error categories', () => {
  assert.equal(isLandingPageBuilderHost('https://promo.unbouncepages.com/spring-sale').isLandingBuilder, true);
  assert.equal(isLandingPageBuilderHost('https://mybrand.clickfunnels.com/funnel').isLandingBuilder, true);
  assert.equal(isLandingPageBuilderHost('https://brand.webflow.io').isLandingBuilder, true);
  assert.equal(isLandingPageBuilderHost('https://northgatedental.com').isLandingBuilder, false);

  const linkBioHtml = `
    <html>
      <head>
        <link rel="canonical" href="https://northgatedental.com/">
      </head>
      <body>
        <a href="https://instagram.com/northgatedental">Instagram</a>
        <a href="https://randompartner.example/privacy">Privacy Policy</a>
        <a href="https://northgatedental.com">Visit Official Website</a>
        <a href="https://linktr.ee/other">Other Linktree</a>
      </body>
    </html>
  `;
  const ranked = rankMainWebsiteCandidates(linkBioHtml, 'https://linktr.ee/northgatedental', { businessName: 'Northgate Dental' });
  assert.ok(ranked.bestCandidate);
  assert.equal(ranked.bestCandidate.origin, 'https://northgatedental.com');
  assert.ok(ranked.bestCandidate.reasons.includes('canonical_link'));
  assert.ok(ranked.bestCandidate.reasons.includes('website_cta_label'));
  assert.ok(ranked.bestCandidate.reasons.includes('brand_name_match'));
  assert.ok(!ranked.candidates.some(c => c.hostname.includes('instagram.com') || c.hostname.includes('linktr.ee')));

  const missingGbp = analyzeGoogleBusinessPresence({ html: '<html><body><h1>Hello</h1></body></html>', lead: {} });
  assert.equal(missingGbp.status, 'missing_signals');
  assert.equal(missingGbp.hasGoogleMapsLink, false);
  assert.ok(missingGbp.gaps.length >= 4);

  const strongGbpHtml = `
    <html>
      <head>
        <script type="application/ld+json">
          {"@type":"LocalBusiness","hasMap":"https://maps.google.com/?cid=123","openingHours":"Mo-Fr 09:00-17:00","aggregateRating":{"ratingValue":"4.8"}}
        </script>
      </head>
      <body>
        <a href="https://maps.app.goo.gl/abc123">Directions</a>
        <a href="https://g.page/r/xyz/review">Leave a review</a>
      </body>
    </html>
  `;
  const strongGbp = analyzeGoogleBusinessPresence({ html: strongGbpHtml, lead: { rating: '4.8', ratingInfo: '94 Google reviews' } });
  assert.equal(strongGbp.status, 'verified');
  assert.equal(strongGbp.hasGoogleMapsLink, true);
  assert.equal(strongGbp.hasWriteReviewLink, true);
  assert.equal(strongGbp.score, 100);

  const audit = analyzePageAudit({
    url: 'https://northgatedental.com',
    html: '<html><head><title>Northgate Dental Austin TX</title></head><body><h1>Northgate Dental</h1></body></html>',
    brokenLinks: [
      { url: 'https://northgatedental.com/old-page', status: 404 },
      { url: 'https://northgatedental.com/protected', status: 403 }
    ],
    externalLinksBroken: [{ url: 'https://deadpartner.example', status: 404 }],
    unreachableLinks: [{ url: 'https://timeout.example', status: 0 }]
  });
  assert.ok(audit.gbpAudit);
  assert.ok(audit.findings.some(f => f.title.includes('1 broken internal/navigation link')));
  assert.ok(audit.findings.some(f => f.title.includes('blocked automated checks')));
  assert.ok(audit.findings.some(f => f.title.includes('broken outbound/external link')));
  assert.ok(audit.findings.some(f => f.title.includes('timed-out or unreachable link')));
  assert.ok(audit.findings.some(f => f.title.includes('Google Business Profile')));
});

test('Paystack billing quotes enforce authoritative server prices and verify HMAC-SHA512 signatures safely', async () => {
  const { createHmac } = await import('node:crypto');
  assert.deepEqual(PAID_TIER_KEYS, ['silver', 'gold', 'premium', 'diamond']);
  assert.ok(PAYSTACK_SUPPORTED_CURRENCIES.includes('NGN') && PAYSTACK_SUPPORTED_CURRENCIES.includes('GHS') && PAYSTACK_SUPPORTED_CURRENCIES.includes('KES'));

  assert.equal(computePaystackPlanAmount('basic', 'USD'), null);
  assert.equal(computePaystackPlanAmount('unknown_tier', 'NGN'), null);

  const goldUsd = computePaystackPlanAmount('gold', 'USD');
  assert.equal(goldUsd.tier, 'gold');
  assert.equal(goldUsd.monthlyUsd, 79);
  assert.equal(goldUsd.currency, 'USD');
  assert.equal(goldUsd.amountMinor, 7900);

  const silverNgn = computePaystackPlanAmount('silver', 'NGN', undefined, { NGN: 1550 });
  assert.equal(silverNgn.tier, 'silver');
  assert.equal(silverNgn.monthlyUsd, 29);
  assert.equal(silverNgn.currency, 'NGN');
  assert.equal(silverNgn.amountMinor, 29 * 1550 * 100);

  const goldGhs = computePaystackPlanAmount('gold', 'GHS', undefined, { GHS: 15.5 });
  assert.equal(goldGhs.currency, 'GHS');
  assert.equal(goldGhs.exchangeRate, 15.5);
  assert.equal(goldGhs.amountMinor, Math.round(79 * 15.5 * 100));

  const silverKes = computePaystackPlanAmount('silver', 'KES', undefined, { KES: 129 });
  assert.equal(silverKes.currency, 'KES');
  assert.equal(silverKes.amountMinor, 29 * 129 * 100);

  assert.equal(inferUsdFromPaystackPayment(goldGhs.amountMinor, 'GHS', null, { GHS: 15.5 }), 79);
  assert.equal(inferUsdFromPaystackPayment(silverKes.amountMinor, 'KES', null, { KES: 129 }), 29);

  // User currency detection via Geo-IP, timezone, Accept-Language, and invalid header filtering
  const lagosGeo = detectUserCurrency({ headers: { 'x-vercel-ip-country': 'NG' } });
  assert.equal(lagosGeo.detectedCurrency, 'NGN');
  assert.equal(lagosGeo.country, 'NG');
  assert.equal(lagosGeo.source, 'geo_ip');

  const accraTz = detectUserCurrency({ headers: { 'cf-ipcountry': 'XX' } }, { timezone: 'Africa/Accra' });
  assert.equal(accraTz.detectedCurrency, 'GHS');
  assert.equal(accraTz.source, 'timezone');

  const nairobiTz = detectUserCurrency({ headers: {} }, { timezone: 'Africa/Nairobi' });
  assert.equal(nairobiTz.detectedCurrency, 'KES');

  const joburgTz = detectUserCurrency({ headers: {} }, { timezone: 'Africa/Johannesburg' });
  assert.equal(joburgTz.detectedCurrency, 'ZAR');

  const dakarTz = detectUserCurrency({ headers: {} }, { timezone: 'Africa/Dakar' });
  assert.equal(dakarTz.detectedCurrency, 'XOF');

  const nyTz = detectUserCurrency({ headers: {} }, { timezone: 'America/New_York' });
  assert.equal(nyTz.detectedCurrency, 'USD');

  const ghLocale = detectUserCurrency({ headers: { 'accept-language': 'en-GH,en;q=0.9' } });
  assert.equal(ghLocale.detectedCurrency, 'GHS');
  assert.equal(ghLocale.source, 'locale');

  const sampleBody = JSON.stringify({ event: 'charge.success', data: { reference: 'jh_gold_abc', amount: 7900, currency: 'USD' } });
  const testSecret = 'sk_test_example_secret_for_hmac_verification';
  const validSig = createHmac('sha512', testSecret).update(sampleBody).digest('hex');

  assert.equal(verifyPaystackSignature(sampleBody, validSig, [testSecret]), true);
  assert.equal(verifyPaystackSignature(sampleBody, validSig.toUpperCase(), [testSecret]), true);
  assert.equal(verifyPaystackSignature(sampleBody, 'deadbeef', [testSecret]), false);
  assert.equal(verifyPaystackSignature(sampleBody, validSig.replace(/^./, validSig[0] === 'a' ? 'b' : 'a'), [testSecret]), false);
  assert.equal(verifyPaystackSignature(sampleBody, '', [testSecret]), false);
  assert.equal(verifyTimingSafeString('abc', 'abc'), true);
  assert.equal(verifyTimingSafeString('abc', 'abcd'), false);

  // Paystack webhook listener verifies signatures, handles subscription charges & updates quotas without double-crediting
  const prevPsSecret = process.env.PAYSTACK_SECRET_KEY;
  process.env.PAYSTACK_SECRET_KEY = testSecret;
  try {
    const whRef = `jh_gold_wh_${Date.now()}`;
    const chargePayload = JSON.stringify({
      event: 'charge.success',
      data: {
        status: 'success',
        reference: whRef,
        amount: 7900,
        currency: 'USD',
        customer: { email: 'admin@jobhunta.com', customer_code: 'CUS_test_123' },
        metadata: { tier: 'gold' }
      }
    });
    const chargeSig = createHmac('sha512', testSecret).update(chargePayload).digest('hex');

    await assert.rejects(
      () => processBillingWebhookEvent({
        rawBody: chargePayload,
        headers: { 'x-paystack-signature': 'invalid_sig' },
        path: '/api/webhooks/paystack'
      }),
      err => err?.statusCode === 401
    );

    const whRes = await processBillingWebhookEvent({
      rawBody: chargePayload,
      headers: { 'x-paystack-signature': chargeSig },
      path: '/api/webhooks/paystack'
    });
    assert.equal(whRes.received, true);
    assert.equal(whRes.upgradedUser, true);
    assert.equal(whRes.tier, 'gold');
    assert.equal(whRes.reference, whRef);
    assert.ok(whRes.quotas);
    assert.equal(whRes.quotas.dailySearchLimit, null); // super admin stays diamond; verify quotas object is returned

    // Duplicate delivery returns idempotent duplicate flag without failing
    const dupRes = await processBillingWebhookEvent({
      rawBody: chargePayload,
      headers: { 'x-paystack-signature': chargeSig },
      path: '/api/webhooks/paystack'
    });
    assert.equal(dupRes.duplicate, true);
  } finally {
    if (prevPsSecret === undefined) delete process.env.PAYSTACK_SECRET_KEY;
    else process.env.PAYSTACK_SECRET_KEY = prevPsSecret;
  }

  // Frontend callback handles Paystack verification modal & redirect flow
  const { readFile: rf } = await import('node:fs/promises');
  const clientAppJs = await rf(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.ok(clientAppJs.includes('showPaystackVerificationModal'));
  assert.ok(clientAppJs.includes('Payment Verified & Plan Active'));
  assert.ok(clientAppJs.includes('Redirecting to Find Businesses in'));
});

test('annual billing cycle applies 20% discount across quotes, webhooks, landing page, and Admin cPanel', async () => {
  assert.equal(ANNUAL_BILLING_DISCOUNT, 0.20);
  assert.equal(normalizeBillingCycle('annual'), 'annual');
  assert.equal(normalizeBillingCycle('YEARLY'), 'annual');
  assert.equal(normalizeBillingCycle('monthly'), 'monthly');
  assert.equal(normalizeBillingCycle('invalid'), 'monthly');

  const catalog = getEffectiveTierCatalog();
  assert.equal(catalog.gold.annualDiscountPct, 20);
  assert.equal(catalog.gold.effectiveAnnualMonthlyUsd, 63.2);
  assert.equal(catalog.gold.annualUsd, 758.4);

  const usdAnnual = computePaystackPlanAmount('gold', 'USD', catalog, { USD: 1, NGN: 1550 }, 'annual');
  assert.equal(usdAnnual.billingCycle, 'annual');
  assert.equal(usdAnnual.discountPct, 20);
  assert.equal(usdAnnual.effectiveMonthlyUsd, 63.2);
  assert.equal(usdAnnual.annualUsd, 758.4);
  assert.equal(usdAnnual.billingUsd, 758.4);
  assert.equal(usdAnnual.amountMinor, 75840);

  const ngnAnnual = computePaystackPlanAmount('silver', 'NGN', catalog, { USD: 1, NGN: 1550 }, 'annual');
  assert.equal(ngnAnnual.billingCycle, 'annual');
  assert.equal(ngnAnnual.billingUsd, 278.4);
  assert.equal(ngnAnnual.amountMajor, 431520);

  const { createHmac } = await import('node:crypto');
  const testSecret = 'sk_test_annual_webhook_secret_456';
  const prevPsSecret = process.env.PAYSTACK_SECRET_KEY;
  process.env.PAYSTACK_SECRET_KEY = testSecret;
  try {
    const whRef = `jh_gold_annual_wh_${Date.now()}`;
    const annualPayload = JSON.stringify({
      event: 'charge.success',
      data: {
        status: 'success',
        reference: whRef,
        amount: 75840,
        currency: 'USD',
        customer: { email: 'admin@jobhunta.com', customer_code: 'CUS_annual_1' },
        metadata: { tier: 'gold', billingCycle: 'annual' }
      }
    });
    const annualSig = createHmac('sha512', testSecret).update(annualPayload).digest('hex');
    const whRes = await processBillingWebhookEvent({
      rawBody: annualPayload,
      headers: { 'x-paystack-signature': annualSig },
      path: '/api/webhooks/paystack'
    });
    assert.equal(whRes.received, true);
    assert.equal(whRes.upgradedUser, true);
    assert.equal(whRes.billingCycle, 'annual');
  } finally {
    if (prevPsSecret === undefined) delete process.env.PAYSTACK_SECRET_KEY;
    else process.env.PAYSTACK_SECRET_KEY = prevPsSecret;
  }

  const { readFile: rf } = await import('node:fs/promises');
  const [indexHtml, adminHtml, adminJs] = await Promise.all([
    rf(new URL('../public/index.html', import.meta.url), 'utf8'),
    rf(new URL('../public/admin.html', import.meta.url), 'utf8'),
    rf(new URL('../public/admin.js', import.meta.url), 'utf8')
  ]);

  assert.ok(indexHtml.includes('data-billing-cycle="monthly"'));
  assert.ok(indexHtml.includes('data-billing-cycle="annual"'));
  assert.ok(indexHtml.includes('Save 20%'));

  assert.ok(adminHtml.includes('id="admin-mobile-nav"'));
  assert.ok(adminHtml.includes('data-page="telemetry"'));

  assert.ok(adminJs.includes('openConfirmDialog'));
  assert.ok(!/\bwindow\.confirm\b|\bconfirm\(/.test(adminJs));
  assert.ok(adminJs.includes('Live Poll: On (30s)'));
  assert.ok(adminJs.includes('Export Ledger CSV'));
  assert.ok(adminJs.includes('Shared B2B Contact Index'));
  assert.ok(adminJs.includes('Export Audit CSV'));
  assert.ok(adminJs.includes('/api/admin/billing/dismiss-pending'));
  assert.ok(adminJs.includes('/api/admin/billing/refresh-fx'));
  assert.ok(adminJs.includes('/api/admin/billing/clear-intents'));
});

test('dedicated Subscriptions & Paystack Transaction Log Viewer tab records logs and supports manual overrides', async () => {
  const ref = `jh_log_test_${Date.now()}`;
  logPaystackEvent({
    kind: 'manual_override',
    event: 'admin.plan_override',
    status: 'manual_override',
    reference: ref,
    email: 'override-check@example.com',
    tier: 'premium',
    billingCycle: 'annual',
    amountUsd: 1910.4,
    currency: 'USD',
    source: 'admin@jobhunta.com',
    message: 'Verified annual wire override'
  });

  const overview = await computeAdminOverview();
  assert.ok(Array.isArray(overview.paystackLogs));
  const logged = overview.paystackLogs.find(entry => entry.reference === ref);
  assert.ok(logged);
  assert.equal(logged.kind, 'manual_override');
  assert.equal(logged.tier, 'premium');
  assert.equal(logged.billingCycle, 'annual');

  const { readFile: rf } = await import('node:fs/promises');
  const [adminHtml, adminJs] = await Promise.all([
    rf(new URL('../public/admin.html', import.meta.url), 'utf8'),
    rf(new URL('../public/admin.js', import.meta.url), 'utf8')
  ]);

  assert.ok(adminHtml.includes('href="#subscriptions"'));
  assert.ok(adminHtml.includes('data-page="subscriptions"'));
  assert.ok(adminHtml.includes('id="nav-subs-badge"'));
  assert.ok(adminJs.includes("activePage === 'subscriptions'"));
  assert.ok(adminJs.includes('openManualOverrideModal'));
  assert.ok(adminJs.includes('openPaystackLogDetailModal'));
  assert.ok(adminJs.includes('exportPaystackLogsCsv'));
  assert.ok(adminJs.includes('Paystack Transaction, Webhook & Override Log Viewer'));
});

test('pricing billing toggle uses sliding spring pill and Usage & Telemetry matches executive view layout', async () => {
  const { readFile: rf } = await import('node:fs/promises');
  const [indexHtml, siteCss, adminJs, adminCss] = await Promise.all([
    rf(new URL('../public/index.html', import.meta.url), 'utf8'),
    rf(new URL('../public/site.css', import.meta.url), 'utf8'),
    rf(new URL('../public/admin.js', import.meta.url), 'utf8'),
    rf(new URL('../public/admin.css', import.meta.url), 'utf8')
  ]);

  assert.ok(indexHtml.includes('billing-toggle-pill'));
  assert.ok(indexHtml.includes('syncTogglePill'));
  assert.ok(siteCss.includes('.billing-toggle-pill'));
  assert.ok(siteCss.includes('cubic-bezier(0.34, 1.56, 0.64, 1)'));
  assert.ok(siteCss.includes('prefers-reduced-motion'));

  assert.ok(adminJs.includes('Usage, Engine Telemetry & B2B Index'));
  assert.ok(adminJs.includes('14-Day Engine Usage & Telemetry'));
  assert.ok(adminJs.includes('Lead-to-Reply Conversion Funnel'));
  assert.ok(adminJs.includes('telemetryMetric'));
  assert.ok(adminJs.includes('exportB2bCsv'));
  assert.ok(adminJs.includes('Shared B2B Contact Index'));
  assert.ok(adminCss.includes('.chart-summary-strip'));
});

test('mobile testimonial carousel, favicon 404 caching, and resilient agent metrics polling backoff are wired cleanly', async () => {
  const { readFile: rf } = await import('node:fs/promises');
  const [indexHtml, siteCss, appJs, serverMjs] = await Promise.all([
    rf(new URL('../public/index.html', import.meta.url), 'utf8'),
    rf(new URL('../public/site.css', import.meta.url), 'utf8'),
    rf(new URL('../public/app.js', import.meta.url), 'utf8'),
    rf(new URL('../server.mjs', import.meta.url), 'utf8')
  ]);

  assert.ok(indexHtml.includes('id="testimonials-carousel"'));
  assert.ok(indexHtml.includes('id="testimonials-track"'));
  assert.ok(indexHtml.includes('testimonials-dot'));
  assert.ok(indexHtml.includes('initTestimonialsCarousel'));
  assert.ok(siteCss.includes('.testimonials-controls'));
  assert.ok(siteCss.includes('.testimonials-dot.is-active'));

  assert.ok(appJs.includes('FAILED_AVATAR_CACHE_KEY'));
  assert.ok(appJs.includes('isPublicFaviconHost'));
  assert.ok(appJs.includes('markAvatarFailed'));
  assert.ok(appJs.includes('apiErr.status = response.status'));
  assert.ok(appJs.includes('computeNextPollDelay'));
  assert.ok(appJs.includes('agentPollInFlight'));
  assert.ok(appJs.includes('agentPollFailures'));

  assert.ok(serverMjs.includes('const agentMetricsCache = new Map()'));
  assert.ok(serverMjs.includes('const agentMetricsInFlight = new Map()'));
});

test('Agent Studio process investigation animations, stage rail, persistent step drawers, and click-to-refresh are wired cleanly', async () => {
  const { readFile: rf } = await import('node:fs/promises');
  const [appJs, styleCss] = await Promise.all([
    rf(new URL('../public/app.js', import.meta.url), 'utf8'),
    rf(new URL('../public/style.css', import.meta.url), 'utf8')
  ]);

  assert.ok(appJs.includes('expandedTasksByRun'));
  assert.ok(appJs.includes('lastRunProgressPct'));
  assert.ok(appJs.includes('lastTaskStatusByRun'));
  assert.ok(appJs.includes('async function refreshRunStep'));
  assert.ok(appJs.includes('agent-live-strip'));
  assert.ok(appJs.includes('agent-stage-rail'));
  assert.ok(appJs.includes('agent-stage-seg'));
  assert.ok(appJs.includes('agent-mini-rail'));
  assert.ok(appJs.includes('agent-task-spinner'));
  assert.ok(appJs.includes('agent-task-bar-fill'));
  assert.ok(appJs.includes('agent-task-collapse'));
  assert.ok(appJs.includes('agent-task-feed'));
  assert.ok(appJs.includes('agent-task-update-btn'));
  assert.ok(appJs.includes('role\', \'progressbar\''));

  assert.ok(styleCss.includes('@keyframes agentBarShimmer'));
  assert.ok(styleCss.includes('@keyframes agentProgressSweep'));
  assert.ok(styleCss.includes('@keyframes agentTaskSpin'));
  assert.ok(styleCss.includes('@keyframes agentMiniPulse'));
  assert.ok(styleCss.includes('@keyframes agentStepFlash'));
  assert.ok(styleCss.includes('.agent-stage-rail'));
  assert.ok(styleCss.includes('.agent-task-collapse'));
  assert.ok(styleCss.includes('.agent-task.is-expanded .agent-task-collapse'));
  assert.ok(styleCss.includes('.agent-live-strip'));
});

test('Agent Studio Web Worker background polling, worker heartbeat, and animated step-by-step investigation timeline are wired cleanly', async () => {
  const { readFile: rf } = await import('node:fs/promises');
  const [workerJs, appJs, styleCss, serverMjs] = await Promise.all([
    rf(new URL('../public/agent-worker.js', import.meta.url), 'utf8'),
    rf(new URL('../public/app.js', import.meta.url), 'utf8'),
    rf(new URL('../public/style.css', import.meta.url), 'utf8'),
    rf(new URL('../server.mjs', import.meta.url), 'utf8')
  ]);

  assert.ok(workerJs.includes('/api/agents/runs'));
  assert.ok(workerJs.includes('computeNextDelay'));
  assert.ok(workerJs.includes('parseRetryAfterMs'));
  assert.ok(workerJs.includes("action: 'continue', runNow: true"));

  assert.ok(serverMjs.includes("'/agent-worker.js': ['agent-worker.js', 'text/javascript; charset=utf-8']"));
  assert.ok(serverMjs.includes("discoveryRows('agent_worker_status'"));
  assert.ok(serverMjs.includes('workerStatus: workerRow'));
  assert.ok(serverMjs.includes('qstashConfigured:'));

  assert.ok(appJs.includes('ensureAgentBackgroundWorker'));
  assert.ok(appJs.includes('stopAgentBackgroundWorker'));
  assert.ok(appJs.includes("new Worker('/agent-worker.js')"));
  assert.ok(appJs.includes('renderWorkerHeartbeatStrip'));
  assert.ok(appJs.includes('buildInvestigationCrawlTimeline'));
  assert.ok(appJs.includes('Homepage & footer crawling'));
  assert.ok(appJs.includes('Contact page inspection'));
  assert.ok(appJs.includes('Email & contact extraction'));

  assert.ok(styleCss.includes('@keyframes agentCrawlDrop'));
  assert.ok(styleCss.includes('@keyframes stageCrawlScan'));
  assert.ok(styleCss.includes('@keyframes stageInspectPulse'));
  assert.ok(styleCss.includes('@keyframes stageExtractShimmer'));
  assert.ok(styleCss.includes('@keyframes stageCheckPop'));
  assert.ok(styleCss.includes('@keyframes stageRowEnter'));
  assert.ok(styleCss.includes('.agent-worker-strip'));
  assert.ok(styleCss.includes('.agent-crawl-timeline'));
  assert.ok(styleCss.includes('.agent-crawl-line-fill'));
  assert.ok(styleCss.includes('.agent-crawl-status'));
  assert.ok(appJs.includes('stageStatusLabel'));
});

test('App errors route privately to Admin Events with redaction, deduplication, and clean non-admin UI copy', async () => {
  const { readFile: rf } = await import('node:fs/promises');
  const { logAppError } = await import('../server.mjs');
  const [serverMjs, appJs, adminHtml, adminJs, adminCss] = await Promise.all([
    rf(new URL('../server.mjs', import.meta.url), 'utf8'),
    rf(new URL('../public/app.js', import.meta.url), 'utf8'),
    rf(new URL('../public/admin.html', import.meta.url), 'utf8'),
    rf(new URL('../public/admin.js', import.meta.url), 'utf8'),
    rf(new URL('../public/admin.css', import.meta.url), 'utf8')
  ]);

  // Verify secret redaction and deduplication in logAppError
  const uniqRoute = `/api/agents/metrics-${Date.now()}?token=supersecret123`;
  const first = logAppError({
    source: 'api',
    severity: 'error',
    status: 503,
    route: uniqRoute,
    message: 'Failed with Bearer mysecrettokenvalue and key sk-1234567890abcdef12345',
    stack: 'Error: boom\n  at Bearer anothersecret999'
  });
  assert.ok(first && first.id);
  assert.ok(!first.message.includes('mysecrettokenvalue'));
  assert.ok(!first.message.includes('sk-1234567890abcdef12345'));
  assert.ok(!first.route.includes('supersecret123'));
  assert.ok(!first.stack.includes('anothersecret999'));
  const startCount = first.count;

  const dup = logAppError({
    source: 'api',
    severity: 'error',
    status: 503,
    route: uniqRoute,
    message: 'Failed with Bearer mysecrettokenvalue and key sk-1234567890abcdef12345'
  });
  assert.equal(dup.id, first.id);
  assert.equal(dup.count, startCount + 1);

  // Server routes & protections
  assert.ok(serverMjs.includes("path === '/api/client-errors'"));
  assert.ok(serverMjs.includes("path === '/api/admin/events'"));
  assert.ok(serverMjs.includes('checkClientErrorRateLimit'));
  assert.ok(serverMjs.includes('unresolvedErrorCount'));
  assert.ok(serverMjs.includes("Something went wrong on our end. Our team has been notified."));

  // Client silent reporting & clean non-admin UI copy
  assert.ok(appJs.includes('function reportAppError('));
  assert.ok(appJs.includes('function sanitizeUserErrorMessage('));
  assert.ok(appJs.includes("window.addEventListener('unhandledrejection'"));
  assert.ok(appJs.includes('const isAdminViewer = Boolean(currentUser?.isAdmin);'));
  assert.ok(appJs.includes('Updates paused briefly'));
  assert.ok(!appJs.includes('Check your Vercel environment variables (especially SESSION_SECRET)'));

  // Admin Events & Errors page
  assert.ok(adminHtml.includes('href="#events"'));
  assert.ok(adminHtml.includes('id="nav-events-badge"'));
  assert.ok(adminJs.includes("activePage === 'events'"));
  assert.ok(adminJs.includes('exportErrorEventsCsv'));
  assert.ok(adminJs.includes("api('/api/admin/events'"));
  assert.ok(adminCss.includes('.event-error-card'));
  assert.ok(adminCss.includes('.nav-badge.danger'));
});

test('Broadcast Center houses Global Notification Broadcast and Broadcast Mail with safe HTML/recipient resolution', async () => {
  const { readFile: rf } = await import('node:fs/promises');
  const { buildBroadcastEmailContent, resolveBroadcastRecipients } = await import('../server.mjs');
  const [serverMjs, adminJs, adminCss, envExample] = await Promise.all([
    rf(new URL('../server.mjs', import.meta.url), 'utf8'),
    rf(new URL('../public/admin.js', import.meta.url), 'utf8'),
    rf(new URL('../public/admin.css', import.meta.url), 'utf8'),
    rf(new URL('../.env.example', import.meta.url), 'utf8')
  ]);

  // Verify email HTML & plain text builder escapes HTML and blocks javascript: URLs
  const rendered = buildBroadcastEmailContent({
    subject: 'Spring Launch <script>alert(1)</script>',
    body: 'Hello <b>team</b>\n\nSecond paragraph.',
    ctaLabel: 'Open App',
    ctaUrl: 'javascript:alert(1)',
    recipientName: 'Ada <O>'
  });
  assert.ok(!rendered.htmlBody.includes('<script>'));
  assert.ok(!rendered.htmlBody.includes('javascript:alert(1)'));
  assert.ok(rendered.htmlBody.includes('&lt;script&gt;'));
  assert.ok(rendered.htmlBody.includes('Hi Ada &lt;O&gt;,'));
  assert.ok(rendered.textBody.includes('Second paragraph.'));

  // Verify recipient filtering & deduplication
  const sampleUsers = [
    { id: 'u1', email: 'alice@example.com', name: 'Alice', tier: 'gold', usage_date: '2099-01-01' },
    { id: 'u2', email: 'ALICE@example.com', name: 'Alice Dup', tier: 'gold', usage_date: '2099-01-01' },
    { id: 'u3', email: 'bob@example.com', name: 'Bob', tier: 'basic', usage_date: '2099-01-01' },
    { id: 'u4', email: 'suspended@example.com', name: 'Sus', tier: 'gold', usage_date: '2099-01-01' }
  ];
  const adminState = { userMeta: { u4: { status: 'suspended' } } };
  assert.deepEqual(
    resolveBroadcastRecipients({ allUsers: sampleUsers, adminState, audience: 'all' }).map(r => r.email),
    ['alice@example.com', 'bob@example.com']
  );
  assert.deepEqual(
    resolveBroadcastRecipients({ allUsers: sampleUsers, adminState, audience: 'gold' }).map(r => r.email),
    ['alice@example.com']
  );
  assert.deepEqual(
    resolveBroadcastRecipients({
      allUsers: sampleUsers,
      adminState,
      audience: 'custom',
      customEmails: ['custom@example.com', 'alice@example.com', 'not-an-email']
    }).map(r => r.email),
    ['custom@example.com', 'alice@example.com']
  );

  // Verify server endpoint & env docs
  assert.ok(serverMjs.includes("path === '/api/admin/broadcast-mail'"));
  assert.ok(serverMjs.includes('https://api.resend.com/emails'));
  assert.ok(serverMjs.includes('broadcastEmails'));
  assert.ok(envExample.includes('RESEND_API_KEY='));
  assert.ok(envExample.includes('BROADCAST_FROM_EMAIL='));

  // Verify #broadcast routing, single placement of Global Notification Broadcast, and Events filters
  assert.ok(adminJs.includes("'broadcast'") && /const VALID_PAGES\s*=\s*\[[^\]]*'broadcast'/.test(adminJs));
  assert.ok(adminJs.includes("$('#nav-broadcast-badge')"));
  const broadcastIdx = adminJs.indexOf("if (activePage === 'broadcast')");
  const eventsIdx = adminJs.indexOf("if (activePage === 'events')");
  const systemIdx = adminJs.indexOf("if (activePage === 'system')");
  assert.ok(broadcastIdx > 0 && eventsIdx > broadcastIdx && systemIdx > eventsIdx);
  const broadcastSection = adminJs.slice(broadcastIdx, eventsIdx);
  const eventsSection = adminJs.slice(eventsIdx, systemIdx);
  const systemSection = adminJs.slice(systemIdx);

  assert.ok(broadcastSection.includes('Global Customer Notification Broadcast'));
  assert.ok(broadcastSection.includes('Broadcast Mail to Users’ Inboxes'));
  assert.ok(broadcastSection.includes('/api/admin/broadcast-mail'));
  assert.ok(!systemSection.includes("el('h2', 'Global Customer Notification Broadcast')"));
  assert.ok(!systemSection.includes('addAnnouncement'));
  assert.ok(eventsSection.includes('eventQuery') && eventsSection.includes('eventSeverityFilter'));
  assert.ok(adminCss.includes('.broadcast-transport-bar'));
});

test('Pricing section includes interactive Outreach ROI Calculator wired to plan quotas and billing cycles', async () => {
  const { readFile: rf } = await import('node:fs/promises');
  const [indexHtml, siteCss] = await Promise.all([
    rf(new URL('../public/index.html', import.meta.url), 'utf8'),
    rf(new URL('../public/site.css', import.meta.url), 'utf8')
  ]);

  const pricingIdx = indexHtml.indexOf('id="pricing"');
  const testimonialsIdx = indexHtml.indexOf('id="testimonials"');
  const calcIdx = indexHtml.indexOf('id="roi-calculator"');
  assert.ok(pricingIdx > 0 && calcIdx > pricingIdx && testimonialsIdx > calcIdx);

  assert.ok(indexHtml.includes('data-roi-preset="agency"'));
  assert.ok(indexHtml.includes('data-roi-preset="freelancer"'));
  assert.ok(indexHtml.includes('data-roi-plan="gold"'));
  assert.ok(indexHtml.includes('id="roi-daily-emails"'));
  assert.ok(indexHtml.includes('id="roi-reply-rate"'));
  assert.ok(indexHtml.includes('id="roi-close-rate"'));
  assert.ok(indexHtml.includes('id="roi-deal-value"'));
  assert.ok(indexHtml.includes('id="roi-active-days"'));
  assert.ok(indexHtml.includes('id="roi-monthly-revenue"'));
  assert.ok(indexHtml.includes('id="roi-start-cta"'));
  assert.ok(indexHtml.includes("jh:billing-cycle-change"));

  assert.ok(siteCss.includes('.roi-calculator'));
  assert.ok(siteCss.includes('.roi-results-panel'));
  assert.ok(siteCss.includes('.roi-plan-tabs'));
});

test('Seasonal promo code banner & discount vouchers validate server-side and apply to Paystack, landing pricing, and ROI calculator', async () => {
  const { readFile: rf } = await import('node:fs/promises');
  const mockAdminState = {
    promoBanner: {
      enabled: true,
      badgeText: 'Spring Special',
      headline: 'Save 25% on any paid plan',
      code: 'SPRING25',
      discountPct: 25,
      targetTier: 'all',
      endsAt: '2099-12-31'
    },
    promoCodes: [
      {
        code: 'SPRING25',
        tier: 'gold',
        days: 7,
        discountPct: 25,
        targetTier: 'all',
        maxUses: 10,
        usesCount: 0,
        redeemedBy: [],
        active: true,
        expiresAt: '2099-12-31T00:00:00.000Z'
      },
      {
        code: 'GOLDONLY40',
        tier: 'gold',
        days: 7,
        discountPct: 40,
        targetTier: 'gold',
        maxUses: 5,
        usesCount: 0,
        redeemedBy: [],
        active: true,
        expiresAt: '2099-12-31T00:00:00.000Z'
      }
    ]
  };

  const banner = getPublicActivePromoBanner(mockAdminState);
  assert.ok(banner && banner.enabled);
  assert.equal(banner.code, 'SPRING25');
  assert.equal(banner.discountPct, 25);

  const validAll = findValidDiscountVoucher(mockAdminState, 'spring25', 'silver', 'user-1');
  assert.equal(validAll.valid, true);
  assert.equal(validAll.discountPct, 25);

  const mismatchTier = findValidDiscountVoucher(mockAdminState, 'GOLDONLY40', 'silver', 'user-1');
  assert.equal(mismatchTier.valid, false);
  assert.ok(mismatchTier.reason.toLowerCase().includes('gold'));

  assert.equal(recordVoucherUseOnState(mockAdminState, 'SPRING25', 'user-1'), true);
  assert.equal(mockAdminState.promoCodes[0].usesCount, 1);
  assert.equal(findValidDiscountVoucher(mockAdminState, 'SPRING25', 'silver', 'user-1').valid, false);

  const discountedQuote = computePaystackPlanAmount('gold', 'USD', getEffectiveTierCatalog(), { USD: 1 }, 'monthly', 25);
  assert.equal(discountedQuote.promoDiscountPct, 25);
  assert.equal(discountedQuote.billingUsd, 59.25);
  assert.equal(discountedQuote.amountMinor, 5925);

  const [indexHtml, siteCss, adminJs, appJs, serverMjs] = await Promise.all([
    rf(new URL('../public/index.html', import.meta.url), 'utf8'),
    rf(new URL('../public/site.css', import.meta.url), 'utf8'),
    rf(new URL('../public/admin.js', import.meta.url), 'utf8'),
    rf(new URL('../public/app.js', import.meta.url), 'utf8'),
    rf(new URL('../server.mjs', import.meta.url), 'utf8')
  ]);

  assert.ok(indexHtml.includes('id="seasonal-promo-banner-shell"'));
  assert.ok(indexHtml.includes('id="promo-banner-dismiss"'));
  assert.ok(indexHtml.includes('id="pricing-voucher-form"'));
  assert.ok(indexHtml.includes('jh:promo-voucher-change'));
  assert.ok(siteCss.includes('.promo-banner-shell'));
  assert.ok(siteCss.includes('.pricing-price-old'));
  assert.ok(adminJs.includes('Seasonal Promo Banner (Above Pricing)'));
  assert.ok(adminJs.includes('Feature in Banner'));
  assert.ok(appJs.includes('applyCheckoutVoucherCode'));
  assert.ok(appJs.includes('promo-checkout-box'));
  assert.ok(serverMjs.includes("path === '/api/billing/promo'"));
});

test('Agent Studio Pause, Stop, Resume controls and button audit work cleanly without duplicate handlers', async () => {
  const { readFile: rf } = await import('node:fs/promises');
  let nowMs = 1_700_000_000_000;
  const planned = planBusinessInvestigation({
    runId: 'run-pause-test',
    userId: 'u-pause-test',
    business: { name: 'Pause Test Bakery', industry: 'Bakery', city: 'Austin' },
    now: new Date(nowMs).toISOString()
  });
  const tasks = structuredClone(planned.tasks);
  const activity = [];
  const messages = [];
  const repo = {
    run: structuredClone(planned.run),
    tasks,
    activity,
    messages,
    async getRun() { return this.run; },
    async listTasks() { return tasks; },
    async listMessages() { return messages; },
    async updateRun(_id, patch) { this.run = { ...this.run, ...patch }; return this.run; },
    async updateTask(id, patch) {
      const idx = tasks.findIndex(t => t.id === id);
      tasks[idx] = { ...tasks[idx], ...patch };
      return tasks[idx];
    },
    async claimTask(id, lease) {
      const t = tasks.find(item => item.id === id);
      if (!t || (!['pending', 'retrying'].includes(t.status) && !(t.status === 'running' && Date.parse(t.lease_until) <= nowMs))) return null;
      t.status = 'running';
      t.attempts++;
      t.lease_until = lease.leaseUntil;
      return t;
    },
    async appendMessage(_runId, msg) { messages.push(msg); },
    async appendActivity(_runId, ev) { activity.push(ev); }
  };

  // Complete first task using advanceAgentRun, then pause mid-run
  const step1 = await advanceAgentRun({
    runId: repo.run.id,
    repository: repo,
    clock: () => (nowMs += 1000),
    registry: {
      business_research: async () => ({ summary: 'Researched root & footer', candidateContacts: [] })
    }
  });
  assert.equal(step1.outcome, 'completed');

  const paused = await pauseAgentRun(repo.run.id, repo, () => (nowMs += 1000));
  assert.equal(paused.status, 'paused');

  // Advancing while paused must remain paused and not run remaining tasks
  const whilePaused = await advanceAgentRun({
    runId: repo.run.id,
    repository: repo,
    clock: () => (nowMs += 1000),
    registry: {
      website_audit: async () => {
        throw new Error('Should not execute while paused');
      }
    }
  });
  assert.equal(whilePaused.outcome, 'paused');

  // Stop/cancel must mark run cancelled and cancel remaining tasks immediately
  const stopped = await cancelAgentRun(repo.run.id, repo, () => (nowMs += 1000));
  assert.equal(stopped.status, 'cancelled');
  assert.equal(tasks[0].status, 'complete');
  assert.ok(tasks.slice(1).every(t => t.status === 'cancelled'));

  const [appJs, styleCss, serverMjs] = await Promise.all([
    rf(new URL('../public/app.js', import.meta.url), 'utf8'),
    rf(new URL('../public/style.css', import.meta.url), 'utf8'),
    rf(new URL('../server.mjs', import.meta.url), 'utf8')
  ]);

  assert.ok(appJs.includes('agent-pause-btn'));
  assert.ok(appJs.includes('agent-stop-btn'));
  assert.ok(appJs.includes("action: 'start'"));
  assert.ok(appJs.includes("action: 'pause'"));
  assert.ok(appJs.includes("action: 'stop'"));
  assert.ok(appJs.includes("action: 'retry_failed', runNow: true"));
  assert.ok(appJs.includes("action: 'retry_now', forceRetry: true"));
  assert.ok(appJs.includes("run.status === 'paused' ? 'Resume'"));
  assert.equal(appJs.match(/'Send email manually'/g)?.length || 0, 2); // primary action + readyBanner shortcut (duplicate removed)
  assert.ok(styleCss.includes('.agent-status-paused'));
  assert.ok(styleCss.includes('.agent-live-strip.is-paused'));
  assert.equal(serverMjs.match(/input\.action === 'continue'/g)?.length || 0, 1);
  assert.ok(serverMjs.includes("input.action === 'start'"));
  assert.ok(serverMjs.includes("input.action === 'pause'"));
  assert.ok(serverMjs.includes("input.action === 'retry_failed'"));
  assert.ok(serverMjs.includes("input.action === 'advance' || input.action === 'retry_now'"));
  assert.ok(serverMjs.includes("input.action === 'cancel' || input.action === 'stop'"));
  assert.ok(serverMjs.includes('requestAgentQueueWake(req)'));
});

test('Python research enriches missing emails and persists evidence with the saved business', async () => {
  const { readFile: rf } = await import('node:fs/promises');
  const [appJs, serverMjs] = await Promise.all([
    rf(new URL('../public/app.js', import.meta.url), 'utf8'),
    rf(new URL('../server.mjs', import.meta.url), 'utf8')
  ]);
  assert.ok(appJs.includes("api('/api/enrich', emailEnrichmentPayload(lead))"));
  assert.ok(appJs.includes("'emailResearch'"));
  assert.ok(serverMjs.includes('if (!enriched.email && process.env.PYTHON_WORKER_URL?.trim()'));
  assert.ok(serverMjs.includes('mergePythonEmailResearch(enriched, pythonResult)'));
  assert.ok(serverMjs.includes("'emailResearch'"));
  assert.ok(serverMjs.includes("path === '/api/leads/enrichment'"));
});

test('Deep root website inspection combs footer/contact emails and handles e-commerce storefronts cleanly', async () => {
  const { readFile: rf } = await import('node:fs/promises');
  const rootHtml = `
    <html>
      <head>
        <title>Aura Roasters</title>
        <meta name="generator" content="Shopify" />
        <script src="https://cdn.shopify.com/s/files/1/shop.js"></script>
      </head>
      <body>
        <main><a href="/products/espresso-blend">Espresso Blend</a><a href="/cart">Cart (0)</a></main>
        <footer>
          <a href="/contact-us">Contact Us</a>
          <a href="/policies/contact-information">Contact Information</a>
          <a href="mailto:wholesale@auraroasters.com">wholesale@auraroasters.com</a>
        </footer>
      </body>
    </html>
  `;
  const contactHtml = `
    <html><head><title>Contact Aura</title></head><body><h1>Contact Aura Roasters</h1><p>Email support@auraroasters.com or call +1 (512) 555-0199.</p></body></html>
  `;

  const ecomDetect = detectEcommerceWebsite({ html: rootHtml, urlStr: 'https://auraroasters.com/products/espresso-blend', platform: 'Shopify' });
  assert.equal(ecomDetect.isEcommerce, true);

  const storefront = detectEcommerceStorefront(rootHtml, 'https://auraroasters.com');
  assert.equal(storefront.isEcommerce, true);

  const rootCandidates = extractFooterAndContactCandidates(rootHtml, 'https://auraroasters.com/products/espresso-blend');
  assert.ok(rootCandidates.footerEmails.includes('wholesale@auraroasters.com'));
  assert.ok(rootCandidates.contactLinks.some(u => u.url.endsWith('/contact-us')));

  const sitePages = {
    'https://auraroasters.com/': rootHtml,
    'https://auraroasters.com/contact-us': contactHtml,
    'https://auraroasters.com/policies/contact-information': contactHtml
  };

  const crawlRes = await crawlBusinessWebsite({
    website: 'https://auraroasters.com/products/espresso-blend',
    maxPages: 5,
    batchSize: 5,
    skipEcommerceCatalog: true,
    safeFetchPublicPage: async targetUrl => sitePages[targetUrl]
      ? { url: targetUrl, status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, html: sitePages[targetUrl] }
      : { url: targetUrl, status: 404, headers: { 'content-type': 'text/html; charset=utf-8' }, html: '' },
    isRobotsAllowed: async () => true
  });
  assert.equal(crawlRes.isEcommerceSite, true);
  assert.equal(crawlRes.ecommerceSkippedCatalog, true);
  const visitedUrls = crawlRes.pages.map(p => p.url);
  assert.ok(visitedUrls.includes('https://auraroasters.com/'));
  assert.ok(!visitedUrls.some(u => u.includes('/products/') || u.includes('/cart')));
  assert.ok(visitedUrls.some(u => u.includes('contact')));
  const combinedEmails = crawlRes.newPages.flatMap(p => extractEmailsFromHtml(p.html || '', 'auraroasters.com'));
  assert.ok(combinedEmails.includes('wholesale@auraroasters.com'));
  assert.ok(combinedEmails.includes('support@auraroasters.com'));

  const [appHtml, appJs, serverMjs] = await Promise.all([
    rf(new URL('../public/app.html', import.meta.url), 'utf8'),
    rf(new URL('../public/app.js', import.meta.url), 'utf8'),
    rf(new URL('../server.mjs', import.meta.url), 'utf8')
  ]);

  assert.ok(!appHtml.includes('id="ecommerce-root-mode"'), 'E-commerce coverage is automatic, not an optional user toggle');
  assert.ok(appJs.includes('ecommerceRootMode'));
  assert.ok(appJs.includes('isEcommerceSite'));
  assert.ok(serverMjs.includes('combRootWebsiteDetails'));
  assert.ok(serverMjs.includes('ecommerceRootMode'));
  assert.ok(serverMjs.includes('sourceHierarchy.isDeepPage'));
});

test('Python research service diagnostics and logs live inside #status page (not sidebar footer) with ops guardrails routes restored', async () => {
  const { readFile: rf } = await import('node:fs/promises');
  const [adminHtml, adminJs, adminCss, serverMjs] = await Promise.all([
    rf(new URL('../public/admin.html', import.meta.url), 'utf8'),
    rf(new URL('../public/admin.js', import.meta.url), 'utf8'),
    rf(new URL('../public/admin.css', import.meta.url), 'utf8'),
    rf(new URL('../server.mjs', import.meta.url), 'utf8')
  ]);

  // Sidebar footer status widget removed
  assert.ok(!adminHtml.includes('admin-sidebar-status-widget'));
  assert.ok(!adminHtml.includes('sidebar-status-dot'));
  assert.ok(!adminJs.includes('sidebar-status-dot'));
  assert.ok(!adminJs.includes('sidebar-status-sub'));

  // Dedicated Python service & filterable logs inside #status page
  assert.ok(adminHtml.includes('id="nav-status-badge"'));
  assert.ok(adminJs.includes('Python Research Service & Gemini Engine'));
  assert.ok(adminJs.includes('Probe Python Worker'));
  assert.ok(adminJs.includes('Filter Python Logs'));
  assert.ok(adminJs.includes("action: 'probe_python'"));
  assert.ok(adminJs.includes('status-live-logs-card'));
  assert.ok(adminJs.includes('statusLogFilter'));
  assert.ok(adminJs.includes('statusLoading'));
  assert.ok(adminJs.includes('statusError'));
  assert.ok(adminCss.includes('.python-service-card'));
  assert.ok(adminCss.includes('.status-banner-card'));

  // Telegram secret fields stay masked/password-typed in UI
  assert.ok(adminJs.includes("type: 'password', placeholder: botTokPlaceholder"));
  assert.ok(adminJs.includes("type: 'password', placeholder: webhookPlaceholder"));

  // Server wires ops-guardrails, Python worker logging, sanitized origin, and protected routes
  assert.ok(serverMjs.includes("from './ops-guardrails.mjs'"));
  assert.ok(serverMjs.includes("service: 'python_worker'"));
  assert.ok(serverMjs.includes('buildPythonWorkerDiagnostics'));
  assert.ok(serverMjs.includes('sanitizeWorkerUrlConfig'));
  assert.ok(serverMjs.includes("path === '/api/admin/status'"));
  assert.ok(serverMjs.includes("path === '/api/admin/ops-config'"));
  assert.ok(serverMjs.includes("path === '/api/admin/self-heal'"));
  assert.ok(serverMjs.includes("path === '/api/admin/telegram/test'"));
  assert.ok(serverMjs.includes("path === '/api/telegram/webhook'"));
  assert.ok(serverMjs.includes('verifyTelegramWebhookSecret'));
});

test('Hugging Face AI telemetry, diagnostics card, and INFO/WARNING/ERROR/CRITICAL severity toggles are wired cleanly', async () => {
  const { readFile: rf } = await import('node:fs/promises');
  const { rankLeadsBySemanticMatch } = await import('../agents/semantic-match.mjs');

  // Test Hugging Face telemetry callback on success and HTTP 429 failure
  const prevEmbedProvider = process.env.EMBEDDING_PROVIDER;
  const prevToken = process.env.HF_TOKEN;
  const prevModel = process.env.HF_EMBEDDING_MODEL;
  const prevFetch = globalThis.fetch;
  const telemetryEvents = [];
  try {
    process.env.EMBEDDING_PROVIDER = 'huggingface';
    process.env.HF_TOKEN = 'hf_test_token_123';
    process.env.HF_EMBEDDING_MODEL = 'sentence-transformers/all-MiniLM-L6-v2';

    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          { index: 0, embedding: [1, 0, 0] },
          { index: 1, embedding: [0.9, 0.1, 0] }
        ],
        usage: { total_tokens: 42 }
      })
    });
    const okRes = await rankLeadsBySemanticMatch({
      query: 'plumbing services',
      leads: [{ id: 'hf-lead-1', name: 'Acme Plumbing', industry: 'Plumbing' }],
      onTelemetry: ev => telemetryEvents.push(ev)
    });
    assert.equal(okRes.provider, 'huggingface');
    assert.equal(telemetryEvents.length, 1);
    assert.equal(telemetryEvents[0].ok, true);
    assert.equal(telemetryEvents[0].status, 200);
    assert.equal(telemetryEvents[0].tokens, 42);

    globalThis.fetch = async () => ({
      ok: false,
      status: 429,
      json: async () => ({ error: 'Rate limit exceeded' })
    });
    await assert.rejects(
      () => rankLeadsBySemanticMatch({
        query: 'roofing contractors',
        leads: [{ id: 'hf-lead-2', name: 'Peak Roofing', industry: 'Roofing' }],
        fallbackToGeminiOverride: false,
        onTelemetry: ev => telemetryEvents.push(ev)
      }),
      err => err?.provider === 'huggingface' && err?.httpStatus === 429
    );
    assert.equal(telemetryEvents.length, 2);
    assert.equal(telemetryEvents[1].ok, false);
    assert.equal(telemetryEvents[1].status, 429);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevEmbedProvider === undefined) delete process.env.EMBEDDING_PROVIDER;
    else process.env.EMBEDDING_PROVIDER = prevEmbedProvider;
    if (prevToken === undefined) delete process.env.HF_TOKEN;
    else process.env.HF_TOKEN = prevToken;
    if (prevModel === undefined) delete process.env.HF_EMBEDDING_MODEL;
    else process.env.HF_EMBEDDING_MODEL = prevModel;
  }

  const [adminJs, adminCss, serverMjs] = await Promise.all([
    rf(new URL('../public/admin.js', import.meta.url), 'utf8'),
    rf(new URL('../public/admin.css', import.meta.url), 'utf8'),
    rf(new URL('../server.mjs', import.meta.url), 'utf8')
  ]);

  assert.ok(serverMjs.includes('checkHuggingFaceHealth'));
  assert.ok(serverMjs.includes('buildHuggingFaceDiagnostics'));
  assert.ok(serverMjs.includes("action === 'probe_huggingface'"));
  assert.ok(serverMjs.includes("'huggingface'"));
  assert.ok(serverMjs.includes('Number.isFinite(parsedStatus)'));

  assert.ok(adminJs.includes('Hugging Face AI (Semantic Embeddings)'));
  assert.ok(adminJs.includes('Probe Hugging Face'));
  assert.ok(adminJs.includes('Filter HF Logs'));
  assert.ok(adminJs.includes('statusSeverityFilters'));
  assert.ok(adminJs.includes("['info', 'INFO']"));
  assert.ok(adminJs.includes("['warning', 'WARNING']"));
  assert.ok(adminJs.includes("['error', 'ERROR']"));
  assert.ok(adminJs.includes("['critical', 'CRITICAL']"));
  assert.ok(adminCss.includes('.hf-service-card'));
  assert.ok(adminCss.includes('.sev-toggle.sev-critical.active'));
});

test('Multi-model Hugging Face Router adapter supports chat/fast/embeddings roles, Gemini fallback, deduplicated probing, and single telemetry emit', async () => {
  const { readFile: rf } = await import('node:fs/promises');
  const {
    resolveHuggingFaceConfig,
    createHuggingFaceAdapter,
    probeHuggingFaceModels
  } = await import('../agents/huggingface-adapter.mjs');
  const { createModelAdapter } = await import('../agents/model-adapter.mjs');

  // Config resolution: fast inherits chat when unset; fallback flag parses false
  const cfgInherited = resolveHuggingFaceConfig({
    HF_TOKEN: 'hf_tok',
    HF_CHAT_MODEL: 'meta-llama/Llama-3.3-70B-Instruct'
  });
  assert.equal(cfgInherited.anyConfigured, true);
  assert.equal(cfgInherited.fastModel, 'meta-llama/Llama-3.3-70B-Instruct');
  assert.equal(cfgInherited.fallbackToGemini, true);
  assert.equal(cfgInherited.models.find(m => m.role === 'fast')?.inheritedFromChat, true);

  const cfgExplicit = resolveHuggingFaceConfig({
    HF_TOKEN: 'hf_tok',
    HF_EMBEDDING_MODEL: 'BAAI/bge-m3',
    HF_CHAT_MODEL: 'meta-llama/Llama-3.3-70B-Instruct',
    HF_FAST_MODEL: 'Qwen/Qwen2.5-7B-Instruct',
    HF_FALLBACK_TO_GEMINI: 'false'
  });
  assert.equal(cfgExplicit.fastModel, 'Qwen/Qwen2.5-7B-Instruct');
  assert.equal(cfgExplicit.fallbackToGemini, false);

  const cfgAdmin = resolveHuggingFaceConfig({
    HF_TOKEN: 'hf_tok', HF_EMBEDDING_MODEL: 'env/embedding', HF_CHAT_MODEL: 'env/chat'
  }, { hfEmbeddingModel: 'admin/embedding', hfChatModel: 'admin/chat', fallbackToGemini: false });
  const probedAdminModels = [];
  await probeHuggingFaceModels({
    token: cfgAdmin.token, embeddingModel: cfgAdmin.embeddingModel, chatModel: cfgAdmin.chatModel,
    fastModel: cfgAdmin.explicitFastModel, fallbackToGemini: cfgAdmin.fallbackToGemini,
    fetchFn: async (_url, options) => {
      const { model } = JSON.parse(options.body);
      probedAdminModels.push(model);
      return Response.json({ data: [{ embedding: [1, 0] }], choices: [{ message: { content: 'ok' } }] });
    }
  });
  assert.deepEqual(probedAdminModels.sort(), ['admin/chat', 'admin/embedding']);
  assert.equal(cfgAdmin.fastModel, 'admin/chat');

  // Adapter success + telemetry
  const telemetry = [];
  let fallbackCalls = 0;
  const okAdapter = createHuggingFaceAdapter({
    model: 'meta-llama/Llama-3.3-70B-Instruct',
    role: 'chat',
    token: 'hf_tok',
    fallbackAdapter: { generateJson: async () => { fallbackCalls += 1; return { source: 'gemini' }; } },
    fallbackToGemini: true,
    onTelemetry: ev => telemetry.push(ev),
    fetchFn: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: '{"summary":"Great fit"}' } }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
      })
    })
  });
  const okOut = await okAdapter.generateJson({ system: 'sys', prompt: 'hi' });
  assert.equal(okOut.summary, 'Great fit');
  assert.equal(fallbackCalls, 0);
  assert.equal(telemetry.length, 1);
  assert.equal(telemetry[0].tokens, 15);
  assert.equal(telemetry[0].ok, true);

  // useSearch delegates straight to Gemini fallback without hitting HF fetch
  let hfCalledOnSearch = false;
  const searchAdapter = createHuggingFaceAdapter({
    model: 'meta-llama/Llama-3.3-70B-Instruct',
    role: 'chat',
    token: 'hf_tok',
    fallbackAdapter: { generateJson: async () => { fallbackCalls += 1; return { source: 'gemini-search' }; } },
    fallbackToGemini: true,
    onTelemetry: ev => telemetry.push(ev),
    fetchFn: async () => { hfCalledOnSearch = true; throw new Error('Should not call HF'); }
  });
  const searchOut = await searchAdapter.generateJson({ system: 'sys', prompt: 'q', useSearch: true });
  assert.equal(searchOut.source, 'gemini-search');
  assert.equal(hfCalledOnSearch, false);
  assert.equal(fallbackCalls, 1);

  // Invalid JSON emits telemetry ONCE and falls back to Gemini
  const badJsonTel = [];
  const badJsonAdapter = createHuggingFaceAdapter({
    model: 'Qwen/Qwen2.5-7B-Instruct',
    role: 'fast',
    token: 'hf_tok',
    fallbackAdapter: { generateJson: async () => ({ recovered: true }) },
    fallbackToGemini: true,
    onTelemetry: ev => badJsonTel.push(ev),
    fetchFn: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: 'not valid json at all' } }],
        usage: { total_tokens: 9 }
      })
    })
  });
  const recovered = await badJsonAdapter.generateJson({ system: 'sys', prompt: 'hi' });
  assert.equal(recovered.recovered, true);
  assert.equal(badJsonTel.length, 1);
  assert.equal(badJsonTel[0].ok, false);
  assert.equal(badJsonTel[0].status, 502);

  // Deduplicated probing: identical chat & fast models only probed once alongside embeddings
  const probedUrls = [];
  const probeSame = await probeHuggingFaceModels({
    token: 'hf_tok',
    embeddingModel: 'BAAI/bge-m3',
    chatModel: 'meta-llama/Llama-3.3-70B-Instruct',
    fastModel: 'meta-llama/Llama-3.3-70B-Instruct',
    fetchFn: async url => {
      probedUrls.push(String(url));
      if (String(url).includes('/embeddings')) {
        return { ok: true, status: 200, json: async () => ({ data: [{ embedding: [0.1, 0.2] }], usage: { total_tokens: 3 } }) };
      }
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"ok":true}' } }], usage: { total_tokens: 4 } }) };
    }
  });
  assert.equal(probeSame.status, 'operational');
  assert.equal(probedUrls.length, 2);
  assert.equal(probeSame.results.length, 2);

  // Distinct fast model triggers 3 probes
  const probedUrls3 = [];
  const probeDistinct = await probeHuggingFaceModels({
    token: 'hf_tok',
    embeddingModel: 'BAAI/bge-m3',
    chatModel: 'meta-llama/Llama-3.3-70B-Instruct',
    fastModel: 'Qwen/Qwen2.5-7B-Instruct',
    fetchFn: async url => {
      probedUrls3.push(String(url));
      if (String(url).includes('/embeddings')) {
        return { ok: true, status: 200, json: async () => ({ data: [{ embedding: [0.1, 0.2] }] }) };
      }
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"ok":true}' } }] }) };
    }
  });
  assert.equal(probedUrls3.length, 3);
  assert.equal(probeDistinct.results.length, 3);

  // createModelAdapter honors explicit gemini and auto HF routing
  const prevTok = process.env.HF_TOKEN;
  const prevChat = process.env.HF_CHAT_MODEL;
  const prevFast = process.env.HF_FAST_MODEL;
  try {
    process.env.HF_TOKEN = 'hf_tok';
    process.env.HF_CHAT_MODEL = 'meta-llama/Llama-3.3-70B-Instruct';
    process.env.HF_FAST_MODEL = 'Qwen/Qwen2.5-7B-Instruct';
    assert.equal(createModelAdapter({ provider: 'gemini' }).provider, 'gemini');
    const autoChat = createModelAdapter({ role: 'chat' });
    assert.equal(autoChat.provider, 'huggingface');
    assert.equal(autoChat.model, 'meta-llama/Llama-3.3-70B-Instruct');
    const autoFast = createModelAdapter({ role: 'fast' });
    assert.equal(autoFast.provider, 'huggingface');
    assert.equal(autoFast.model, 'Qwen/Qwen2.5-7B-Instruct');
  } finally {
    if (prevTok === undefined) delete process.env.HF_TOKEN; else process.env.HF_TOKEN = prevTok;
    if (prevChat === undefined) delete process.env.HF_CHAT_MODEL; else process.env.HF_CHAT_MODEL = prevChat;
    if (prevFast === undefined) delete process.env.HF_FAST_MODEL; else process.env.HF_FAST_MODEL = prevFast;
  }

  // Wiring assertions across server.mjs, admin.js, admin.css, and .env.example
  const [serverMjs, adminJs, adminCss, envEx] = await Promise.all([
    rf(new URL('../server.mjs', import.meta.url), 'utf8'),
    rf(new URL('../public/admin.js', import.meta.url), 'utf8'),
    rf(new URL('../public/admin.css', import.meta.url), 'utf8'),
    rf(new URL('../.env.example', import.meta.url), 'utf8')
  ]);
  assert.ok(serverMjs.includes('createTrackedModelAdapter'));
  assert.ok(serverMjs.includes('probeHuggingFaceModels'));
  assert.ok(serverMjs.includes('useHfFast'));
  assert.ok(serverMjs.includes(", 'inbox_copilot'"));
  assert.ok(adminJs.includes('hf-models-grid'));
  assert.ok(adminJs.includes('Fallback to Gemini'));
  assert.ok(adminCss.includes('.hf-models-grid'));
  assert.ok(envEx.includes('HF_CHAT_MODEL='));
  assert.ok(envEx.includes('HF_FAST_MODEL='));
  assert.ok(envEx.includes('HF_FALLBACK_TO_GEMINI=true'));
});

test('AI Worker Model Service page displays HF roles/latency/fallback, remediation hints (402/400/404), and downgrades unreachable /api/enrich noise to warn', async () => {
  const { readFile: rf } = await import('node:fs/promises');
  const { probeHuggingFaceModels } = await import('../agents/huggingface-adapter.mjs');

  // Verify HTTP 402 billing hint and HTTP 400 non-HF model ID hint
  const probeErr = await probeHuggingFaceModels({
    token: 'hf_tok',
    embeddingModel: 'gemini-embedding-2',
    chatModel: 'Qwen/Qwen2.5-72B-Instruct',
    fetchFn: async url => {
      if (String(url).includes('/embeddings')) {
        return {
          ok: false,
          status: 400,
          json: async () => ({ error: { message: "The requested model 'gemini-embedding-2' does not exist." } })
        };
      }
      return {
        ok: false,
        status: 402,
        json: async () => ({ error: { message: 'Add a card and verify it with 3D Secure to get credits' } })
      };
    }
  });
  const embResult = probeErr.results.find(r => r.role === 'embeddings');
  const chatResult = probeErr.results.find(r => r.role === 'chat');
  assert.equal(embResult?.httpStatus, 400);
  assert.match(embResult?.hint || '', /BAAI\/bge-m3/);
  assert.equal(chatResult?.httpStatus, 402);
  assert.match(chatResult?.hint || '', /billing\/credits/i);

  const [adminHtml, adminJs, adminCss, serverMjs] = await Promise.all([
    rf(new URL('../public/admin.html', import.meta.url), 'utf8'),
    rf(new URL('../public/admin.js', import.meta.url), 'utf8'),
    rf(new URL('../public/admin.css', import.meta.url), 'utf8'),
    rf(new URL('../server.mjs', import.meta.url), 'utf8')
  ]);

  assert.ok(adminHtml.includes('href="#ai-models"'));
  assert.ok(adminHtml.includes('AI Worker Model Service'));
  assert.ok(adminHtml.includes('id="nav-ai-models-badge"'));
  assert.ok(adminJs.includes("'ai-models'"));
  assert.ok(adminJs.includes("activePage === 'ai-models'"));
  assert.ok(adminJs.includes('Connected Hugging Face Models (Embedding, Chat, Fast)'));
  assert.ok(adminJs.includes('Health Check Latency'));
  assert.ok(adminJs.includes('Fallback Status'));
  assert.ok(adminJs.includes('Probe All Models'));
  assert.ok(adminCss.includes('.ai-model-cards-grid'));
  assert.ok(adminCss.includes('.ai-remediation-note'));
  assert.ok(serverMjs.includes('Python Worker HTTP 404'));
  assert.ok(serverMjs.includes('EXTERNAL_SITE_UNREACHABLE'));
});

test('Hugging Face HTTP 402 falls back gracefully to Gemini chat/embeddings without failing health probes, and non-HF model IDs skip HF /v1/embeddings', async () => {
  const { probeHuggingFaceModels, createHuggingFaceAdapter } = await import('../agents/huggingface-adapter.mjs');
  const { rankLeadsBySemanticMatch } = await import('../agents/semantic-match.mjs');

  // 1. Health probe with HTTP 402 + Gemini fallback enabled reports degraded (not outage) and ok: true
  const probe402 = await probeHuggingFaceModels({
    token: 'hf_tok',
    embeddingModel: 'BAAI/bge-m3',
    chatModel: 'Qwen/Qwen2.5-72B-Instruct',
    fallbackToGemini: true,
    geminiConfigured: true,
    fetchFn: async () => ({
      ok: false,
      status: 402,
      json: async () => ({ error: { message: 'Add a card for Inference Providers credits' } })
    })
  });
  assert.equal(probe402.ok, true);
  assert.equal(probe402.status, 'degraded');
  assert.equal(probe402.fallbackActive, true);
  assert.ok(probe402.results.every(r => r.status === 'degraded' && r.fallbackActive === true));

  // 2. Chat adapter catches HTTP 402 and falls back to Gemini with fallbackUsed telemetry
  const chatTel = [];
  const chatAdapter = createHuggingFaceAdapter({
    model: 'Qwen/Qwen2.5-72B-Instruct',
    role: 'chat',
    token: 'hf_tok',
    fallbackToGemini: true,
    fallbackAdapter: { generateJson: async () => ({ ok: true, from: 'gemini' }) },
    onTelemetry: ev => chatTel.push(ev),
    fetchFn: async () => ({
      ok: false,
      status: 402,
      json: async () => ({ error: { message: 'credits exhausted' } })
    })
  });
  const chatOut = await chatAdapter.generateJson({ system: 'sys', prompt: 'hello' });
  assert.equal(chatOut.from, 'gemini');
  assert.equal(chatTel.length, 1);
  assert.equal(chatTel[0].status, 402);
  assert.equal(chatTel[0].fallbackUsed, true);

  // 3. Semantic match skips non-HF model ID ('gemini-embedding-2') and falls back on HF HTTP 402
  const prevEmbedProvider = process.env.EMBEDDING_PROVIDER;
  const prevTok = process.env.HF_TOKEN;
  const prevModel = process.env.HF_EMBEDDING_MODEL;
  const prevFb = process.env.HF_FALLBACK_TO_GEMINI;
  const prevFetch = globalThis.fetch;
  try {
    process.env.EMBEDDING_PROVIDER = 'huggingface';
    process.env.HF_TOKEN = 'hf_tok';
    process.env.HF_FALLBACK_TO_GEMINI = 'true';
    const mockEmbedClient = {
      models: {
        embedContent: async () => ({ embeddings: [{ values: [0.8, 0.2, 0.1] }] })
      }
    };

    // Case A: non-HF model ID never calls fetch
    let fetchCalls = 0;
    process.env.HF_EMBEDDING_MODEL = 'gemini-embedding-2';
    globalThis.fetch = async () => { fetchCalls += 1; throw new Error('Should not hit HF'); };
    const skipTel = [];
    const skipRes = await rankLeadsBySemanticMatch({
      query: 'dentists',
      leads: [{ id: 'l1', name: 'Bright Dental' }],
      embedClient: mockEmbedClient,
      onTelemetry: ev => skipTel.push(ev)
    });
    assert.equal(fetchCalls, 0);
    assert.equal(skipRes.provider, 'gemini');
    assert.equal(skipRes.fallbackUsed, true);
    assert.equal(skipTel[0].fallbackUsed, true);

    // Case B: valid HF model ID hits HTTP 402 and falls back to Gemini embeddings
    process.env.HF_EMBEDDING_MODEL = 'BAAI/bge-m3';
    globalThis.fetch = async () => ({
      ok: false,
      status: 402,
      json: async () => ({ error: 'Add a card to unlock credits' })
    });
    const fb402Tel = [];
    const fb402Res = await rankLeadsBySemanticMatch({
      query: 'roofers',
      leads: [{ id: 'l2', name: 'Summit Roofing' }],
      embedClient: mockEmbedClient,
      onTelemetry: ev => fb402Tel.push(ev)
    });
    assert.equal(fb402Res.provider, 'gemini');
    assert.equal(fb402Res.fallbackUsed, true);
    assert.equal(fb402Tel[0].status, 402);
    assert.equal(fb402Tel[0].fallbackUsed, true);

    for (const failure of [408, 429, 500, 502, 503, 504, 'timeout', 'network']) {
      const telemetry = [];
      globalThis.fetch = async (_url, options) => {
        assert.equal(JSON.parse(options.body).model, 'admin/embedding');
        if (failure === 'timeout') throw new DOMException('Deadline expired', 'TimeoutError');
        if (failure === 'network') throw new TypeError('fetch failed');
        return new Response(null, { status: failure });
      };
      const result = await rankLeadsBySemanticMatch({
        query: 'roofers', leads: [{ id: 'l2', name: 'Summit Roofing' }],
        hfEmbeddingModelOverride: 'admin/embedding', embedClient: mockEmbedClient,
        onTelemetry: event => telemetry.push(event)
      });
      assert.equal(result.provider, 'gemini', String(failure));
      assert.equal(result.fallbackUsed, true);
      assert.equal(telemetry[0].status, failure === 'timeout' ? 408 : failure === 'network' ? 0 : failure);
      assert.equal(telemetry[0].fallbackUsed, true);
    }

    for (const [status, fallbackToGeminiOverride] of [[401, true], [429, false]]) {
      globalThis.fetch = async () => new Response(null, { status });
      await assert.rejects(rankLeadsBySemanticMatch({
        query: 'roofers', leads: [{ id: 'l2', name: 'Summit Roofing' }],
        embedClient: mockEmbedClient, fallbackToGeminiOverride
      }), { httpStatus: status });
    }
  } finally {
    globalThis.fetch = prevFetch;
    if (prevEmbedProvider === undefined) delete process.env.EMBEDDING_PROVIDER; else process.env.EMBEDDING_PROVIDER = prevEmbedProvider;
    if (prevTok === undefined) delete process.env.HF_TOKEN; else process.env.HF_TOKEN = prevTok;
    if (prevModel === undefined) delete process.env.HF_EMBEDDING_MODEL; else process.env.HF_EMBEDDING_MODEL = prevModel;
    if (prevFb === undefined) delete process.env.HF_FALLBACK_TO_GEMINI; else process.env.HF_FALLBACK_TO_GEMINI = prevFb;
  }
});

test('Local Transformers.js embeddings run zero-credit semantic matching with caching, probe check, and Gemini fallback', async () => {
  const { readFile: rf } = await import('node:fs/promises');
  const { embedLocalTexts, probeLocalEmbeddings, DEFAULT_LOCAL_EMBEDDING_MODEL } = await import('../agents/local-embeddings.mjs');
  const { rankLeadsBySemanticMatch } = await import('../agents/semantic-match.mjs');

  const fakePipelineFactory = async () => async texts => ({
    tolist: () => texts.map(t => (/plumb|pipe/i.test(t) ? [0.95, 0.1, 0.05] : [0.05, 0.1, 0.95]))
  });

  const emb = await embedLocalTexts(['plumbing repair', 'dental clinic'], {
    model: DEFAULT_LOCAL_EMBEDDING_MODEL,
    pipelineFactory: fakePipelineFactory
  });
  assert.equal(emb.vectors.length, 2);
  assert.equal(emb.vectors[0].length, 3);

  const probe = await probeLocalEmbeddings({ pipelineFactory: fakePipelineFactory });
  assert.equal(probe.ok, true);
  assert.equal(probe.status, 'operational');
  assert.equal(probe.dimensions, 3);
  assert.match(probe.detail, /0 API credits/);

  const tel = [];
  const res = await rankLeadsBySemanticMatch({
    query: 'emergency plumber',
    leads: [
      { id: 'loc-1', name: 'Apex Plumbing', industry: 'Plumbing' },
      { id: 'loc-2', name: 'Smile Dental', industry: 'Dentistry' }
    ],
    localPipelineFactory: fakePipelineFactory,
    onTelemetry: ev => tel.push(ev)
  });
  assert.equal(res.provider, 'local');
  assert.equal(res.creditsUsed, 0);
  assert.equal(res.matches[0].id, 'loc-1');
  assert.equal(tel[0].provider, 'local');
  assert.equal(tel[0].tokens, 0);

  // If local model fails to load, falls back cleanly to Gemini embeddings
  const failingFactory = async () => { throw new Error('Model download blocked'); };
  const fbTel = [];
  const fbRes = await rankLeadsBySemanticMatch({
    query: 'roofing contractor',
    leads: [{ id: 'loc-3', name: 'Peak Roofing', industry: 'Roofing' }],
    localPipelineFactory: failingFactory,
    embedClient: { models: { embedContent: async () => ({ embeddings: [{ values: [0.5, 0.5, 0.1] }] }) } },
    onTelemetry: ev => fbTel.push(ev)
  });
  assert.equal(fbRes.provider, 'gemini');
  assert.equal(fbRes.fallbackUsed, true);
  assert.equal(fbTel[0].provider, 'local');
  assert.equal(fbTel[0].fallbackUsed, true);

  const [serverMjs, adminJs, envEx] = await Promise.all([
    rf(new URL('../server.mjs', import.meta.url), 'utf8'),
    rf(new URL('../public/admin.js', import.meta.url), 'utf8'),
    rf(new URL('../.env.example', import.meta.url), 'utf8')
  ]);
  assert.ok(serverMjs.includes('probe_local_embeddings'));
  assert.ok(serverMjs.includes('local_transformers'));
  assert.ok(adminJs.includes('Local Transformers Embeddings (Zero Credits)'));
  assert.ok(adminJs.includes('Probe Local Model'));
  assert.ok(envEx.includes('EMBEDDING_PROVIDER=local'));
  assert.ok(envEx.includes('LOCAL_EMBEDDING_MODEL=Xenova/all-MiniLM-L6-v2'));
});

test('aiRouting defaults to zero-credit local embeddings + Gemini chat, honors overrides, and wires Admin diagnostics & customer Smart Match feedback', async () => {
  const { createDefaultOpsState, normalizeOpsState, DEFAULT_AI_ROUTING } = await import('../ops-guardrails.mjs');
  const { rankLeadsBySemanticMatch } = await import('../agents/semantic-match.mjs');
  const { readFile: rf } = await import('node:fs/promises');

  const state = createDefaultOpsState();
  assert.equal(state.opsConfig.aiRouting.embeddingProvider, 'local');
  assert.equal(state.opsConfig.aiRouting.chatProvider, 'gemini');
  assert.equal(state.opsConfig.aiRouting.localEmbeddingModel, DEFAULT_AI_ROUTING.localEmbeddingModel);
  assert.equal(state.opsConfig.aiRouting.fallbackToGemini, true);

  // Invalid enums safely fall back to defaults
  state.opsConfig.aiRouting = {
    embeddingProvider: 'invalid_provider',
    chatProvider: 'bogus',
    localEmbeddingModel: '  Xenova/bge-small-en-v1.5\n ',
    hfChatModel: 'Qwen/Qwen2.5-72B-Instruct',
    hfFastModel: '',
    fallbackToGemini: false
  };
  normalizeOpsState(state);
  assert.equal(state.opsConfig.aiRouting.embeddingProvider, 'local');
  assert.equal(state.opsConfig.aiRouting.chatProvider, 'gemini');
  assert.equal(state.opsConfig.aiRouting.localEmbeddingModel, 'Xenova/bge-small-en-v1.5');
  assert.equal(state.opsConfig.aiRouting.hfChatModel, 'Qwen/Qwen2.5-72B-Instruct');
  assert.equal(state.opsConfig.aiRouting.fallbackToGemini, false);

  // rankLeadsBySemanticMatch honors providerOverride: 'gemini' even when local factory is provided
  const fakeEmbedClient = { models: { embedContent: async () => ({ embeddings: [{ values: [0.2, 0.8, 0.1] }] }) } };
  const geminiRes = await rankLeadsBySemanticMatch({
    query: 'emergency dentist',
    leads: [{ id: 'g-1', name: 'Bright Smile', industry: 'Dental' }],
    providerOverride: 'gemini',
    embedClient: fakeEmbedClient
  });
  assert.equal(geminiRes.provider, 'gemini');

  // rankLeadsBySemanticMatch honors providerOverride: 'local' with custom local model override
  const fakeLocalFactory = async () => async texts => ({
    tolist: () => texts.map((_, i) => [i === 0 ? 0.9 : 0.8, 0.1, 0.1])
  });
  const localRes = await rankLeadsBySemanticMatch({
    query: 'roof repair',
    leads: [{ id: 'l-1', name: 'Apex Roofing', industry: 'Roofing' }],
    providerOverride: 'local',
    localModelOverride: 'Xenova/all-MiniLM-L6-v2',
    localPipelineFactory: fakeLocalFactory
  });
  assert.equal(localRes.provider, 'local');
  assert.equal(localRes.creditsUsed, 0);

  const [serverMjs, adminJs, appJs] = await Promise.all([
    rf(new URL('../server.mjs', import.meta.url), 'utf8'),
    rf(new URL('../public/admin.js', import.meta.url), 'utf8'),
    rf(new URL('../public/app.js', import.meta.url), 'utf8')
  ]);

  assert.ok(serverMjs.includes('function getEffectiveAiRouting()'));
  assert.ok(serverMjs.includes('function buildPerUserAiUsage('));
  assert.ok(serverMjs.includes("action === 'resolve_warnings'"));
  assert.ok(serverMjs.includes('likelyCause'));
  assert.ok(serverMjs.includes('checklist: ['));

  assert.ok(adminJs.includes('Live Provider Routing & Model Selector'));
  assert.ok(adminJs.includes('Switch to Zero-Credit Local + Gemini'));
  assert.ok(adminJs.includes('HTTP 404 Guided Debugger'));
  assert.ok(adminJs.includes('Copy Render Checklist'));
  assert.ok(adminJs.includes('Per-User AI Usage & Cost Tracking'));
  assert.ok(adminJs.includes('Resolve Warning Noise'));
  assert.ok(adminJs.includes('Open Notifications'));
  assert.ok(adminJs.includes('Test Daily Summary'));

  assert.ok(appJs.includes('Local AI · 0 Credits'));
  assert.ok(appJs.includes('Strong match'));
  assert.ok(appJs.includes('Good match'));
  assert.ok(appJs.includes('Fallback used'));
});

test('local embeddings diagnostics runner, Python auto-ping health monitor widget, and Telegram verification/scheduler work cleanly', async () => {
  const { runLocalEmbeddingsDiagnostics } = await import('../agents/local-embeddings.mjs');
  const { verifyTelegramBot, isTelegramDigestDue } = await import('../ops-guardrails.mjs');
  const { readFile: rf } = await import('node:fs/promises');

  const fakePipelineFactory = async () => async texts => ({
    tolist: () => texts.map((_, i) => {
      if (i === 0) return [1, 0, 0];
      if (i === 1) return [0.95, 0.3122, 0];
      return [0, 1, 0];
    })
  });

  const diag = await runLocalEmbeddingsDiagnostics({
    query: 'emergency plumber',
    snippets: ['24 hour emergency plumber', 'bakery and coffee shop'],
    pipelineFactory: fakePipelineFactory
  });
  assert.equal(diag.ok, true);
  assert.equal(diag.status, 'pass');
  assert.equal(diag.dimensions, 3);
  assert.equal(diag.normCheckOk, true);
  assert.equal(diag.rankingCheckOk, true);
  assert.equal(diag.creditsUsed, 0);
  assert.equal(diag.results[0].text, '24 hour emergency plumber');

  const badDiag = await runLocalEmbeddingsDiagnostics({
    pipelineFactory: async () => { throw new Error('ONNX load error'); }
  });
  assert.equal(badDiag.ok, false);
  assert.equal(badDiag.status, 'fail');
  assert.match(badDiag.summary, /FAIL/);

  const botOk = await verifyTelegramBot({
    botToken: '123:abc',
    fetchFn: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, result: { id: 99, username: 'jobhunta_ops_bot', first_name: 'Job Hunta' } })
    })
  });
  assert.equal(botOk.ok, true);
  assert.equal(botOk.username, 'jobhunta_ops_bot');

  const botFail = await verifyTelegramBot({
    botToken: 'bad',
    fetchFn: async () => ({
      ok: false,
      status: 401,
      json: async () => ({ ok: false, description: 'Unauthorized' })
    })
  });
  assert.equal(botFail.ok, false);
  assert.equal(botFail.error, 'Unauthorized');

  const now = Date.parse('2026-12-27T12:00:00Z');
  assert.equal(isTelegramDigestDue({ enabled: false, ready: true, summaryAlertsEnabled: true }, 'summary', now), false);
  assert.equal(isTelegramDigestDue({ enabled: true, ready: true, summaryAlertsEnabled: true, summaryInterval: 'daily', lastSummarySentAt: null }, 'summary', now), true);
  assert.equal(isTelegramDigestDue({ enabled: true, ready: true, summaryAlertsEnabled: true, summaryInterval: 'daily', lastSummarySentAt: '2026-12-27T11:30:00Z' }, 'summary', now), false);
  assert.equal(isTelegramDigestDue({ enabled: true, ready: true, reportsEnabled: true, reportCadence: 'weekly', lastReportSentAt: '2026-12-19T12:00:00Z' }, 'report', now), true);

  const [serverMjs, adminJs, envEx] = await Promise.all([
    rf(new URL('../server.mjs', import.meta.url), 'utf8'),
    rf(new URL('../public/admin.js', import.meta.url), 'utf8'),
    rf(new URL('../.env.example', import.meta.url), 'utf8')
  ]);

  assert.ok(serverMjs.includes("action === 'test_local_embeddings'"));
  assert.ok(serverMjs.includes("path === '/api/admin/telegram/verify'"));
  assert.ok(serverMjs.includes('checkScheduledTelegramDigests'));
  assert.ok(serverMjs.includes('warning: 1'));

  assert.ok(adminJs.includes('Diagnostics Test Runner (Xenova/all-MiniLM-L6-v2)'));
  assert.ok(adminJs.includes('Run Diagnostics Test'));
  assert.ok(adminJs.includes('Auto-Ping Monitor:'));
  assert.ok(adminJs.includes('Guided Setup & Troubleshooting Instructions (FastAPI / Render)'));
  assert.ok(adminJs.includes('Verify Bot Token'));
  assert.ok(adminJs.includes('Test Weekly Report'));

  assert.ok(envEx.includes('TELEGRAM_BOT_TOKEN='));
  assert.ok(envEx.includes('TELEGRAM_CHAT_ID='));
  assert.ok(envEx.includes('TELEGRAM_WEBHOOK_SECRET='));
});

test('Telegram webhook helpers, real-time alert formatters, and Admin Settings panel wiring', async () => {
  const {
    normalizeOpsState,
    formatTelegramPaymentAlert,
    formatTelegramSignupAlert,
    formatTelegramOutageAlert,
    formatTelegramAnomalyAlert,
    setTelegramWebhook,
    getTelegramWebhookInfo,
    deleteTelegramWebhook
  } = await import('../ops-guardrails.mjs');

  // Normalization preserves and defaults new webhook/alert fields
  const defaulted = normalizeOpsState({});
  assert.equal(defaulted.opsConfig.telegram.paymentAlertsEnabled, true);
  assert.equal(defaulted.opsConfig.telegram.signupAlertsEnabled, true);
  assert.equal(defaulted.opsConfig.telegram.outageAlertsEnabled, true);
  assert.equal(defaulted.opsConfig.telegram.anomalyAlertsEnabled, true);
  assert.equal(defaulted.opsConfig.telegram.webhookUrlOverride, '');

  const customized = normalizeOpsState({
    opsConfig: {
      telegram: {
        paymentAlertsEnabled: false,
        signupAlertsEnabled: true,
        outageAlertsEnabled: false,
        anomalyAlertsEnabled: true,
        webhookUrlOverride: 'https://ops.jobhunta.example/api/telegram/webhook'
      }
    }
  });
  assert.equal(customized.opsConfig.telegram.paymentAlertsEnabled, false);
  assert.equal(customized.opsConfig.telegram.outageAlertsEnabled, false);
  assert.equal(customized.opsConfig.telegram.webhookUrlOverride, 'https://ops.jobhunta.example/api/telegram/webhook');

  // Formatters produce concise, readable phone notifications
  const payMsg = formatTelegramPaymentAlert({
    event: 'charge.success',
    reference: 'PS_123',
    amountUsd: 49,
    currency: 'USD',
    email: 'buyer@example.com',
    tier: 'gold'
  });
  assert.match(payMsg, /PS_123/);
  assert.match(payMsg, /buyer@example\.com/);

  const signupMsg = formatTelegramSignupAlert({
    email: 'newuser@example.com',
    name: 'Ada Lovelace',
    tier: 'basic'
  });
  assert.match(signupMsg, /newuser@example\.com/);
  assert.match(signupMsg, /Ada Lovelace/);

  const outageMsg = formatTelegramOutageAlert({
    service: 'Python Research Worker',
    status: 'outage',
    detail: 'HTTP 404 on /healthz',
    latencyMs: 126
  });
  assert.match(outageMsg, /Python Research Worker/);
  assert.match(outageMsg, /HTTP 404/);

  const anomalyMsg = formatTelegramAnomalyAlert({
    category: 'rate_limit',
    userEmail: 'bot@example.com',
    reason: '42 blocked requests from single IP',
    route: '/api/search'
  });
  assert.match(anomalyMsg, /RATE_LIMIT/);
  assert.match(anomalyMsg, /42 blocked requests/);

  // setTelegramWebhook rejects non-HTTPS URLs
  const nonHttps = await setTelegramWebhook({
    botToken: '123:abc',
    webhookUrl: 'http://insecure.example.com/api/telegram/webhook',
    fetchFn: async () => { throw new Error('should not be called'); }
  });
  assert.equal(nonHttps.ok, false);
  assert.match(nonHttps.error, /https/i);

  // setTelegramWebhook posts valid HTTPS URL + secret_token
  let capturedSet = null;
  const setOk = await setTelegramWebhook({
    botToken: '123:abc',
    webhookUrl: 'https://ops.jobhunta.example/api/telegram/webhook',
    secretToken: 'sec_tok_99',
    fetchFn: async (url, init) => {
      capturedSet = { url, body: JSON.parse(init.body) };
      return { ok: true, status: 200, json: async () => ({ ok: true, result: true }) };
    }
  });
  assert.equal(setOk.ok, true);
  assert.equal(setOk.url, 'https://ops.jobhunta.example/api/telegram/webhook');
  assert.match(capturedSet.url, /\/setWebhook$/);
  assert.equal(capturedSet.body.url, 'https://ops.jobhunta.example/api/telegram/webhook');
  assert.equal(capturedSet.body.secret_token, 'sec_tok_99');

  // getTelegramWebhookInfo parses live metadata
  const infoOk = await getTelegramWebhookInfo({
    botToken: '123:abc',
    fetchFn: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        result: {
          url: 'https://ops.jobhunta.example/api/telegram/webhook',
          pending_update_count: 2,
          last_error_message: ''
        }
      })
    })
  });
  assert.equal(infoOk.ok, true);
  assert.equal(infoOk.url, 'https://ops.jobhunta.example/api/telegram/webhook');
  assert.equal(infoOk.pendingUpdateCount, 2);

  // deleteTelegramWebhook succeeds
  const delOk = await deleteTelegramWebhook({
    botToken: '123:abc',
    fetchFn: async () => ({ ok: true, status: 200, json: async () => ({ ok: true, result: true }) })
  });
  assert.equal(delOk.ok, true);

  // Server & Admin UI wiring
  const { readFile: rf } = await import('node:fs/promises');
  const [serverMjs, adminJs, iconsMjs] = await Promise.all([
    rf(new URL('../server.mjs', import.meta.url), 'utf8'),
    rf(new URL('../public/admin.js', import.meta.url), 'utf8'),
    rf(new URL('../public/icons.mjs', import.meta.url), 'utf8')
  ]);

  assert.ok(serverMjs.includes("path === '/api/admin/telegram/webhook'"));
  assert.ok(serverMjs.includes('notifyTelegramOnPayment'));
  assert.ok(serverMjs.includes('notifyTelegramOnSignup'));
  assert.ok(serverMjs.includes('notifyTelegramOnOutage'));

  assert.ok(adminJs.includes('function buildTelegramNotificationPanel'));
  assert.ok(adminJs.includes('Telegram Webhook & Real-Time Phone Notifications'));
  assert.ok(adminJs.includes('Test Payment Webhook'));
  assert.ok(adminJs.includes('Test New User Signup'));
  assert.ok(adminJs.includes('Test AI Worker Outage'));
  assert.ok(adminJs.includes('Register Webhook'));

  assert.ok(iconsMjs.includes('activity:'));
});

test('Telegram self-chat-ID guard blocks bot messaging itself and getTelegramRecentChats discovers valid DM/group chats', async () => {
  const {
    isBotSelfChatId,
    sendTelegramMessage,
    getTelegramRecentChats
  } = await import('../ops-guardrails.mjs');

  assert.equal(isBotSelfChatId('123456789:ABC_def', '123456789'), true);
  assert.equal(isBotSelfChatId('123456789:ABC_def', '987654321'), false);
  assert.equal(isBotSelfChatId('123456789:ABC_def', '-100123456789'), false);

  let fetchCalled = false;
  const selfBlocked = await sendTelegramMessage({
    botToken: '123456789:ABC_def',
    chatId: '123456789',
    text: 'Test',
    fetchFn: async () => { fetchCalled = true; return { ok: true, json: async () => ({ ok: true }) }; }
  });
  assert.equal(selfBlocked.ok, false);
  assert.equal(fetchCalled, false, 'Should reject bot self-chat ID locally before hitting Telegram');
  assert.match(selfBlocked.error, /cannot message themselves/i);

  const detected = await getTelegramRecentChats({
    botToken: '123456789:ABC_def',
    fetchFn: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        result: [
          { message: { chat: { id: 123456789, type: 'private', first_name: 'SelfBot' }, text: '/start' } },
          { message: { chat: { id: 555666777, type: 'private', first_name: 'Ayoola', username: 'ayoola' }, text: '/start' } },
          { message: { chat: { id: -5573515732, type: 'group', title: 'Job Hunta AI' }, text: '' } }
        ]
      })
    })
  });
  assert.equal(detected.ok, true);
  assert.equal(detected.chats.length, 2, 'Should filter out the bot self ID and return DM + group');
  assert.equal(detected.chats[0].id, '555666777');
  assert.equal(detected.chats[1].id, '-5573515732');

  const webhookErr = await getTelegramRecentChats({
    botToken: '123456789:ABC_def',
    fetchFn: async () => ({
      ok: false,
      status: 409,
      json: async () => ({ ok: false, description: "Conflict: can't use getUpdates method while webhook is active" })
    })
  });
  assert.equal(webhookErr.ok, false);
  assert.match(webhookErr.error, /webhook is currently active/i);

  const { readFile: rf } = await import('node:fs/promises');
  const [serverMjs, adminJs] = await Promise.all([
    rf(new URL('../server.mjs', import.meta.url), 'utf8'),
    rf(new URL('../public/admin.js', import.meta.url), 'utf8')
  ]);
  assert.ok(serverMjs.includes("path === '/api/admin/telegram/detect-chats'"));
  assert.ok(serverMjs.includes('isBotSelfChatId(activeTokenForCheck, nextTg.chatId)'));
  assert.ok(adminJs.includes('Detect Chat IDs'));
});

test('Telegram threat categorization, error digest batching, interval scheduling, and /threats command', async () => {
  const {
    DEFAULT_TELEGRAM_CONFIG,
    TELEGRAM_ERROR_DIGEST_INTERVALS,
    classifyTelegramErrorThreat,
    formatTelegramErrorAlert,
    formatTelegramErrorDigest,
    getTelegramIntervalMs,
    isTelegramDigestDue,
    buildTelegramCommandReply,
    normalizeOpsState
  } = await import('../ops-guardrails.mjs');

  // Defaults & intervals
  assert.equal(DEFAULT_TELEGRAM_CONFIG.immediateThreatsEnabled, true);
  assert.equal(DEFAULT_TELEGRAM_CONFIG.errorDigestInterval, '30m');
  assert.ok(TELEGRAM_ERROR_DIGEST_INTERVALS.includes('immediate'));
  assert.ok(TELEGRAM_ERROR_DIGEST_INTERVALS.includes('5m'));
  assert.ok(TELEGRAM_ERROR_DIGEST_INTERVALS.includes('6h'));
  assert.equal(getTelegramIntervalMs('5m'), 5 * 60_000);
  assert.equal(getTelegramIntervalMs('6h'), 6 * 3_600_000);

  // Normalization preserves valid values and falls back on invalid ones
  const normValid = normalizeOpsState({ opsConfig: { telegram: { errorDigestInterval: '15m', summaryInterval: '6h', threatCooldownSec: 90 } } });
  assert.equal(normValid.opsConfig.telegram.errorDigestInterval, '15m');
  assert.equal(normValid.opsConfig.telegram.summaryInterval, '6h');
  assert.equal(normValid.opsConfig.telegram.threatCooldownSec, 90);
  const normBad = normalizeOpsState({ opsConfig: { telegram: { errorDigestInterval: 'invalid', threatCooldownSec: 1 } } });
  assert.equal(normBad.opsConfig.telegram.errorDigestInterval, '30m');
  assert.equal(normBad.opsConfig.telegram.threatCooldownSec, 15);

  // Immediate threat classifications
  assert.equal(classifyTelegramErrorThreat({ severity: 'error', message: 'Blocked SSRF attempt to 169.254.169.254' }).category, 'security_attack');
  assert.equal(classifyTelegramErrorThreat({ severity: 'error', message: 'Invalid Telegram webhook secret' }).immediate, true);
  assert.equal(classifyTelegramErrorThreat({ severity: 'error', message: 'Paystack webhook signature mismatch' }).category, 'billing_critical');
  assert.equal(classifyTelegramErrorThreat({ severity: 'error', message: 'Supabase RPC jobhunta_save_workspace failed' }).category, 'database_outage');
  assert.equal(classifyTelegramErrorThreat({ severity: 'error', message: 'Gemini API key not valid (401)' }).category, 'credential_failure');
  assert.equal(classifyTelegramErrorThreat({ severity: 'error', message: 'unhandledRejection: fatal crash' }).category, 'process_crash');
  assert.equal(classifyTelegramErrorThreat({ severity: 'warn', message: 'AI spending cap reached (100%)' }).category, 'ai_cap_breach');
  assert.equal(classifyTelegramErrorThreat({ severity: 'critical', message: 'Unexpected system fault' }).category, 'critical_system');

  // Routine (batched) error classifications
  const scrapeErr = classifyTelegramErrorThreat({ severity: 'error', route: '/api/enrich', message: 'Website scrape timed out after 7s' });
  assert.equal(scrapeErr.immediate, false);
  assert.equal(scrapeErr.category, 'external_scrape');

  const providerErr = classifyTelegramErrorThreat({ severity: 'error', route: '/api/search', message: 'Tavily returned HTTP 429' });
  assert.equal(providerErr.immediate, false);
  assert.equal(providerErr.category, 'provider_transient');

  const valErr = classifyTelegramErrorThreat({ severity: 'warn', route: '/api/lead', message: 'Enter a valid email' });
  assert.equal(valErr.immediate, false);
  assert.equal(valErr.category, 'validation_warning');

  // Formatting
  const threatMsg = formatTelegramErrorAlert({ severity: 'critical', source: 'security', route: '/api/enrich', message: 'Private network address blocked' });
  assert.match(threatMsg, /\[THREAT · IMMEDIATE\]/);
  assert.match(threatMsg, /Action:/);

  const digestEmpty = formatTelegramErrorDigest([], '30m');
  assert.match(digestEmpty, /No non-threat errors/);

  const digestText = formatTelegramErrorDigest([
    { category: 'external_scrape', label: 'External Website Scrape Error', route: '/api/enrich', message: 'Timed out', count: 3 },
    { category: 'provider_transient', label: 'Search/External Provider Transient Error', route: '/api/search', message: 'HTTP 429', count: 2 }
  ], '15m');
  assert.match(digestText, /Total: 5 routine error/);
  assert.match(digestText, /×3/);
  assert.match(digestText, /×2/);

  // Digest interval due checks
  const now = Date.parse('2026-12-29T00:00:00Z');
  assert.equal(isTelegramDigestDue({ enabled: true, ready: true, errorAlertsEnabled: true, errorDigestInterval: 'immediate' }, 'error_digest', now), false);
  assert.equal(isTelegramDigestDue({ enabled: true, ready: true, errorAlertsEnabled: true, errorDigestInterval: '30m', lastErrorDigestSentAt: '2026-12-28T23:45:00Z' }, 'error_digest', now), false);
  assert.equal(isTelegramDigestDue({ enabled: true, ready: true, errorAlertsEnabled: true, errorDigestInterval: '30m', lastErrorDigestSentAt: '2026-12-28T23:20:00Z' }, 'error_digest', now), true);
  assert.equal(isTelegramDigestDue({ enabled: true, ready: true, summaryAlertsEnabled: true, summaryInterval: '6h', lastSummarySentAt: '2026-12-28T17:30:00Z' }, 'summary', now), true);

  // /threats bot command
  const threatsReply = buildTelegramCommandReply('/threats', {
    errorEvents: [
      { resolved: false, severity: 'error', message: 'Supabase connection refused', count: 2 },
      { resolved: false, severity: 'error', route: '/api/enrich', message: 'Website scrape timed out', count: 5 }
    ],
    unusualUsageEvents: [{ resolved: false, userEmail: 'spam@example.com', reason: 'Burst traffic 90/min' }]
  });
  assert.match(threatsReply, /Active Threats \(2\)/);
  assert.match(threatsReply, /Database Outage/);
  assert.match(threatsReply, /Security Anomaly/);
  assert.ok(!threatsReply.includes('Website scrape timed out'), 'Routine errors should not appear under /threats');

  // Verify wiring in server.mjs and public/admin.js
  const { readFile: rf } = await import('node:fs/promises');
  const [serverMjs, adminJs] = await Promise.all([
    rf(new URL('../server.mjs', import.meta.url), 'utf8'),
    rf(new URL('../public/admin.js', import.meta.url), 'utf8')
  ]);
  assert.ok(serverMjs.includes('classifyTelegramErrorThreat(ev)'));
  assert.ok(serverMjs.includes("kind === 'error_digest'"));
  assert.ok(serverMjs.includes("kind === 'threat'"));
  assert.ok(serverMjs.includes('pendingTelegramErrors'));
  assert.ok(adminJs.includes('Non-Threat Error Update Interval'));
  assert.ok(adminJs.includes('Test Threat Alert (Immediate)'));
  assert.ok(adminJs.includes('immediateThreatsEnabled'));
});

test('Phase 1: hosted funnel/newsletter detection and tenant slug extraction', () => {
  const lp = isHostedFunnelOrNewsletterUrl('https://katewalkertraining.lpages.co/free-workshop');
  assert.equal(lp.isHostedFunnel, true);
  assert.equal(lp.platformName, 'Leadpages');
  assert.equal(lp.kind, 'hosted_landing_page');
  assert.equal(lp.tenantSlug, 'katewalkertraining');

  const bh = isHostedFunnelOrNewsletterUrl('https://growthnotes.beehiiv.com/p/issue-1');
  assert.equal(bh.isHostedFunnel, true);
  assert.equal(bh.platformName, 'Beehiiv');
  assert.equal(bh.kind, 'hosted_newsletter');
  assert.equal(bh.tenantSlug, 'growthnotes');

  const ml = isHostedFunnelOrNewsletterUrl('https://mailchi.mp/northgatedental/spring-offer');
  assert.equal(ml.isHostedFunnel, true);
  assert.equal(ml.platformName, 'Mailchimp');
  assert.equal(ml.tenantSlug, 'northgatedental');

  assert.equal(extractHostedTenantSlug('https://go.lpages.co/offer'), '');
  assert.equal(isHostedFunnelOrNewsletterUrl('https://katewalkertraining.com').isHostedFunnel, false);
});

test('Phase 1: resolveHostedParentWebsite links Leadpages subdomain to verified main domain and guards short slug collisions', async () => {
  const {
    discoverParentSiteCandidates,
    resolveHostedParentWebsite,
    scoreParentSiteLink,
    extractBrandPageSignature
  } = await import('../agents/discovery-semantics.mjs');

  const mockPipelineFactory = async () => async (texts) => {
    // Deterministic normalized unit vectors based on domain/topic keywords
    const vecs = texts.map(t => {
      const s = String(t || '').toLowerCase();
      const v = [
        /kate\s*walker|counsel|supervis|therap|lpcs/.test(s) ? 1 : 0.05,
        /bakery|bread|pastry|cafe/.test(s) ? 1 : 0.05,
        /ecommerce|shopify|cart/.test(s) ? 1 : 0.05,
        0.1
      ];
      const norm = Math.sqrt(v.reduce((a, b) => a + b * b, 0)) || 1;
      return v.map(x => x / norm);
    });
    return { tolist: () => vecs };
  };

  // Case A: katewalkertraining.lpages.co with outbound link, shared email domain, and matching pixel
  const lpHtml = `
    <html>
      <head>
        <title>Free LPC Supervisor Guide | Kate Walker Training</title>
        <script>fbq('init', '123456789012345');</script>
      </head>
      <body>
        <h1>Kate Walker Training</h1>
        <p>Continuing education and counseling supervision training for therapists.</p>
        <a href="https://katewalkertraining.com">Visit Official Site</a>
        <a href="mailto:hello@katewalkertraining.com">Email us</a>
      </body>
    </html>
  `;
  const mainHtml = `
    <html>
      <head>
        <title>Kate Walker Training — Counseling Supervision</title>
        <script>fbq('init', '123456789012345');</script>
      </head>
      <body>
        <h1>Kate Walker Training</h1>
        <p>Training academy and workshops for counseling supervisors.</p>
        <a href="https://katewalkertraining.lpages.co/free-guide">Download Free Guide</a>
        <a href="mailto:support@katewalkertraining.com">support@katewalkertraining.com</a>
      </body>
    </html>
  `;

  const candidates = discoverParentSiteCandidates(lpHtml, 'https://katewalkertraining.lpages.co/free-guide');
  assert.ok(candidates.some(c => c.rootDomain === 'katewalkertraining.com'));

  const res = await resolveHostedParentWebsite('https://katewalkertraining.lpages.co/free-guide', lpHtml, {
    pipelineFactory: mockPipelineFactory,
    fetchPageFn: async (url) => {
      if (url.includes('katewalkertraining.com')) {
        return { url: 'https://katewalkertraining.com/', html: mainHtml, status: 200, headers: {} };
      }
      return { url, html: '', status: 404, headers: {} };
    }
  });
  assert.equal(res.resolved, true);
  assert.equal(res.status, 'verified');
  assert.equal(res.mainUrl, 'https://katewalkertraining.com/');
  assert.ok(res.bestMatch.score >= 70);
  assert.ok(res.bestMatch.hardSignals.includes('outbound_link'));
  assert.ok(res.bestMatch.hardSignals.includes('reverse_backlink'));
  assert.ok(res.bestMatch.hardSignals.includes('shared_email_domain'));
  assert.ok(res.bestMatch.hardSignals.includes('shared_tracking_id'));
  assert.equal(res.bestMatch.semanticUsed, true);

  // Case B: Unrelated short-slug probe collision must be rejected (<45)
  const leadSig = extractBrandPageSignature(
    '<html><title>Apex Plumbing Offer</title><body>Emergency pipe repair.</body></html>',
    'https://apex.lpages.co/deal'
  );
  const unrelatedMainSig = extractBrandPageSignature(
    '<html><title>Apex Bakery</title><body>Artisan sourdough bread and pastries.</body></html>',
    'https://apex.com'
  );
  const collisionScore = await scoreParentSiteLink(
    leadSig,
    unrelatedMainSig,
    { origin: 'https://apex.com', rootDomain: 'apex.com', reasons: ['slug_probe'], fromSlugProbe: true },
    { tenantSlug: 'apex', pipelineFactory: mockPipelineFactory }
  );
  assert.equal(collisionScore.status, 'rejected');
  assert.ok(collisionScore.score < 45);
});

test('Phase 2: semantic niche fit, business-model classification, page-role ranking, deduplication, and fallback', async () => {
  const {
    scoreSemanticIndustryFit,
    scoreSemanticEntitySimilarity,
    classifyBusinessModel,
    classifyBusinessModelsBatch,
    rankPagesBySemanticRole,
    findSemanticDuplicatePairs
  } = await import('../agents/discovery-semantics.mjs');

  const basisFor = text => {
    const s = String(text || '').toLowerCase();
    const v = [
      /dental|dentist|clinic|medspa|plumber|roof/.test(s) ? 1 : 0.02,
      /shopify|add to cart|ecommerce|retail|physical products|shipping|skincare|candles/.test(s) ? 1 : 0.02,
      /coach|course|training|webinar|academy|counsel/.test(s) ? 1 : 0.02,
      /top 10|listicle|directory|wikipedia|yelp|forum/.test(s) ? 1 : 0.02,
      /contact|email address|phone number|inquiry form/.test(s) ? 1 : 0.02,
      /about us|founder|leadership|company story/.test(s) ? 1 : 0.02,
      /blog|archive|privacy|terms/.test(s) ? 1 : 0.02
    ];
    const norm = Math.sqrt(v.reduce((a, b) => a + b * b, 0)) || 1;
    return v.map(x => x / norm);
  };
  const mockPipelineFactory = async () => async (texts) => ({ tolist: () => texts.map(basisFor) });

  // 1. Semantic niche fit
  const fit = await scoreSemanticIndustryFit('cosmetic dental clinic', [
    { name: 'Bright Smile Dental', about: 'Cosmetic dentist clinic and Invisalign studio' },
    { name: 'Top 10 List', about: 'Top 10 directory blog roundup on Wikipedia' }
  ], { pipelineFactory: mockPipelineFactory });
  assert.equal(fit.length, 2);
  assert.ok(fit[0].semanticFitScore > fit[1].semanticFitScore, 'Clinic should outrank directory listicle');

  // 2. Semantic entity similarity
  const sim = await scoreSemanticEntitySimilarity(
    { name: 'Glow Skincare', about: 'Shopify skincare ecommerce store' },
    { name: 'Glow Skincare Official', about: 'Add to cart skincare retail physical products' },
    { pipelineFactory: mockPipelineFactory }
  );
  assert.equal(sim.usedTransformer, true);
  assert.ok(sim.similarity > 0.85);

  // 3. Business model classification
  const models = await classifyBusinessModelsBatch([
    { name: 'Glow Skincare', about: 'Shopify online retail store with add to cart and free shipping' },
    { name: 'Kate Walker Training', about: 'Online coach academy and webinar course training' },
    { name: 'Top 10 Directory', about: 'Top 10 listicle directory blog roundup on Yelp' }
  ], { pipelineFactory: mockPipelineFactory });
  assert.equal(models[0].id, 'dtc_ecommerce');
  assert.equal(models[0].source, 'transformer');
  assert.equal(models[1].id, 'coach_creator');
  assert.equal(models[2].isNoise, true);

  // 4. Page-role ranking
  const rankedPages = await rankPagesBySemanticRole([
    { url: 'https://example.com/blog/news', title: 'Blog Archive', text: 'General blog article and privacy policy' },
    { url: 'https://example.com/about', title: 'About Us', text: 'Founder story and leadership team' },
    { url: 'https://example.com/contact', title: 'Contact Us', text: 'Email address, phone number, inquiry form' }
  ], { pipelineFactory: mockPipelineFactory });
  assert.equal(rankedPages[0].pageRole, 'contact');
  assert.equal(rankedPages[1].pageRole, 'about');
  assert.equal(rankedPages[2].pageRole, 'blog_noise');

  // 5. Semantic duplicate detection across different domains
  const dups = await findSemanticDuplicatePairs([
    { website: 'https://glowskin.lpages.co', rootDomain: 'lpages.co', name: 'Glow Skincare', about: 'Shopify skincare ecommerce store with shipping' },
    { website: 'https://glowskincare.com', rootDomain: 'glowskincare.com', name: 'Glow Skincare', about: 'Shopify skincare ecommerce store with shipping' },
    { website: 'https://dentalstudio.com', rootDomain: 'dentalstudio.com', name: 'Dental Studio', about: 'Local dental clinic and cosmetic dentist' }
  ], { pipelineFactory: mockPipelineFactory, threshold: 0.9 });
  assert.equal(dups.length, 1);
  assert.equal(dups[0].indexA, 0);
  assert.equal(dups[0].indexB, 1);

  // 6. Graceful fallback when transformer throws
  const brokenFactory = async () => { throw new Error('ONNX runtime unavailable'); };
  const fallbackFit = await scoreSemanticIndustryFit('dental clinic', [{ name: 'Smile' }], { pipelineFactory: brokenFactory });
  assert.equal(fallbackFit, null);

  const fallbackModel = await classifyBusinessModel(
    { name: 'Shop Co', isEcommerceSite: true, about: 'Online shop' },
    { pipelineFactory: brokenFactory }
  );
  assert.equal(fallbackModel.source, 'heuristic');
  assert.equal(fallbackModel.id, 'dtc_ecommerce');

  const fallbackPages = await rankPagesBySemanticRole([
    { url: 'https://example.com/blog/post', title: 'Post' },
    { url: 'https://example.com/contact', title: 'Contact' }
  ], { pipelineFactory: brokenFactory });
  assert.equal(fallbackPages[0].pageRole, 'contact');
  assert.equal(fallbackPages[0].roleSource, 'heuristic');
});

test('Phase 1: inspectBusinessWebsite promotes verified Leadpages parent and mergeBusinessRecords preserves evidence', async () => {
  const { inspectBusinessWebsite } = await import('../server.mjs');
  const { mergeBusinessRecords } = await import('../public/platform-engine.mjs');

  const lpHtml = `
    <html>
      <head><title>Kate Walker Training Free Guide</title></head>
      <body>
        <h1>Kate Walker Training</h1>
        <p>Training and coaching for counseling supervisors.</p>
        <a href="https://katewalkertraining.com">Official Website</a>
        <a href="mailto:hello@katewalkertraining.com">hello@katewalkertraining.com</a>
      </body>
    </html>
  `;
  const mainHtml = `
    <html>
      <head><title>Kate Walker Training</title></head>
      <body>
        <h1>Kate Walker Training</h1>
        <p>Accredited counseling supervision courses and workshops.</p>
        <a href="https://katewalkertraining.lpages.co/free-guide">Free Guide</a>
        <a href="mailto:info@katewalkertraining.com">info@katewalkertraining.com</a>
      </body>
    </html>
  `;

  const insp = await inspectBusinessWebsite('https://katewalkertraining.lpages.co/free-guide', {
    forceRefresh: true,
    checkCname: false,
    combContactPages: false,
    enableSemantics: false,
    fetchPageFn: async (url) => {
      if (url.includes('lpages.co')) return { url: 'https://katewalkertraining.lpages.co/free-guide', html: lpHtml, status: 200, headers: {} };
      if (url.includes('katewalkertraining.com')) return { url: 'https://katewalkertraining.com/', html: mainHtml, status: 200, headers: {} };
      return { url, html: '', status: 404, headers: {} };
    }
  });

  assert.equal(insp.mainWebsiteResolved, true);
  assert.equal(insp.website, 'https://katewalkertraining.com/');
  assert.equal(insp.rootDomain, 'katewalkertraining.com');
  assert.equal(insp.hostedLandingPageUrl, 'https://katewalkertraining.lpages.co/free-guide');
  assert.ok(insp.detectedLandingPages.includes('https://katewalkertraining.lpages.co/free-guide'));
  assert.ok(insp.detectedPlatforms.some(p => p.name === 'Leadpages'));
  assert.ok(insp.platformLinkEvidence?.score >= 70);

  // Reverse dedupe: later discovery of the standalone .com merges cleanly without dropping Leadpages evidence
  const merged = mergeBusinessRecords(
    { website: 'https://katewalkertraining.com', name: 'Kate Walker Training', detectedPlatforms: [] },
    insp
  );
  assert.equal(merged.mainWebsiteResolved, true);
  assert.equal(merged.hostedLandingPageUrl, 'https://katewalkertraining.lpages.co/free-guide');
  assert.ok(merged.detectedPlatforms.some(p => p.name === 'Leadpages'));
});

test('Review fixes: 100% threat regex, legal link dampening, reverse-backlink boundary, boilerplate dup guard, and single-pass semantic batch', async () => {
  const { classifyTelegramErrorThreat } = await import('../ops-guardrails.mjs');
  const {
    extractBrandPageSignature,
    scoreParentSiteLink,
    findSemanticDuplicatePairs,
    enrichBusinessesSemanticallyBatch
  } = await import('../agents/discovery-semantics.mjs');

  // 1. "100%" triggers ai_cap_breach threat
  const capThreat = classifyTelegramErrorThreat({ severity: 'error', message: 'Daily AI spend reached 100% of limit' });
  assert.equal(capThreat.tier, 'threat');
  assert.equal(capThreat.category, 'ai_cap_breach');

  // 2. Legal/utility penalized outbound link does NOT get +40 hard ownership signal
  const leadSig = extractBrandPageSignature('<html><title>Offer</title><body><a href="https://vendor-cookie.com/privacy">Privacy</a></body></html>', 'https://brand.lpages.co/offer');
  const vendorSig = extractBrandPageSignature('<html><title>Vendor</title><body>Cookie tool for mybrand.lpages.co/other</body></html>', 'https://vendor-cookie.com');
  const legalScore = await scoreParentSiteLink(
    leadSig,
    vendorSig,
    { origin: 'https://vendor-cookie.com', rootDomain: 'vendor-cookie.com', reasons: ['outbound_link', 'legal_or_utility_penalty'] },
    { enableSemantics: false }
  );
  assert.ok(!legalScore.hardSignals.includes('outbound_link'));
  assert.ok(!legalScore.hardSignals.includes('reverse_backlink'));
  assert.equal(legalScore.status, 'rejected');

  // 3. Boilerplate short/unrelated duplicate guard prevents false positives
  const makeVecFactory = () => {
    let calls = 0;
    const factory = async () => async texts => ({
      tolist: () => texts.map(t => {
        const s = String(t || '').toLowerCase();
        const v = [/plumb/.test(s) ? 1 : 0.1, /shop|ecommerce/.test(s) ? 1 : 0.1, 0.1];
        const norm = Math.sqrt(v.reduce((a, b) => a + b * b, 0)) || 1;
        return v.map(x => x / norm);
      })
    });
    const countingFactory = async (...args) => {
      calls += 1;
      return factory(...args);
    };
    return { countingFactory, getCalls: () => calls };
  };

  const { countingFactory, getCalls } = makeVecFactory();
  const unrelatedBoilerplate = await findSemanticDuplicatePairs([
    { website: 'https://a.com', rootDomain: 'a.com', name: 'Alpha Drain', about: 'Residential plumbing services and emergency repairs in town' },
    { website: 'https://b.com', rootDomain: 'b.com', name: 'Zulu Pipe', about: 'Residential plumbing services and emergency repairs in town' }
  ], { pipelineFactory: countingFactory, threshold: 0.85 });
  assert.equal(unrelatedBoilerplate.length, 0, 'Unrelated brands with generic copy must not be flagged as duplicates');

  // 4. Single-pass enrichment embeds in ONE pipeline call
  const { countingFactory: batchFactory, getCalls: getBatchCalls } = makeVecFactory();
  const batchRes = await enrichBusinessesSemanticallyBatch([
    { website: 'https://glow.lpages.co', rootDomain: 'lpages.co', name: 'Glow Skin', about: 'Shopify skincare ecommerce store with free shipping' },
    { website: 'https://glowskin.com', rootDomain: 'glowskin.com', name: 'Glow Skin', about: 'Shopify skincare ecommerce store with free shipping' }
  ], { industry: 'skincare ecommerce', pipelineFactory: batchFactory });
  assert.equal(getBatchCalls(), 1, 'Single-pass enrichment should invoke local transformer pipeline once');
  assert.equal(batchRes.fitScores.length, 2);
  assert.equal(batchRes.models.length, 2);
  assert.equal(batchRes.dupPairs.length, 1);

  // 5. Gemini adapter never accepts a Hugging Face repo model ID (e.g. Qwen/Qwen2.5-72B-Instruct)
  const { createModelAdapter, isValidGeminiModelId } = await import('../agents/model-adapter.mjs');
  assert.equal(isValidGeminiModelId('Qwen/Qwen2.5-72B-Instruct'), false);
  assert.equal(isValidGeminiModelId('gemini-helium'), true);
  assert.equal(isValidGeminiModelId('gemini-2.5-flash'), true);
  const guardedGemini = createModelAdapter({ provider: 'gemini', model: 'Qwen/Qwen2.5-72B-Instruct' });
  assert.equal(guardedGemini.provider, 'gemini');
  assert.equal(guardedGemini.model, 'gemini-helium');
  const { readFile: rf } = await import('node:fs/promises');
  const srv = await rf(new URL('../server.mjs', import.meta.url), 'utf8');
  assert.ok(srv.includes("provider === 'gemini'\n    ? ''\n    : (role === 'fast' ? routing.hfFastModel : routing.hfChatModel)") || srv.includes("provider === 'gemini'"));
});





