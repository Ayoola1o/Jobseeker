# Jobhunta Agent Studio release checklist — 2026-12-31

## Release status: prepared locally, not deployed

- 116 JavaScript tests passed in an isolated source copy without runtime credentials or workspace data, with outbound fetches blocked; 7 Python worker fixture tests passed. Syntax and diff whitespace checks passed.
- Queue failure propagation now skips only tasks dependent on a terminally failed chain, preserves independent work and protects expired leases against stale writes.
- Serverless continuation now forwards the deferred wake time, respects the configured regional QStash API origin, and never derives a credential-bearing destination from an incoming request's headers.
- The local `.env` cron key name is corrected; its value remains unchanged and ignored by Git.
- The Vercel project is on Hobby. Keep the daily legacy cron as a recovery backstop; five-minute legacy cron deployment is not supported on Hobby. Required environment variable names were visible in the Vercel dashboard; their production scope and values were not verified.
- QStash EU list check succeeded and no matching recurring Agent Studio schedule exists. The scheduler dry run succeeded without activating any job.

## Before publishing

1. Review the complete working tree against the current remote master. The release includes pre-existing uncommitted changes to the crawler, AI adapters, Agent Studio, web UI, Python worker and backend, not just the queue patch. Confirm scope before staging or pushing.
2. Include the otherwise-untracked `agents/agent-recipient.mjs` module, `scripts/agent-scheduler.mjs`, `test/agent-scheduler.test.mjs`, `test/enrich.test.mjs` and `python-worker/test_research.py`, as well as `agents/dossier-analysis.mjs`, `test/dossier-analysis.test.mjs`, `slack-alerts.mjs` and `test/slack-alerts.test.mjs` with the intended release. Exclude runtime credential files, local workspace data, and unrelated local skills unless explicitly intended. Check `git diff --check`, `git diff --cached --stat` and the staged filenames before publishing.
3. Confirm the preview environment has its own test data/credentials, apply any required migrations only after verifying their status, and verify authenticated discovery/Agent Studio flows with synthetic data. No live Gmail sends or live load tests were part of this review.
4. Publish the reviewed release to the connected Vercel project and, if the Python worker is deployed separately on Render, confirm its deployment from the same reviewed source. Verify the production deployment is Ready and that the intended commit is serving. Record the previous production deployment for rollback.
5. Verify production settings: `CRON_SECRET`, `QSTASH_TOKEN`, `QSTASH_URL` (EU region), `AGENT_WORKER_URL` (public HTTPS origin), Gemini and Supabase service-role credentials. The scheduler's cron credential must match production; do not copy or log values in this document.

## QStash activation after the corrected deployment is live

The schedule is a GET to `https://jobseeker-kohl-kappa.vercel.app/api/cron/agents` every five minutes, using the existing cron credential via the Authorization header. The schedule has a 30-second delivery timeout, no immediate retry storm (the following five-minute tick is the fallback), and redacts the authorization header from QStash display/log responses. It adds 288 scheduled messages per day before continuations or other usage; the current QStash free allowance is 1,000 messages/day. Monitor quota; do not start a paid upgrade automatically.

Commands from the Jobseeker directory:

```powershell
# Dry run: no network change, no credentials printed
node --env-file=.env scripts/agent-scheduler.mjs
# Read-only status: check for an existing or conflicting schedule
node --env-file=.env scripts/agent-scheduler.mjs --status
# ONLY after release approval and production deployment is verified:
node --env-file=.env scripts/agent-scheduler.mjs --activate-after-deploy
```

The activation command refuses to overwrite a conflicting or paused schedule, avoids duplicate equivalent active schedules and reads back the newly created schedule. It uses a stable schedule ID and never prints the token or cron secret. Before activation confirm no other external scheduler already invokes Agent Studio every five minutes. If schedule creation or verification is uncertain, inspect the QStash dashboard before retrying.

After activation, verify that delivery reports HTTP 200 and Agent Studio Metrics shows a fresh worker tick; exercise an isolated permitted synthetic investigation and check that deferred tasks receive their later wake. If worker requests begin failing, pause only the new schedule in QStash and roll back the deployment if needed. Do not blindly retry outreach sends. Production activation, authenticated worker behavior, and load/scale tests are still outstanding.

References: [Vercel cron restrictions](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs), [QStash schedule API](https://upstash.com/docs/qstash/api-reference/schedules/create-a-schedule), [QStash pricing](https://upstash.com/pricing/qstash).

## Slack error notifications

The independent Slack relay is implemented and the isolated regression suite passed 126/126 tests. The Jobhunta Alerts app has been authorized for #user-errors. A simulated notification was delivered and independently confirmed in Slack. The channel webhook is stored in the ignored local .env and as the Production-only Secret SLACK_WEBHOOK_URL in Vercel; no value is committed or recorded here. Production has not been redeployed. After deploying, use Admin > System Status & Ops Guardrails > Slack error notifications to send a simulated test, enable automatic alerts, and save. Slack messages contain safe technical categories and an internal error reference; raw error text, credentials and user data stay inside Admin. Repeat alerts and bursts are rate-limited. Telegram is unchanged.

### Slack two-channel follow-up

Set #user-errors minimum severity to Warnings and above after deployment. Configure the second, private #jobhunta-activity webhook as SLACK_ACTIVITY_WEBHOOK_URL (same app, different channel), then use the separate test and enable switches in Admin. Aggregate activity counts only; no names, emails, location, lead content, search terms or credentials. Pending activity is batched and retried on subsequent requests/cron ticks. The internal admin logs remain the authoritative source.
