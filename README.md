# Jobhunta

Find local businesses, enrich contact emails, save leads, and manage one-to-one Gmail outreach from a personal workspace.

## Run on Windows

Open PowerShell in the Jobhunta folder. With Node.js 24 or newer installed, run:

```powershell
npm start
```

Open [http://localhost:4173](http://localhost:4173). Search, website email scanning, and manual/CSV lead management are available before connecting Gmail.

To run the automated test suite:

```powershell
npm test
```

## Connect Gmail

1. In your Google Cloud project, enable the Gmail API. Configure the OAuth consent screen and add your Gmail address as a test user if the app is in testing.
2. Create an OAuth client of type **Web application**. Add `http://localhost:4173/oauth/callback` as an authorized redirect URI.
3. Download the Web application client JSON and save it beside `server.mjs` as `.google-oauth.json`, or copy `.env.example` to `.env` and enter `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Keep credential files private.
4. Restart the server, choose **Connect Gmail**, and grant both Gmail permissions. Your session tokens, leads, and outreach templates are persisted locally in `.jobhunta-data.json` across server restarts.

[Google OAuth setup](https://developers.google.com/identity/protocols/oauth2/web-server) · [Gmail API setup](https://developers.google.com/workspace/gmail/api/quickstart/js)

## Outreach Templates & Same-Thread Follow-ups

1. Click **Templates & profile** in the top bar to save your name, service description, default follow-up reminder interval, and reusable pitch templates (`{{business_name}}`, `{{city}}`, `{{industry}}`, `{{your_name}}`, `{{your_service}}`).
2. Open **Draft email** on any lead, pick a template, complete any remaining placeholders, and send via Gmail.
3. Open **Inbox** to read replies (including HTML-formatted replies) and send either a **Reply in thread** or a **Send follow-up in thread** directly in the same Gmail conversation.

## Import, Export & Enrich Businesses

* **Import & Export CSV:** Open **Saved leads → Import CSV** to import either the standard Jobhunta CSV template or CSV exports from the Bing Maps Scraper extension (`mapleedsscapper`). Use **Export CSV** to back up all saved leads, notes, statuses, and follow-up dates.
* **Website Email Discovery:** Click **Find email** on an individual lead or **Find missing emails** in **Saved leads** to scan business websites and contact pages for public email addresses.
* **Custom Industry Search:** Choose from 22 built-in industry categories or type any custom business keyword in **Find businesses**.

## Production upgrade

Before deploying, run the updated SQL in supabase/schema.sql and set an independent
SESSION_SECRET of at least 32 characters in the deployment environment. Use the same
secret across instances. Changing it invalidates old sessions and encrypted Gmail
connections. Users may need to sign in and reconnect Gmail. Legacy single-user
records retain the private default workspace owner until explicitly assigned.

## Business discovery

Choose Local businesses or Online websites and enter comma-separated related terms
and locations. Use Generate queries to preview editable Google operators or open
the searches in Google. Paste business URLs or import directory CSV files from
Saved leads. Include the listing URL in the CSV source column to retain provenance.

Set TAVILY_API_KEY server-side to enable Tavily web search. Combined sources
prefers Tavily when configured. Set SERPER_API_KEY to enable the separate
Google web source or use Google web in combined mode when Tavily is unconfigured. Set
GOOGLE_PLACES_API_KEY with Places API (New) enabled to include Google Maps
references. Google Places lookups request place IDs only. The app opens those
references in Google Maps and saves lead details from other sources.

A submitted batch uses one search. Up to 12 term/location combinations and 12 web
queries run per batch. Repeated businesses within the batch count once toward
the daily business-result quota. Google Maps references do not consume that quota.

## Outreach inbox upgrade

Apply the updated supabase/schema.sql before deploying. It adds the
service-role-only outreach registration function and preserves existing thread
records when the workspace is saved. Existing outreach records are checked
against Gmail before they are upgraded.

## Outreach Action Queue and New Matches

Open the dashboard for replies awaiting a response, due reminders and sequence
steps, and leads that need a first touch or contact research. Inbox Copilot uses
`GEMINI_API_KEY` to analyze the latest prospect reply and prepare an editable draft.

For recurring discovery, apply the discovery tables in `supabase/schema.sql`
and configure the Supabase service-role credentials and `CRON_SECRET` in Vercel.
The production schedule checks for due searches daily at 07:00 UTC. Each tick
processes up to 20 due jobs with at most one search per workspace. Searches use
the workspace's discovery quota, and users review matches in the dashboard.

## Background research and outreach drafts

Open **Research Queue** from the sidebar to queue a saved business, or turn
on **Research new matches** for a recurring search. The worker collects public
website pages and, with `TAVILY_API_KEY`, external sources. It saves its evidence
before asking Gemini to prepare a dossier and an editable first-touch draft.
Drafts appear for review when supported by a source excerpt and a public
business email. Sending uses the existing Gmail composer.

Apply `supabase/schema.sql` and configure `GEMINI_API_KEY`, `CRON_SECRET` and
the Supabase service-role credentials. Set the daily time, time zone, limits,
research quality controls, and Agent Studio defaults in **Settings → Research & Queue**.
The initial scheduled research time is 11:00 in Africa/Lagos.

Configure a recurring scheduler with a five-minute interval (`*/5 * * * *`),
an HTTP GET to `https://<your-production-host>/api/cron/research`, and the
request header `Authorization: Bearer <CRON_SECRET>`. Both `/api/cron/research`
and `/api/cron/discovery` enforce a `22s` wall-clock budget (`<24s` total
response time), so schedulers with a standard **30-second timeout** (such as
free **cron-job.org** accounts or Supabase Cron with `pg_net`) work reliably
without timing out. If a research item finishes collecting website evidence near
the `22s` mark, it checkpoints `stage = 'evidence'`, returns `200 OK`, and
completes the Gemini outreach draft on the next five-minute tick. Each check
processes one due workspace's batch of up to four queued businesses per local
calendar day at or after the time set in Job Hunta.

## Agent Studio

Agent Studio runs a persistent investigation pipeline for a saved lead or a public business website.
It combines the existing business research worker, website audit, marketing signals, competitor search,
commercial strategy, evidence-linked outreach drafting, and a quality check. Agent tasks checkpoint in
Supabase so a later worker invocation can resume the run. Gmail sending stays behind the user's explicit
**Send via Gmail** action.

Website audits use Crawlee to follow same-site links and sitemap entries, record page-level evidence, and
report progress in the agent activity feed. The crawl respects `robots.txt`, rechecks public URLs and
redirects, and uses a configurable page cap under **Settings → Research & Queue**.
Deep Research for saved-lead folders also saves its page queue in Supabase and resumes it on later
`/api/cron/research` worker ticks; the Research Queue shows pages visited and pages still queued.

Apply `supabase/migrations/20261214163742_agentic_business_intelligence.sql` to an existing database, or
apply the full `supabase/schema.sql` to a new database. Keep the Supabase service-role key and
`GEMINI_API_KEY` on the server only. Agent settings are in **Settings → Research & Queue**.

Configure a second recurring HTTP GET job for
`https://<your-production-host>/api/cron/agents` every five minutes with the header
`Authorization: Bearer <CRON_SECRET>`. This worker advances up to three investigations per invocation,
resumes saved checkpoints, and can keep working while the user is offline. Keep the existing
`/api/cron/research` job for folder research.

Apply `supabase/migrations/20261224091203_agent_studio_worker_scale.sql` after the Agent Studio
migration to add queue indexes and the service-role-only worker health/circuit-breaker row. The
Admin overview shows the last worker tick and queue depth after this migration is applied. The
worker drains multiple independent tasks within each invocation, uses shorter renewable task leases,
and limits per-invocation work to the available serverless time budget. A provider circuit breaker
pauses further cron work for three minutes after repeated Gemini quota or overload errors.

### Admin notifications

Open **Admin → Notifications** to configure destinations, send labeled provider tests, or review recent deliveries. On Vercel, `/api/cron/notifications` checks Telegram digests and Slack activity every minute and sends only batches due under the channel settings. Set `CRON_SECRET` and the provider credentials on the deployment, and apply `20261231140000_notification_scheduler.sql` to enable the shared scheduler lease. The bundled one-minute schedule requires Vercel Pro or Enterprise. On Hobby, remove that cron entry and use the external scheduler described above to call the same protected route once per minute.

The recurring scheduler remains required. For automatic continuation between scheduler ticks, set
`QSTASH_TOKEN`, `AGENT_WORKER_URL` (the public app origin), and `CRON_SECRET`; the worker will enqueue
a follow-up tick when its time budget is nearly exhausted. Without QStash, the next configured
five-minute scheduler tick resumes queued work. The Agent Studio Metrics tab reports queue depth,
running tasks, expired leases, task latency, and recent provider errors.

#### Optional Python research service

The Agent Studio queue remains owned by the Node app. To run business research with the Python
research and crawling service, deploy the `python-worker` folder as a Render web service using the
repository's `render.yaml` Blueprint. Create a long random `WORKER_TOKEN` in Render, then configure
the same value as `PYTHON_WORKER_TOKEN` in Vercel and set `PYTHON_WORKER_URL` to the Render service
origin. The Node worker sends business details and the configured Gemini/Tavily keys over HTTPS; the
Python service does not store those provider keys or connect to Supabase. It returns structured
evidence, findings, and public email candidates, and Node records them through the existing queue.
Deep Research continues to use Node's existing multi-pass checkpoint path.

Without `PYTHON_WORKER_URL`, business research continues through the existing Node implementation.
Website Audit and its progress/checkpoint flow also remain on Node/Crawlee for now. Render's free web
service sleeps when idle; reliable low-latency worker calls need a paid, always-on instance. Keep
`WORKER_TOKEN`, `PYTHON_WORKER_TOKEN`, and provider keys server-side only.

#### Optional Hugging Face Smart Match embeddings

Smart Match uses Gemini embeddings by default, including for image and audio queries. To try a
Hugging Face text embedding model, set `HF_TOKEN` to a Hugging Face token with Inference Providers
permission and `HF_EMBEDDING_MODEL` to a model supported by the Hugging Face embeddings endpoint.
Text-only Smart Match queries then use Hugging Face; image and audio queries continue to use Gemini.
Leave either setting empty to keep the current Gemini behavior. Compare relevance, response time,
and provider usage against a fixed set of saved-lead searches before enabling this in production.
Hugging Face uses the OpenAI-compatible `https://router.huggingface.co/v1/embeddings` endpoint;
available models and provider support can change, so verify the selected model in its model card.

Agent Studio endpoints:

* `POST /api/agents/runs` with `{ "action": "start", "leadId": "..." }` or a business object starts a run.
* `GET /api/agents/runs` lists the signed-in user's runs.
* `GET /api/agents/runs/<run-id>` returns tasks, messages, activity, evidence, audit, opportunities, dossier, and draft.
* `POST /api/agents/runs/<run-id>` with `advance`, `cancel`, `retry_failed`, or `save_draft` performs the corresponding user action.
* `GET /api/cron/agents` advances background tasks and requires the existing cron authorization header.
