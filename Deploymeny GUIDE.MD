# Jobhunta Deployment Guide

Jobhunta deploys in **two main services** plus **one optional worker**:
- **Main app + API + UI:** **Vercel** (configured via [vercel.json](vercel.json) and [api/index.mjs](api/index.mjs))
- **Database:** **Supabase** (schema + migrations in `supabase/`)
- **Optional Python research worker:** **Render** (configured via [render.yaml](render.yaml) and `python-worker/`)

Your live Vercel origin appears to be `https://jobseeker-kohl-kappa.vercel.app`. Replace it below if you attach a custom domain.

---

## 1. Set Up Supabase Database

1. Open your Supabase project (`https://wqguvrtioypmfwvhgngn.supabase.co`) → **SQL Editor**.
2. **New database:** run the full [supabase/schema.sql](supabase/schema.sql).
3. **Existing database:** run any migrations you haven't applied yet, in order:
   - `supabase/migrations/20261214163742_agentic_business_intelligence.sql`
   - `supabase/migrations/20261224091203_agent_studio_worker_scale.sql`
   - `supabase/migrations/20261225224656_allow_paused_agent_run_status.sql`
4. Copy your **Project URL**, **Anon Key**, and **Service Role Key** from **Project Settings → API**.

---

## 2. Generate a Separate `CRON_SECRET`

**Do NOT reuse `SESSION_SECRET` as `CRON_SECRET`.**
- `SESSION_SECRET` encrypts login sessions and Gmail OAuth tokens.
- `CRON_SECRET` only authenticates `GET /api/cron/*` requests.

Generate a fresh secret in PowerShell:
```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Use that exact value in all 3 places:
1. Local `.env` → `CRON_SECRET=<generated-value>` (note: `.env` uses `#` for comments, not `//`, and watch spelling: `CRON_SECRET`, not `CRON_SECRECT`).
2. **Vercel** → Settings → Environment Variables → `CRON_SECRET`.
3. Your cron scheduler header → `Authorization: Bearer <generated-value>`.

---

## 3. Deploy the Main App to Vercel

> **Important:** Vercel does **not** read your local `.env`. Add all variables in **Vercel → Settings → Environment Variables** and **Redeploy** after any change.

1. Go to [vercel.com/new](https://vercel.com/new) → **Import** `Ayoola1o/Jobseeker` (branch `master`).
2. Leave build settings at default (Node.js **22.x**, matching `package.json` `>=22.15.0`).
3. Add Environment Variables (see `.env.example`):

   **Required (Core):**
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `SESSION_SECRET` *(32+ random chars; keep stable across deploys)*
   - `CRON_SECRET` *(new separate 32+ byte hex secret — NOT `SESSION_SECRET`)*
   - `ADMIN_EMAILS`
   - `SUPER_ADMIN_PASSWORD`

   **AI, Discovery & Queue:**
   - `GEMINI_API_KEY` (or `CUSTOM_GEMINI_API_KEY`)
   - `TAVILY_API_KEY`, `SERPER_API_KEY`, `GOOGLE_PLACES_API_KEY`
   - `EMBEDDING_PROVIDER` (`local` default; optional `TRANSFORMERS_CACHE_DIR` or `DISABLE_DISCOVERY_SEMANTICS=1` on serverless, or switch to `gemini` / `huggingface`)
   - `HF_TOKEN`, `HF_EMBEDDING_MODEL`, `HF_CHAT_MODEL`, `HF_FAST_MODEL`, `HF_FALLBACK_TO_GEMINI` *(optional — avoid duplicate `HF_EMBEDDING_MODEL` keys)*
   - `QSTASH_TOKEN` *(optional — enables Agent Studio auto-continuation between 5-minute cron ticks)*
   - `AGENT_WORKER_URL=https://jobseeker-kohl-kappa.vercel.app` *(no trailing slash)*

   **Google OAuth / Gmail:**
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`
   - `GOOGLE_REDIRECT_URI=https://jobseeker-kohl-kappa.vercel.app/oauth/callback`
     *(Note: path is `/oauth/callback`, NOT `/api/auth/callback/google`. Locally use `http://localhost:4173/oauth/callback`.)*

   **Optional Billing, Broadcast Mail & Telegram:**
   - `PAYSTACK_SECRET_KEY`, `PAYSTACK_CURRENCY`, `PAYSTACK_NGN_RATE`, `BILLING_WEBHOOK_SECRET`
   - `RESEND_API_KEY`, `BROADCAST_FROM_EMAIL`
   - `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `TELEGRAM_WEBHOOK_SECRET` *(use your personal/group Chat ID, not the bot's own ID)*

   **Optional Slack error notifications:**
   - SLACK_WEBHOOK_URL (secret Slack incoming webhook for #user-errors)
   - SLACK_ACTIVITY_WEBHOOK_URL (separate secret incoming webhook for private #jobhunta-activity)

   **Optional Python Research Worker (add after Step 6):**
   - `PYTHON_WORKER_URL=https://<your-render-service>.onrender.com` *(no trailing slash, no `/healthz` or `/v1/research` — NOT localhost in Vercel!)*
   - `PYTHON_WORKER_TOKEN=<exact same value as WORKER_TOKEN on Render>`

4. Click **Deploy** (or run `npx vercel --prod`).

---

## 4. Configure Callbacks & Webhooks

1. **Google Cloud Console → Credentials → OAuth Client:**
   - Add `https://jobseeker-kohl-kappa.vercel.app/oauth/callback` to **Authorized redirect URIs**.
2. **Paystack Dashboard** (if using billing):
   - Point webhook to your deployed webhook URL and confirm `PAYSTACK_SECRET_KEY` matches.
3. **Telegram Webhook:**
   - Open `https://jobseeker-kohl-kappa.vercel.app/admin` → **Telegram Settings**.
   - Click **Detect Chat IDs** if needed, save, and register webhook:
     `https://jobseeker-kohl-kappa.vercel.app/api/telegram/webhook`
   - Click **Test Threat Alert (Immediate)** and **Test Error Digest** to verify.
4. **Slack error notifications:** Create a [Slack incoming webhook](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/) for a private channel. Add its URL as a secret SLACK_WEBHOOK_URL in the server environment and redeploy. Open Admin > System Status & Ops Guardrails > Slack error notifications, send a test, then enable automatic alerts and save. Select Warnings and above to receive warning, error, critical and fatal-equivalent events. Slack and Telegram operate independently; full error details remain in Admin. Create a second incoming webhook for #jobhunta-activity, set SLACK_ACTIVITY_WEBHOOK_URL as a secret and redeploy. Test the activity channel separately, enable product activity notifications and save. The activity feed includes aggregate counts for new accounts, initiated searches, granted lead results, saved or updated lead records, discovery matches, outreach, audits and AI analyses. Counts are batched at most once per minute when available; no identifiers, lead content or user data are sent. Vercel request and cron executions flush pending activity on a best-effort basis. Slack is not a complete audit log; repeated errors are rate-limited and the detailed internal logs remain authoritative.

---

## 5. Schedule Background Workers (Cron)

For **every** cron job, set:
- **Method:** `GET`
- **Header:** `Authorization: Bearer <your-CRON_SECRET>` *(include `Bearer ` + one space)*

| Job | URL | Schedule |
|---|---|---|
| Discovery | `https://jobseeker-kohl-kappa.vercel.app/api/cron/discovery` | Daily `0 7 * * *` *(already in `vercel.json`)* |
| Folder & Background Research | `https://jobseeker-kohl-kappa.vercel.app/api/cron/research` | Every 5 min `*/5 * * * *` |
| Agent Studio Worker | `https://jobseeker-kohl-kappa.vercel.app/api/cron/agents` | Every 5 min `*/5 * * * *` |

**Quick status check:**
- `200 OK` JSON (e.g. `{"checked":0,"failed":0}`) → Working.
- `503 CRON_SECRET is not configured` → Add `CRON_SECRET` in Vercel and redeploy.
- `401 Unauthorized` → Header doesn't match `CRON_SECRET` (or missing `Bearer ` prefix).
- `503 Research requires GEMINI_API_KEY` → Add `GEMINI_API_KEY` in Vercel and redeploy.

---

## 6. Optional: Deploy the Python Research Worker on Render

Render detects Node.js at the repo root because of `package.json`. To make Render run Python instead, use **Option A (Blueprint)** or **Option B (Manual Web Service with `Root Directory = python-worker`)**.

### Option A — Blueprint (`render.yaml`)
1. Go to [dashboard.render.com](https://dashboard.render.com) → **New +** → **Blueprint**.
2. Select `Ayoola1o/Jobseeker` (branch `master`).
3. Render reads `render.yaml` automatically (`rootDir: python-worker`, `plan: starter` paid ~$7/mo, health check `/healthz`).
4. Paste your `PYTHON_WORKER_TOKEN` value when prompted for **`WORKER_TOKEN`**.
5. Click **Apply**.

### Option B — Manual Web Service (works on Free tier too)
1. Go to [dashboard.render.com](https://dashboard.render.com) → **New +** → **Web Service**.
2. Select `Ayoola1o/Jobseeker`, branch `master`.
3. Set these exact values:
   - **Name:** `jobhunta-python-research`
   - **Language / Runtime:** `Python 3`
   - **Root Directory:** `python-worker`
   - **Build Command:** `pip install -r requirements.txt`
   - **Start Command:** `uvicorn main:app --host 0.0.0.0 --port $PORT`
   - **Instance Type:** Free *(sleeps when idle — can cause 4s health-probe timeouts)* or Starter *(always-on, recommended)*.
4. Add Environment Variable:
   - **`WORKER_TOKEN`** = `<exact same value as PYTHON_WORKER_TOKEN in Vercel>`
   *(Do NOT add Gemini/Supabase keys on Render — Vercel sends provider keys per request.)*
5. **Advanced → Health Check Path:** `/healthz`.
6. Click **Create Web Service**.

### Verify Render Is Live
1. **Build Logs** must show `pip install -r requirements.txt` and `Uvicorn running on http://0.0.0.0:...` (NOT `npm install` or `node server.mjs`).
2. Open `https://<your-render-service>.onrender.com/healthz` in a browser. Expected response:
   ```json
   {"status":"ok","service":"jobhunta-python-research"}
   ```
3. In **Vercel**, set:
   - `PYTHON_WORKER_URL=https://<your-render-service>.onrender.com` *(no trailing slash, no `/healthz`)*
   - `PYTHON_WORKER_TOKEN=<same value as WORKER_TOKEN>`
4. **Redeploy** Vercel, then check **Admin → Status**.

---

## 7. Troubleshooting Python Worker Logs

| Log Entry | What It Means | Fix |
|---|---|---|
| `GET /healthz — Status 404 (56ms)` and `POST /v1/research — Status 404 (46ms)` | Response came back in ~50ms from a server that does **not** serve FastAPI routes. Usually `PYTHON_WORKER_URL` points to the **main Vercel app**, a wrong local port, or Render deployed the **Node root** instead of `python-worker/`. | Verify `PYTHON_WORKER_URL` is the Render service origin only, and confirm Render **Root Directory** is `python-worker` with `uvicorn main:app --host 0.0.0.0 --port $PORT`. |
| `GET /healthz — Status 0 (4001ms)` | Hit `server.mjs`'s exact **4,000ms health probe timeout** (`AbortSignal.timeout(4000)`) with no HTTP response. Usually **Render Free tier is sleeping/cold-starting** (30–60s wake time), or `http://127.0.0.1:8000` isn't running locally. | Open `<PYTHON_WORKER_URL>/healthz` in a browser to wake/verify it. For reliable always-on probes, use Render Starter (or leave `PYTHON_WORKER_URL` unset in Vercel so research runs on the built-in Node worker). |
| `401 Worker authentication failed` | Token mismatch between Vercel and Render. | Ensure Vercel `PYTHON_WORKER_TOKEN` === Render `WORKER_TOKEN` (no extra spaces/quotes). |

---

## 8. Keep Secrets Out of Git

Confirm `.env`, `.google-oauth.json`, `client_secret_*.json`, and `.jobhunta-data.json` remain ignored by `.gitignore` — never commit them.
