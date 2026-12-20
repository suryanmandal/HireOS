# HireOS Deployment Guide (Full Product)

HireOS is three deployables plus a database. Deploying only the frontend is
why the live dashboard previously reported "backend unreachable": the browser
was told to call `localhost`, which is the visitor's own computer.

```text
Browser
  └─ Next.js frontend (Vercel, root directory: frontend)
       ├─ NEXT_PUBLIC_NODE_API_URL ─▶ backend-node  (Express, auth/jobs/pipeline)
       └─ NEXT_PUBLIC_AI_API_URL   ─▶ ai-service    (FastAPI, ATS + RAG)
                                          │
backend-node ─────────────────────────────┤
                                          ▼
                              PostgreSQL (+ pgvector for policy RAG)
```

## 1. Local run (Docker Compose)

```bash
cp .env.example .env
# Candidate ATS analysis needs no LLM key. For recruiter screening/RAG either
# set DEMO_MODE=true in .env, or add ONE of OPENAI_API_KEY / GEMINI_API_KEY.
docker compose up --build
```

- Web app: http://localhost:3000 (candidate flow at `/candidate`, recruiter pipeline at `/pipeline`, public apply at `/apply/<jobId>`)
- Node API health: http://localhost:4000/health
- AI service health/docs: http://localhost:8000/health and `/docs`

Seeded demo accounts (only when `SEED_DEMO_DATA=true` and the users table is
empty): `recruiter@hireos.io` / `Recruiter123!`,
`employee@hireos.io` / `Employee123!`,
`candidate@hireos.io` / `Candidate123!`.

## 2. Deploy backends + database on Render

A blueprint is provided at [`render.yaml`](../render.yaml): two Docker web
services (`hireos-node-api`, `hireos-ai-service`) and one PostgreSQL database
(`hireos-db`) in the Singapore region, each web service health-checked at
`/health`. All three use Render **free** plans: web services sleep when
inactive (first request after idle can take about a minute) and the free
database **expires 30 days after creation**. Upgrade the plans in
`render.yaml` before relying on this deployment for real candidate data.

1. Push this branch/repo to GitHub, then in Render choose
   **New → Blueprint** and select the repository. Render reads `render.yaml`.
2. When prompted for `sync: false` values, enter:
   - `JWT_SECRET`: nothing to enter. Render generates it on the node API
     (`generateValue: true`) and the AI service copies the same value via
     `fromService` (node API signs tokens, AI service verifies them with
     `AI_AUTH_REQUIRED=true`).
   - `OPENAI_API_KEY` / `GEMINI_API_KEY` (AI service): leave blank to run
     key-free (see §4), or enter one key.
   - `AI_SERVICE_URL` (node API): optional today; set it to the AI service's
     public URL after the first deploy.
3. Wait for both services to report healthy, then note their public URLs,
   e.g. `https://hireos-node-api.onrender.com` and
   `https://hireos-ai-service.onrender.com` (your actual subdomains will
   differ; use the ones Render shows — do not copy these examples blindly).
4. **Verify pgvector.** The policy-RAG tables need the `vector` extension.
   Connect to the database (Render dashboard → Connect → `psql`) and run:

   ```sql
   CREATE EXTENSION IF NOT EXISTS vector;
   CREATE EXTENSION IF NOT EXISTS pgcrypto;
   ```

   The services also attempt schema creation at startup, and
   `db/init.sql` / `db/migrations/001_candidate_role.sql` /
   `db/migrations/002_full_product.sql` document the schema (both migrations
   are applied idempotently at node-API startup, so existing databases gain
   the candidate role, companies, analyses and applications without manual SQL).
   If `vector` is unavailable on your Render database, provision PostgreSQL
   with pgvector elsewhere (e.g. Neon or Supabase) and replace `DATABASE_URL`
   on **both** services with that connection string. Candidate analysis and
   recruiter pipeline persistence work on plain PostgreSQL; only policy RAG
   requires pgvector.

## 3. Point Vercel at the backends

In the Vercel project (Root Directory: `frontend`, Framework: Next.js):

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_NODE_API_URL` | Public URL of `hireos-node-api`, no trailing slash |
| `NEXT_PUBLIC_AI_API_URL` | Public URL of `hireos-ai-service`, no trailing slash |

`NEXT_PUBLIC_*` values are baked in at build time, so **redeploy the frontend
after changing them**. Until this is done the browser falls back to
`http://localhost:4000` / `http://localhost:8000` and every visitor sees
"backend unreachable".

Set `CORS_ORIGINS` on both backend services to your exact frontend origin
with no trailing slash, e.g. `https://hireos-five.vercel.app`. Add preview
origins comma-separated if needed; do not use `*` with credentials.

## 4. Environment reference

### backend-node

| Variable | Production value | Notes |
| --- | --- | --- |
| `PORT` | provided by host | App listens on `PORT` (default 4000 locally) |
| `DATABASE_URL` | from database | PostgreSQL connection string |
| `JWT_SECRET` | secret, ≥32 chars | Required in production |
| `JWT_EXPIRES_IN` | `24h` | |
| `ALLOW_GUEST_WORKSPACE` | `true` for public apply/demo, `false` private | Guest entry creates an ephemeral persisted user; `false` requires registration |
| `SEED_DEMO_DATA` | `false` | `true` seeds demo users/jobs/candidates |
| `CORS_ORIGINS` | frontend origin(s) | Exact origin, no trailing slash |
| `AI_SERVICE_URL` | AI service URL | Reserved for gateway use |
| `RATE_LIMIT_WINDOW_MS` | `900000` | In-memory limiter window |
| `RATE_LIMIT_AUTH_MAX` / `RATE_LIMIT_CANDIDATE_WRITE_MAX` / `RATE_LIMIT_PUBLIC_MAX` | `100` / `120` / `600` | Per-process limits; excess returns 429 `RATE_LIMITED` |

### ai-service

| Variable | Production value | Notes |
| --- | --- | --- |
| `PORT` | provided by host | Dockerfile binds uvicorn to `$PORT` (8000 locally) |
| `DATABASE_URL` | from database | Same database as node API |
| `CORS_ORIGINS` | frontend origin(s) | Exact origin, no trailing slash |
| `DEMO_MODE` | see below | |
| `OPENAI_API_KEY` / `GEMINI_API_KEY` | secret, optional | One is enough |
| `OPENAI_MODEL` / `GEMINI_MODEL` | model names | Defaults in `render.yaml` |
| `MAX_UPLOAD_MB` | `10` | Resume/policy upload cap |
| `AI_AUTH_REQUIRED` | `true` | Verify Bearer JWT + roles on ATS/RAG; `false` only local/test/demo |
| `JWT_SECRET` | same secret as node API | HS256 verification; auth fails closed (503) if unset while required |
| `AI_RATE_LIMIT_PER_MINUTE` | `120` | Per IP+route, in-memory; `<=0` disables |

**Do you need an AI API key?** For the candidate flow, no:
`POST /api/v1/ats/candidate-analyze` is deterministic (scoring version
`candidate-ats-v1`) and never calls an LLM or persists the resume, with or
without `DEMO_MODE`. Recruiter screening (`/api/v1/ats/screen`) and policy
RAG use an LLM when a key is present (OpenAI primary, Gemini fallback); with
no key they need `DEMO_MODE=true` to fall back to heuristics, otherwise they
return a configuration error. The blueprint therefore ships
`DEMO_MODE=true` so the whole product works key-free; switch to
`DEMO_MODE=false` plus one real key when you want LLM-quality screening/RAG.
Keys belong only in backend environment variables — never in the frontend,
Git, or chat.

## 5. Health checks and live smoke test

```bash
curl -s https://<node-api-host>/health
curl -s https://<ai-service-host>/health

# Candidate analysis needs a Bearer token when AI_AUTH_REQUIRED=true
# (register/guest via the node API first). No JD: expect
# resume_health_score and job_fit_score: null
curl -s -X POST https://<ai-service-host>/api/v1/ats/candidate-analyze \
  -H "Authorization: Bearer <token>" \
  -F "job_title=Backend Engineer" \
  -F "resume_text=Priya Sharma priya@example.com Summary Backend engineer with 5 years experience. Experience Built Python FastAPI services with PostgreSQL reducing latency by 40%. Skills Python, FastAPI, PostgreSQL, Docker. Education B.Tech Computer Science."

# Same call plus a job description: expect a numeric job_fit_score
#   -F "job_description=Backend Engineer with Python, FastAPI, PostgreSQL, Docker and Kubernetes experience."
```

Then in the browser on the live frontend:

1. Register/sign in as **Candidate** → `/candidate` → upload a PDF/DOCX with
   no JD → Resume Health appears, Job Fit asks for a JD.
2. Add a JD → Job Fit, breakdown, matched/missing skills and suggestions.
3. Candidate saves the analysis (consent ticked), applies to an active job,
   and sees it under My Applications; withdraw/delete works.
4. Sign in as **Recruiter** → create a company + job under it, copy the
   public `/apply/<jobId>` link, open it in a private window, apply as a
   guest candidate, then confirm the application appears ranked in
   `/pipeline`; update stage/notes and export CSV.
5. Bulk-screen 2–3 resumes in `/screener` and confirm ranked results.
6. Sign in as **Employee** → HR Policy Copilot loads.
7. Confirm a candidate cannot open `/dashboard`, `/screener` or `/pipeline`,
   and a second recruiter/company cannot see the first company's pipeline.

## 6. Troubleshooting

- **"Unable to reach HireOS backend service"** — Vercel env vars missing or
  frontend not redeployed after setting them; or the backend service is down
  / still cold-starting (free tiers sleep; first request can take ~a minute).
- **CORS errors in the browser console** — `CORS_ORIGINS` must exactly match
  the frontend origin (scheme + host, no trailing slash, no path).
- **401/403 everywhere** — check `JWT_SECRET` is identical on both services
  and across restarts (changing it invalidates tokens); AI `/health` shows
  `auth_required`. If guest mode is disabled
  (`ALLOW_GUEST_WORKSPACE=false`), public apply requires a candidate account.
- **429 RATE_LIMITED** — in-memory limits tripped; wait for the window or
  raise the `RATE_LIMIT_*` / `AI_RATE_LIMIT_PER_MINUTE` values.
- **Screening/RAG configuration error** — no LLM key and `DEMO_MODE=false`;
  either set `DEMO_MODE=true` or add one key.
- **RAG ingest/query fails but ATS works** — pgvector missing; see §2 step 4.
- **Candidate role rejected on an old database** — restart the node API once
  (startup migration) or run `db/migrations/001_candidate_role.sql` manually.

## 7. Privacy, retention and known limitations

- Candidate analysis itself never persists a resume. A resume/analysis is
  stored only when the candidate explicitly ticks consent and saves an
  analysis or applies; the application (resume text, scores, analysis
  snapshot) is then visible to recruiters of that job's company.
- Candidates can withdraw/delete an application, delete saved analyses, or
  use **Delete all my data** on `/candidate`. There is no automatic
  retention expiry yet — set an operational retention policy (e.g. delete
  applications after the hiring process ends) and honour deletion requests.
- Guest entry creates ephemeral persisted guest users so public apply links
  work; these rows accumulate. Periodically clean up guest users with no
  applications, or set `ALLOW_GUEST_WORKSPACE=false` for private deployments.
- Company tenancy covers jobs/applications/pipeline. The legacy
  recruiter-screener `candidates` table (bulk/single screening persistence)
  is still a shared workspace, not company-scoped — do not mix multiple
  companies' screened resumes there yet.
- Rate limiters are per-process (replicas limit independently, reset on
  restart); the AI limiter trusts the first `X-Forwarded-For` entry, so only
  expose it behind a proxy that sets/overwrites that header.
- No email is actually sent (interview invites are drafts/records), no file
  virus scanning, no audit log, and no payments/admin console.
- Scoring is deterministic and explainable but the skill taxonomy, while
  expanded (263 canonical skills), is still a built-in dictionary; calibrate
  thresholds with real resume/JD pairs before automated rejection decisions,
  and keep a human in control of shortlisting/rejection.
- Database DDL/migrations were validated by tests and review; smoke-test
  startup migration (`002_full_product.sql`) against a real PostgreSQL
  before first production deploy.
