# Job Hunta discovery readiness

This assessment uses product sections 1–16 of [Jobseeker engine parameter.md](../Jobseeker%20engine%20parameter.md). Sections 17–18 describe implementation and reporting rules. Each product section earns one point for local evidence of the core behavior, half a point for partial evidence or a known requirement gap, or zero without evidence. This is a local engineering assessment. Production release checks are tracked separately.

| PRD section | Points | Evidence or gap |
| --- | ---: | --- |
| 1. Simple discovery | 0.5 | The existing discovery form starts the engine from industry and location. The California skincare acceptance scenario still needs a live run with search-provider credentials. |
| 2. Search operators | 1 | Query generation tests exercise industry and geographic variants, operators, and query deduplication. |
| 3. Automatic platform discovery | 0.5 | The detection suite covers the core platform families. The full PRD provider and platform matrix has yet to be exercised against live websites. |
| 4. Platform query generation | 1 | Provider routing, footprint variations and query yield logic have automated coverage. |
| 5. Site scraping | 0.5 | Deep crawl, sitemap, redirect and contact extraction tests pass. Earlier real scans saved source URLs. Coverage still needs a larger live website sample and an audit of network limits across all entry points. |
| 6. Platform verification | 1 | Fixtures exercise multiple platforms on one site, confidence evidence, and rejection of text-only mentions. |
| 7. Custom domains | 1 | Tests exercise promoting hosted landing pages to their standalone business sites. |
| 8. Business extraction | 1 | Fixtures cover contacts, metadata and social signals. The enrichment route test passes an email and its source through the business save endpoint. |
| 9. Industry and location | 1 | Tests exercise state expansion, niche fit and location-aware discovery queries. |
| 10. Multiple discovery sources | 0.5 | Provider parsers and relay handling have test coverage. Live routing, rate limits and fallback across providers remain unverified. |
| 11. Duplicate detection and quality | 1 | Tests exercise relay deduplication, canonical domains, shared platform tenants and relevance scoring. |
| 12. Database and API | 0.5 | Local HTTP checks verified lead isolation across two accounts, including identical lead IDs. Durable search-run and query history remain incomplete. |
| 13. Discovery UI | 0.5 | The results toolbar includes platform, industry, location, confidence and contact filters. Full mobile and assistive technology checks remain open. |
| 14. Performance and reliability | 0.5 | The local read load check passed. Provider throughput, queue drain rate and restart recovery still need a staging exercise. |
| 15. Security | 0.5 | Existing safe URL tests cover private addresses, DNS and redirect validation. Evidence image downloads now validate every hop and cap bytes during streaming. Other outbound fetch paths still need a systematic audit. |
| 16. Automated testing | 1 | The repository JavaScript suite and Python worker fixtures passed locally. |

**Local score: 12 of 16 (75%).** This measures coverage of the documented discovery features. It does not certify the production release or represent a count of all bugs.

## Checks run

- JavaScript suite: 130 passed in an isolated local environment. Python worker suite: 7 passed.
- Local HTTP smoke: two synthetic accounts signed up and saved leads with identical IDs without crossing workspace boundaries. A stale account write returned HTTP 409 and an anonymous write returned HTTP 401.
- Read load check: 200 authenticated `GET /api/status` requests against an isolated local server with synthetic data, concurrency 10, 200 successful, 0 failed, p50 33.6 ms, p95 64.7 ms, 215.49 requests per second. Supabase and other upstream services were excluded from this measurement.
- The Supabase account-lookup failure now returns an actionable HTTP 503 and avoids creating a second database write through the internal error logger. Background admin saves serialize and back off after a failed write. Admin write recovery under a real outage has not been exercised.

## Release checks still open

- The local California skincare run with live providers hit the Basic limit of 50 results. Discovery reported 24 website inspections, 11 platform detections, seven verified businesses and eight skipped errors. Repeat on staging and review result quality beyond the first page and tier limit.
- Search runs are now saved to the owner and accessible from Search history. A live-provider run in isolated local storage verified the recorded owner and zero visible entries for a second account. Supabase has the runs table with RLS and service-role-only access. Individual provider query history remains open.
- Exercise staging Supabase and the scheduled worker under realistic load, including lease recovery, provider failures and deployment settings. Verify Gmail and other production integrations with designated accounts before launch.
- Complete keyboard, screen reader, mobile, consent and policy review. See the [Agent Studio release checklist](agent-studio-release-checklist.md).
