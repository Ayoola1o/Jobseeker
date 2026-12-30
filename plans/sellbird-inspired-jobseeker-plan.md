# Sellbird-Inspired Jobseeker Improvement Plan

## Goal

Apply the strongest relevant patterns from Sellbird to Jobseeker while keeping Jobseeker's multi-user Supabase and queued-worker architecture. Focus on durable user intent, safe external side effects, complete workspace data, and measured launch readiness.

## Current baseline

- Jobseeker already uses Supabase tables with RLS, service-role-only server access, indexes, and durable Agent Studio task rows with leases and retries.
- Gmail is the real user-authorized outbound provider; Resend is available for broadcast mail.
- Agent tasks have persisted retries and a worker wake/continuation path.
- The main workspace now loads bounded lead pages in stable order and preserves the prior workspace data if a later page fails.
- Gmail send deduplication currently uses a request ID in the in-memory session map. Research sends have an additional database lease, but ordinary sends do not have durable idempotency state.
- UI styles already include keyboard focus, reduced-motion rules, and dynamic viewport units. Text font sizes now use rem values in `public/site.css` and `public/style.css`.
- A read-only authenticated endpoint load-test harness is available. It does not exercise send writes, worker claims, or Gmail, and no load run has been recorded.

## Execution status (2026-12-30)

- **Phase 1 — partial:** Durable send operations and service-role RPCs are installed in Supabase. Gmail calls now persist an intent first, keep ambiguous outcomes blocked, and expose unresolved sends for manual resolution in Settings. The database claim serializes pending sends by user, mailbox, and recipient. Focused automated coverage verifies claim classification, but the full concurrency/restart/provider outcome matrix and automatic Gmail Sent reconciliation are still open. This is not an exactly-once delivery guarantee.
- **Database indexes — reviewed and updated:** The live project had 1,093 lead rows, 16 Agent Studio runs, 112 tasks, 17 research jobs, and no send-operation rows at review time. Added `(user_id, updated_at DESC, id DESC)` for the paginated lead read (the prior plan required an incremental sort), and a partial pending-send recipient index for the atomic claim lookup. Removed the unused duplicate Agent Studio run index; its newer status/update index remains. Post-migration `EXPLAIN` uses an index-only scan for lead page ordering and the targeted partial index for pending sends. No latency/load improvement is claimed from these planner checks. The idempotent index migration was submitted twice, so Supabase records two migration versions with the same name; the second run made no schema change.
- **Background research — implemented, staging verification blocked:** “Run step now” now keeps the durable research row and returns 202 after scheduling a background run. Local Node mode dispatches it in the background; serverless mode publishes to QStash when configured, with the durable cron queue as fallback. The protected worker route validates the job reference, claims via the existing lease, and records completion through the existing usage path. Provider execution was not triggered. Vercel returned 403 for project and deployment reads, no Vercel CLI or local project link is available, and no staging URL is identified. Local `.env` uses `CRON_SECRECT`; the worker expects `CRON_SECRET`. Need a non-production target and correctly configured test worker secret before live validation.
- **Phase 2 — implemented:** Lead loading reads bounded pages using `updated_at DESC, id DESC`, does not replace the existing workspace on page failure, and includes focused coverage for pagination past 5,000 rows and later-page failure.
- **Phase 3 — in progress:** Text font sizes were converted to rem across the two main stylesheets. Added accessible skeleton loading states to Research Queue, recurring matches, send recovery, Agent Studio history, and Inbox conversation messages. Research Queue, recurring matches, Agent Studio history, and Inbox now show actionable retry or refresh states after load failures. Browser review covered desktop and mobile responsive layouts; no horizontal overflow was observed on the Inbox mobile view. The local server returned a generic error for authenticated research/API reads, so successful data-loaded states and live retry recovery could not be verified. The broader route-by-route loading/empty/error, keyboard, and screen-reader audit remains open.
- **Phase 4 — harness added; launch evidence open:** `node scripts/load-read-test.mjs` runs a read-only endpoint scenario. No live load test was run because it needs a suitable staging target and authenticated session. Queue/worker load, retry/restart scenarios, and launch-policy review remain unverified.
- **Checks run:** `node --check server.mjs`, `node --check public/app.js`, `node --check scripts/load-read-test.mjs`, `node --test test/pagination.test.mjs` (3 passed), and `git diff --check` passed. The full `npm test` run had two billing tests fail while trying to reach Supabase; they did not complete an assertion against the changed behavior.

## Phase 1: Durable outbound-send safety

**Priority: highest.** Gmail does not provide a general idempotency key for message sends. Prevent concurrent duplicate attempts in the database and make uncertain outcomes visible instead of retrying blindly.

### Work

1. Add a durable outbound-send operation table keyed by `(user_id, mailbox, request_id)` with a unique constraint. Store a normalized recipient, thread or lead reference, payload fingerprint, state, timestamps, provider message/thread IDs, and a concise failure/outcome classification. Do not store unnecessary message content in the operation record.
2. Add a service-role-only atomic claim RPC. It should return the existing operation for a repeated request, reject a conflicting payload reusing the same request ID, and grant only one worker the right to initiate the provider call.
3. Persist the claimed state before calling Gmail. Persist the accepted Gmail response and outreach registration afterward. Record provider rejection separately from timeout/network ambiguity.
4. On an ambiguous result, mark the operation `unknown` and block automatic resend. Provide an operator-visible recovery path that checks Gmail Sent using stored message/thread metadata where possible, then lets the operator resolve the operation. Do not claim exactly-once delivery; external acceptance and local persistence cannot be one atomic transaction.
5. Preserve the existing research-draft lease and connect it to the durable send operation so retries and UI refreshes share one authoritative state.
6. Add regression tests for concurrent identical requests, same key with different payload, restart between claim and provider response, provider rejection, ambiguous timeout, and recovery after Gmail accepted but registration failed.

### Acceptance

- Replaying a request ID cannot start a second Gmail send, including after server restart or in another serverless instance.
- Ambiguous provider outcomes remain blocked from blind retry and appear in an actionable UI state.
- Existing Gmail thread checks, suppression checks, quota handling, and research-send safeguards still apply.
- Logs and API responses never expose OAuth tokens, raw email bodies, or other secrets.

### Likely files

- `server.mjs` send flow and recovery endpoints
- `supabase/schema.sql` plus a new ordered migration
- `public/app.js` and `public/app.html` for pending/unknown/reconciled states
- `test/jobhunta.test.mjs` and/or a focused send test module

## Phase 2: Complete lead loading and list pagination

**Priority: high.** Replace the silent 5,000-row workspace ceiling with explicit pagination and preserve the current in-memory workspace behavior until all required pages have loaded.

### Work

1. Define a stable order for leads using `updated_at DESC, id DESC`; use keyset pagination if Supabase filters allow it cleanly, otherwise use bounded offset/range pages.
2. Fetch bounded pages and stop only after a short page. Set explicit request timeouts and return partial-load status instead of presenting a truncated workspace as complete.
3. Avoid replacing a complete cached workspace with partial results after a failed page. Surface load failures and offer a retry.
4. Review every route that returns an unbounded user list. Use server-side filters and pagination where lists can grow; keep small bounded dashboard summaries separate.
5. Check query plans and add only indexes justified by the resulting filter/order patterns. Existing `(user_id, updated_at DESC)` lead index may cover the principal ordering; verify before adding another index.

### Acceptance

- A workspace with more than 5,000 leads loads completely across multiple bounded requests.
- Repeated timestamps do not skip or duplicate rows between pages.
- A later-page failure is visible and does not silently mark truncated data as fully loaded.
- Page sizes and query behavior remain bounded as workspace size grows.

### Likely files

- `server.mjs` `loadFromSupabase`, API list routes, and workspace sync behavior
- `supabase/schema.sql` only if query-plan evidence warrants an index
- focused repository tests for pagination and partial failures

## Phase 3: UI consistency with Azahadinc Designer

**Priority: medium.** Preserve Jobseeker's existing reduced-motion and keyboard support while making typography and async states more consistent.

### Work

1. Introduce or extend a typography token scale using `rem` and migrate text `font-size` declarations in `public/site.css` and `public/style.css`. Keep `px` for borders and other cases the design skill explicitly allows.
2. Review workspace flows that fetch lists or perform longer actions: discovery, research queue, saved leads, Agent Studio, inbox, and send recovery. Ensure each shows a content-shaped loading state, a useful empty explanation with one next step, and a readable error with retry where safe.
3. Audit status changes and toasts for screen-reader announcement, keyboard focus return after dialogs/side panels, and non-color-only state cues.
4. Keep motion optional under `prefers-reduced-motion`. Give swipe, hover, and drag features a visible button or keyboard path before adding more showcase effects.
5. Check mobile side navigation and long-running task controls at narrow widths, including safe-area spacing and `dvh` behavior.

### Acceptance

- Text sizing uses the shared `rem` scale across public and workspace UI.
- High-value async flows expose loading, empty, error, retry, success, and disabled states as appropriate.
- Core navigation, dialogs, and task controls work by keyboard and have understandable screen-reader names and status updates.
- Reduced-motion users can complete the same work without relying on animation.

### Likely files

- `public/site.css`, `public/style.css`, `public/app.html`, `public/app.js`
- `public/index.html` for public-site motion and cookie notice behavior

## Phase 4: Evidence-based launch and scale checks

**Priority: before launch or a substantial traffic increase.** Keep the existing queue and Supabase architecture; measure it before adding more infrastructure.

### Work

1. Add a repeatable load-test scenario for authenticated read traffic, discovery/research queue submission, worker claim/lease completion, and concurrent queue polling. Use synthetic tenants and synthetic lead data.
2. Record request rates, concurrency, duration, error rate, p50/p95 latency, queue drain rate, Supabase query latency, and any serverless/cron timeout limits.
3. Test retry storms, expired leases, worker restarts, and queue continuation under the configured production limits.
4. Review all important Supabase filter/order/join columns against schema indexes and query plans. RLS is enabled and service-role-only in the current schema; `auth.uid()` policy optimization is not applicable unless authenticated-client table access is introduced.
5. Confirm whether Supabase Realtime is used in production. If not, mark its plan limits not applicable. If it is used, record expected concurrent connections and message volume against the selected plan.
6. Verify Privacy, Terms, cookie behavior, signup links, form labels/errors, image alt text, and keyboard/screen-reader behavior. Have legal policy text reviewed by qualified counsel.
7. Report checks as passed, not applicable with reason, or unverified. Never state a load test ran unless a result artifact exists.

### Acceptance

- A checked-in script/config or documented command can repeat the test without production user data.
- The report includes workload, results, limits, environment, and date.
- Every launch-gate item has evidence or a reason it is not applicable.
- Scaling changes follow measured bottlenecks; no extra server or cache is added to hide a slow query.

## Suggested execution order

1. Implement Phase 1 send-operation persistence and its regression coverage.
2. Implement Phase 2 pagination, including partial failure behavior.
3. Complete Phase 3 typography and the highest traffic async-state audit.
4. Run Phase 4 load tests and write the evidence-based launch report.

## Not in scope for this plan

- Replacing Jobseeker's Supabase worker architecture with Sellbird's local heartbeat loop or SQLite database.
- Adding Redis, extra servers, Supabase Realtime, or new paid infrastructure without measurements.
- Adding elaborate motion effects before basic states, keyboard alternatives, and responsive behavior are complete.

