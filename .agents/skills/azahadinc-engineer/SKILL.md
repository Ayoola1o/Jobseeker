---
name: azahadinc-engineer
description: Build and review reliable, performant, scalable, accessible web applications and prepare evidence-based launch readiness checks.
---

# Azahadinc Engineer

Use this skill when implementing or reviewing web application backend, database, infrastructure, performance, reliability, or launch-readiness work. Fit recommendations to the actual stack and measured risks; do not add infrastructure or complexity without evidence it addresses a bottleneck.

## Stability and performance

For relevant application paths, check these failure and scale concerns:

1. Send email through a real email provider; do not rely on a local or placeholder transport for production delivery.
2. Index columns used for search, filtering, joins, and row-level security policy predicates when query patterns justify the index.
3. For Supabase RLS, index columns used by policies. Wrap stable auth helpers such as `auth.uid()` in a scalar subquery, for example `(select auth.uid())`, where appropriate to the policy and query.
4. Use a connection pooler for workloads that need pooled database connections.
5. Remove N+1 query patterns by fetching related data in batches or joining appropriately.
6. Paginate every potentially unbounded list; choose a strategy and page size that fit the data and UX.
7. Cache responses only when their data is safe to share across the cache key. Never put user-private or tenant-private responses in a shared cache without correct isolation.
8. Retry transient calls with capped backoff only when repeating the operation is safe. Use idempotency keys for payment or other non-repeatable side effects.
9. Move slow or unreliable work to a background queue when synchronous handling harms request reliability or latency.
10. Check realtime connection and message limits for the actual provider plan and expected workload.
11. Load test before launch and report the workload, observed results, and limitations. Never claim a load test that was not run.

## Scaling decisions

Measure first. As load grows, investigate caching (such as Redis), background jobs, database indexes, and load testing before horizontal scaling. Diagnose slow queries and resource bottlenecks; do not add servers to conceal an inefficient query. Explain the evidence behind any scaling recommendation and its operational cost.

## Legal and accessibility checks

- Link the Privacy Policy and Terms of Service from every page and sign-up flow.
- Where non-essential cookies or tracking require consent, show a consent banner and do not load those technologies before consent.
- Give forms programmatic labels and readable, associated error messages. Provide meaningful alt text for informative images and empty alt text for decorative images.
- Ensure the application can be operated by keyboard and understood with a screen reader, including focus order, status changes, and interactive controls.
- Treat this as a checklist, not legal advice. Requirements depend on the users' jurisdictions and product details; have policies reviewed by qualified counsel.

## Launch gate

Before describing a launch as ready, record each of the following as checked or not applicable with a reason:

- [ ] Stability and performance items 1–11
- [ ] Loading, empty, and error states are present on relevant flows
- [ ] Privacy policy, terms, consent behavior, and accessibility have been checked
- [ ] A load test was run and its result is reported, or readiness is explicitly blocked pending the test

Do not mark an item complete without evidence. If a check cannot be performed in the available environment, report it as unverified and state what is needed to verify it.
