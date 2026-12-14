# MASTER DEVELOPMENT PROMPT: Build an Advanced Multi-Platform Website & Email Marketing CRM Discovery Engine

## ROLE

Act as a Senior Search Infrastructure Engineer, Web Scraping Engineer, Full-Stack Developer, and Technical Architect.

You are working on my existing repository:

**GitHub Repository:** https://github.com/Ayoola1o/Jobseeker

Your task is to significantly expand and improve the existing website/business discovery and scraping engine.

Do not build a separate standalone scraper. You must study the existing codebase and integrate the new capabilities into the current discovery engine, preserving existing functionality.

The objective is to transform the existing engine into an intelligent, automated, multi-platform business discovery system capable of finding businesses based on their industry and geographical location, discovering the websites and landing pages they use, and identifying the underlying website builders, email marketing CRMs, newsletter platforms, and sales funnel platforms.

---

# 1. CORE PRODUCT REQUIREMENT

The user experience must be extremely simple.

The user should only need to enter:

- Industry or business niche.
- Country.
- State, region, or city.

For example:

Industry: Beauty and Skincare  
Country: United States  
State: California

The engine must automatically determine:

1. Which businesses belong to the selected industry.
2. Which Google search queries and advanced search operators are appropriate.
3. Which platforms are relevant to the industry.
4. Which search variations should be generated.
5. Which search providers should be used.
6. Which websites and landing pages should be discovered.
7. Which technology powers each discovered website.
8. Which businesses are using email marketing platforms, newsletter platforms, landing-page builders, and sales funnel builders.
9. Which businesses have publicly accessible contact information.
10. Which discovered results are genuine, relevant, and worth retaining.

**The user must NOT have to select platforms, Google search operators, search queries, keywords, website types, or technical detection methods.**

All of this must happen automatically in the backend.

The discovery engine should behave like an intelligent search and research agent.

---

# 2. ADVANCED GOOGLE SEARCH OPERATOR ENGINE

Build an intelligent Google Search Query Generator.

The engine must dynamically construct advanced Google queries using the supplied industry, country, state, city, business keywords, platform footprints, and other relevant search signals.

Support Google search operators including:

- `site:`
- `inurl:`
- `intitle:`
- `intext:`
- Exact phrase matching using quotation marks.
- `OR`
- Negative search operators using `-`
- Domain-specific searches.
- URL path searches.
- Platform-specific footprint searches.

Examples of queries the engine should generate internally:

`site:myshopify.com skincare California`

`"powered by Shopify" skincare California`

`"newsletter" "subscribe" beauty California`

`site:beehiiv.com beauty newsletter`

`site:substack.com skincare newsletter`

`site:kit.com beauty coach`

`site:mailchi.mp beauty skincare`

`"MailerLite" "subscribe" beauty California`

`"systeme.io" beauty landing page`

`"GetResponse" "landing page" beauty`

`"Brevo" "subscribe" beauty`

These examples are not hardcoded search limitations.

The engine must generate queries dynamically based on the user's industry and location.

## Important Google Search Requirements

- Use the existing Google/Serper integration where available.
- Inspect how the existing engine uses Tavily and other providers.
- Ensure Google-specific operators are not silently stripped or corrupted by alternative providers.
- Implement intelligent provider routing.
- Preserve negative search operators and quoted phrases wherever the provider supports them.
- Generate multiple query variations to avoid depending on one search pattern.
- Avoid generating duplicate or semantically identical queries.
- Prioritize high-quality and relevant search results.
- Implement pagination and controlled search depth.
- Respect search provider rate limits and usage quotas.
- Record which query and provider produced each result.

Do not assume Google search operators return complete indexed results. Combine multiple searches and discovery sources.

---

# 3. AUTOMATIC PLATFORM DISCOVERY

The engine must automatically discover businesses using the following technologies.

## A. Ecommerce Platforms

- Shopify
- WooCommerce
- BigCommerce
- Wix Ecommerce
- Squarespace Commerce

## B. Newsletter and Publishing Platforms

- beehiiv
- Substack
- Ghost
- Kit / ConvertKit

## C. Email Marketing and CRM Platforms

- Mailchimp
- MailerLite
- Brevo
- AWeber
- GetResponse
- ActiveCampaign
- Klaviyo
- Constant Contact
- HubSpot

## D. Landing Page and Funnel Builders

- Systeme.io
- Leadpages
- Unbounce
- Instapage
- ClickFunnels
- Webflow
- Carrd
- Framer

The architecture must support adding more platforms in the future without rewriting the core discovery engine.

Do not assume that a company uses only one platform.

A business may use:

- Shopify for ecommerce.
- Klaviyo for email marketing.
- Webflow for its corporate website.
- Unbounce for advertising landing pages.

The engine must identify these technologies independently.

---

# 4. INTELLIGENT PLATFORM QUERY GENERATION

Create a platform intelligence registry.

Each platform should have its own:

- Platform name.
- Platform category.
- Known domains and subdomains.
- URL patterns.
- Search query templates.
- HTML fingerprints.
- JavaScript fingerprints.
- CDN and asset fingerprints.
- Form submission fingerprints.
- Metadata fingerprints.
- Known tracking scripts.
- Confidence scoring rules.

The engine should automatically select relevant platform search templates according to the industry.

For example:

When searching for beauty and skincare businesses, prioritize:

- Shopify.
- WooCommerce.
- Klaviyo.
- Mailchimp.
- MailerLite.
- Leadpages.

When searching for coaches and consultants, prioritize:

- Kit.
- beehiiv.
- Systeme.io.
- ClickFunnels.
- ActiveCampaign.
- Mailchimp.
- Leadpages.

When searching for newsletters and publishing businesses, prioritize:

- beehiiv.
- Substack.
- Ghost.
- Kit.

These are relevance priorities, not exclusive platform restrictions. The engine should still be able to discover other platforms.

Create a mechanism that learns from successful and unsuccessful searches to improve future query selection without allowing unverified discoveries to become trusted fingerprints.

---

# 5. WEBSITE AND LANDING PAGE SCRAPING ENGINE

After discovering a candidate URL, the engine must inspect the website.

It should examine:

- Homepage HTML.
- Page title and meta description.
- Canonical URL.
- Open Graph metadata.
- Structured data and JSON-LD.
- JavaScript files and script sources.
- CSS and CDN references.
- Embedded forms.
- Form action URLs.
- Newsletter subscription widgets.
- Landing-page links.
- Ecommerce product pages.
- Contact pages.
- About pages.
- Social media links.
- Public business contact details.

It should intelligently identify different page types:

- Main website.
- Ecommerce store.
- Newsletter publication.
- Newsletter signup page.
- Email subscription form.
- Lead capture page.
- Sales landing page.
- Webinar registration page.
- Sales funnel.
- Product page.
- Contact page.

Do not crawl the entire internet or blindly crawl every link.

Use controlled crawling with:

- Configurable crawl depth internally.
- Domain restrictions.
- Request timeouts.
- Retry handling.
- Page limits.
- Duplicate detection.
- Robots.txt and applicable website restrictions.
- Rate limiting.
- Safe URL validation.
- Redirect validation.
- SSRF protection.
- Content-type validation.

Only collect publicly accessible business information. Do not bypass logins, CAPTCHAs, paywalls, access controls, or website security mechanisms.

---

# 6. PLATFORM VERIFICATION AND CONFIDENCE SCORING

A Google search result mentioning Shopify, Mailchimp, or another platform must never automatically count as verified platform usage.

The engine must inspect the actual website and determine whether the platform is genuinely present.

Use multiple evidence sources:

1. Domain and subdomain evidence.
2. HTML fingerprints.
3. JavaScript assets.
4. CDN references.
5. Form action endpoints.
6. Tracking scripts.
7. Metadata.
8. Platform-specific page structures.
9. Publicly accessible platform endpoints, where appropriate.

Implement confidence scoring from 0 to 100.

Suggested classification:

- 90–100: Strongly verified.
- 75–89: High confidence.
- 50–74: Possible platform usage.
- Below 50: Insufficient evidence.

These are initial thresholds. Validate and tune them against real test websites.

Store the actual evidence behind every classification.

The engine must distinguish between:

- Website hosted by the platform.
- Landing page hosted by the platform.
- Email form integrated from the platform.
- Tracking script from the platform.
- Platform merely mentioned in website content.

Do not confuse an embedded Mailchimp form with a Mailchimp-hosted website.

A single business can have multiple platform classifications.

---

# 7. CUSTOM DOMAIN DETECTION

This is a critical requirement.

Many businesses use custom domains instead of platform subdomains.

For example:

- A beehiiv publication can use its own domain.
- A Kit landing page can use a custom domain.
- MailerLite pages can use a custom domain.
- Shopify stores commonly use their own branded domains.

Therefore, the engine must not rely exclusively on searches such as `site:platform.com`.

Implement technology fingerprinting that can identify platforms even when the business uses a completely independent domain.

Combine:

- Google discovery.
- Platform-specific hosted-domain searches.
- HTML inspection.
- JavaScript inspection.
- Form inspection.
- DNS and redirect evidence where useful.

---

# 8. BUSINESS INFORMATION EXTRACTION

For every discovered business, extract the following where publicly available:

- Business name.
- Website URL.
- Industry.
- Country.
- State.
- City.
- Public business email.
- Public business phone number.
- Contact page.
- About page.
- Facebook URL.
- Instagram URL.
- LinkedIn URL.
- X/Twitter URL.
- Ecommerce platform.
- Email marketing CRM.
- Newsletter platform.
- Website builder.
- Landing-page platform.
- Detected landing pages.
- Detected newsletter pages.
- Detected signup forms.
- Platform confidence scores.
- Discovery source.
- Search query.
- Discovery timestamp.

Do not invent missing information.

Use null or an appropriate empty value when information is unavailable.

Do not treat guessed email addresses as verified contacts.

---

# 9. INTELLIGENT INDUSTRY AND LOCATION INTERPRETATION

The engine should understand the user's industry input.

For example:

Input: Beauty

It should automatically expand this into relevant search concepts:

- Skincare brands.
- Cosmetics companies.
- Beauty product stores.
- Makeup businesses.
- Beauty salons.
- Beauty professionals.
- Beauty ecommerce brands.

Input: Real Estate

It should automatically consider:

- Real estate agencies.
- Property management companies.
- Real estate agents.
- Property investment businesses.
- Real estate consultants.

Input: Fitness

It should consider:

- Gyms.
- Personal trainers.
- Fitness coaches.
- Fitness studios.
- Online fitness programs.
- Fitness equipment stores.

The engine should also understand geographical variations.

For example:

Country: United States  
State: California

It should discover relevant cities, metropolitan areas, and location-specific search terms where useful.

However:

- Do not assume every business discovered in a state is physically located there.
- Verify location using website information, business directories, structured data, and other evidence.
- Separate registered/business location from service coverage.
- Record location confidence.

The user should not have to manually provide city names or keyword variations.

---

# 10. MULTI-SOURCE DISCOVERY

Inspect the existing search infrastructure and expand it intelligently.

Use the available sources where appropriate:

- Google Search through the existing Serper integration.
- Tavily.
- Bing.
- DuckDuckGo.
- Business directories.
- Public search indexes.
- Other existing sources already integrated into the repository.

Each source should be independently managed.

Implement:

- Provider fallback.
- Provider-specific query translation.
- Deduplication across providers.
- Source attribution.
- Retry handling.
- Rate limiting.
- Search result quality scoring.
- Error reporting.

Do not let failure from one provider terminate the entire discovery operation.

Do not claim that a result was found through Google if it came from another provider.

---

# 11. DUPLICATE DETECTION AND LEAD QUALITY

Implement intelligent deduplication.

Use:

- Normalized root domains.
- Canonical URLs.
- Business names.
- Phone numbers where available.
- Public email addresses where appropriate.
- Existing database records.

Different landing pages belonging to the same company should not automatically become separate businesses.

Store multiple discovered pages under one business record.

Do not merge unrelated businesses simply because they use the same marketing platform or share a hosting domain.

Implement a lead relevance score using:

- Industry match.
- Location match.
- Website validity.
- Platform verification.
- Contact availability.
- Business activity signals.
- Search result quality.

Keep the score explainable.

---

# 12. DATABASE AND API INTEGRATION

Inspect the existing database schema and current discovery API before making changes.

Extend existing structures where practical.

Avoid destructive migrations.

The data model must support:

- One business having multiple technologies.
- One business having multiple websites or pages.
- One website having multiple page types.
- Multiple platform detection records.
- Multiple evidence records.
- Multiple discovery sources.
- Search history.
- Search query history.
- Verification status.
- Confidence scores.

Build appropriate database migrations and indexes.

Preserve existing API contracts wherever possible.

If existing frontend pages consume the discovery API, ensure backward compatibility.

---

# 13. FRONTEND USER EXPERIENCE

The frontend should remain simple.

The user should only enter:

1. Industry.
2. Country.
3. State or region.

Optional advanced settings may be available in a collapsed section, but they must never be required.

The system should automatically handle:

- Platform selection.
- Search operators.
- Search keywords.
- Search depth.
- Search provider selection.
- Platform verification.
- Page classification.
- Business enrichment.

The results interface should show:

- Business name.
- Website.
- Industry.
- Location.
- Email.
- Phone.
- Detected platforms.
- Platform confidence.
- Website type.
- Landing page URLs.
- Discovery source.
- Verification status.

Provide filters for platform, industry, location, confidence, and contact availability after discovery.

Show live progress indicating:

- Queries generated.
- Search providers used.
- Websites discovered.
- Websites being inspected.
- Platforms detected.
- Businesses verified.
- Duplicates removed.
- Errors and skipped pages.

Preserve the existing design system and UI conventions.

---

# 14. PERFORMANCE AND RELIABILITY

The expanded engine must be suitable for real-world production use.

Implement:

- Concurrent search operations with controlled limits.
- Concurrent website inspections with controlled limits.
- Request timeouts.
- Retry policies with exponential backoff.
- Queue-based processing if the current architecture supports it.
- Streaming progress updates.
- Persistent continuation or resume support.
- Search result caching.
- Website inspection caching.
- Domain-level deduplication.
- Provider usage tracking.
- Detailed structured logs.

Do not overload websites or search providers.

Avoid repeatedly scraping the same website when a recent valid inspection already exists.

Ensure long-running discovery jobs can resume without repeating completed work.

---

# 15. SECURITY REQUIREMENTS

Security is mandatory.

Review the existing URL validation and scraping code.

Protect against:

- SSRF.
- Private and reserved IP ranges.
- IPv4-mapped IPv6 addresses.
- DNS rebinding.
- Redirect-based SSRF.
- Malformed URLs.
- Unsupported protocols.
- Oversized responses.
- Malicious HTML and scripts.
- Excessive crawling.
- Resource exhaustion.

Revalidate every redirect destination.

Do not execute arbitrary JavaScript from discovered websites.

Do not expose search provider API keys or internal credentials to the frontend.

---

# 16. TESTING REQUIREMENTS

Write and execute automated tests.

Test at least:

### Google Query Generation
- Industry-specific query generation.
- State and city variations.
- Exact phrase searches.
- `site:` operators.
- `inurl:` operators.
- Negative search operators.
- Duplicate query elimination.
- Provider-specific query handling.

### Platform Detection
- Shopify.
- WooCommerce.
- beehiiv.
- Substack.
- Kit.
- Mailchimp.
- MailerLite.
- Ghost.
- Systeme.io.
- GetResponse.
- Brevo.
- ActiveCampaign.
- Klaviyo.

### Website Inspection
- Custom-domain detection.
- Embedded email forms.
- Hosted landing pages.
- Multiple platforms on one website.
- Invalid websites.
- Redirects.
- Missing metadata.
- Blocked websites.

### Business Extraction
- Business name.
- Email extraction.
- Phone extraction.
- Location extraction.
- Social profile extraction.
- Duplicate detection.

### Security
- Private IP rejection.
- IPv6 handling.
- DNS rebinding protection.
- Redirect validation.
- Unsupported protocols.
- Oversized response rejection.

### Regression Testing
Run all existing tests and ensure the current scraping and discovery engine still works.

Do not remove or weaken existing tests to make the new implementation pass.

---

# 17. IMPLEMENTATION WORKFLOW

Follow this workflow strictly.

## Stage 1: Repository Audit

Before writing code:

- Inspect the repository structure.
- Read the existing discovery modules.
- Inspect `public/discovery.mjs`.
- Inspect `server.mjs`.
- Inspect existing scraping functions.
- Inspect platform detection.
- Inspect database schemas and migrations.
- Inspect API routes.
- Inspect frontend discovery pages.
- Inspect all relevant tests.

Identify reusable functionality and existing defects.

Produce a concise technical assessment.

## Stage 2: Architecture and Implementation Plan

Design the integration architecture.

Identify:

- Files to modify.
- New modules to create.
- Functions to extend.
- Database changes.
- API changes.
- Frontend changes.
- Security improvements.
- Test coverage.

Avoid unnecessary architectural rewrites.

## Stage 3: Implementation

Implement the complete feature inside the existing engine.

Do not stop after creating query templates.

The complete pipeline must work:

Industry and location input → automatic query generation → multi-source discovery → website scraping → platform detection → page classification → business extraction → deduplication → verification → database storage → frontend results.

## Stage 4: Testing

Run the full existing test suite and all newly created tests.

Fix failures introduced by your implementation.

Do not report tests as passing unless they were actually executed.

## Stage 5: Final Report

Provide:

- Summary of implemented functionality.
- Files created.
- Files modified.
- Database changes.
- New API endpoints or changes.
- Platforms supported.
- Search operators supported.
- Security improvements.
- Tests executed and results.
- Known limitations.
- Remaining tasks.

---

# 18. STRICT DEVELOPMENT RULES

1. Work directly in the existing Jobseeker repository.
2. Do not create a separate standalone scraper.
3. Do not remove existing discovery capabilities.
4. Do not hardcode only the example industries or queries.
5. Do not require the user to select platforms manually.
6. Do not require the user to write Google search operators.
7. Do not classify a platform as verified based solely on Google search snippets.
8. Do not assume one business uses only one technology.
9. Do not depend exclusively on platform subdomains.
10. Do not invent business information or contact details.
11. Do not expose API keys.
12. Do not weaken security protections.
13. Do not break existing API contracts without a migration strategy.
14. Do not silently swallow important discovery errors.
15. Do not claim functionality has been implemented or tested when it has not.
16. Maintain clean, modular, documented and maintainable code.
17. Use the existing repository's conventions and technology stack.
18. Commit changes in logical units and provide a clear implementation report.

**FINAL ACCEPTANCE CRITERION**

I should be able to open the existing application, enter:

Industry: Beauty and Skincare  
Country: United States  
State: California

And start a discovery operation.

Without selecting any platform or entering any search operators, the engine should automatically search for relevant businesses, discover their websites and landing pages, identify Shopify, beehiiv, Substack, Kit, Mailchimp, MailerLite, Ghost, Systeme.io, GetResponse, Brevo and other supported platforms, verify the detected technologies, extract publicly available business information, eliminate duplicates, and return organized, explainable, high-quality business leads.

The new functionality must be integrated into the existing scraping engine and existing application, not delivered as a separate demonstration or disconnected prototype.

**Begin with Stage 1: inspect the actual repository and produce the technical assessment before implementing anything.**