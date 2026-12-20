# HireOS Deployment Guide (Phase 1)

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

- Web app: http://localhost:3000 (candidate flow at `/candidate`)
- Node API health: http://localhost:4000/health
- AI service health/docs: http://localhost:8000/health and `/docs`

Seeded demo accounts (only when `SEED_DEMO_DATA=true` and the users table is
empty): `recruiter@hireos.io` / `Recruiter123!`,
`employee@hireos.io` / `Employee123!`,
`candidate@hireos.io` / `Candidate123!`.

## 2. Deploy backends + database on Render

A blueprint is provided at [`render.yaml`](../render.yaml): two Docker web
services (`hireos-node-api`, `hireos-ai-service`) and one PostgreSQL database
(`hireos-db`), each web service health-checked at `/health`.

1. Push this branch/repo to GitHub, then in Render choose
   **New → Blueprint** and select the repository. Render reads `render.yaml`.
2. When prompted for `sync: false` values, enter:
   - `JWT_SECRET` (node API): generate with `openssl rand -hex 32`
     (production refuses to boot with a secret under 32 characters).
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
   `db/init.sql` / `db/migrations/001_candidate_role.sql` document the schema
   (the candidate-role migration is applied idempotently at node-API startup,
   so existing databases gain `role='candidate'` without manual SQL).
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
| `ALLOW_GUEST_WORKSPACE` | `false` | `true` only for open demos |
| `SEED_DEMO_DATA` | `false` | `true` seeds demo users/jobs/candidates |
| `CORS_ORIGINS` | frontend origin(s) | Exact origin, no trailing slash |
| `AI_SERVICE_URL` | AI service URL | Reserved for gateway use |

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

# Candidate analysis, no JD: expect resume_health_score and job_fit_score: null
curl -s -X POST https://<ai-service-host>/api/v1/ats/candidate-analyze \
  -F "job_title=Backend Engineer" \
  -F "resume_text=Priya Sharma priya@example.com Summary Backend engineer with 5 years experience. Experience Built Python FastAPI services with PostgreSQL reducing latency by 40%. Skills Python, FastAPI, PostgreSQL, Docker. Education B.Tech Computer Science."

# Same call plus a job description: expect a numeric job_fit_score
#   -F "job_description=Backend Engineer with Python, FastAPI, PostgreSQL, Docker and Kubernetes experience."
```

Then in the browser on the live frontend:

1. Register/sign in as **Candidate** → `/candidate` → upload a PDF/DOCX with
   no JD → Resume Health appears, Job Fit asks for a JD.
2. Add a JD → Job Fit, breakdown, matched/missing skills and suggestions.
3. Sign in as **Recruiter** → dashboard loads real metrics (no
   "backend unreachable"), screener runs against a JD.
4. Sign in as **Employee** → HR Policy Copilot loads.
5. Confirm a candidate account cannot open `/dashboard` or `/screener`.

## 6. Troubleshooting

- **"Unable to reach HireOS backend service"** — Vercel env vars missing or
  frontend not redeployed after setting them; or the backend service is down
  / still cold-starting (free tiers sleep; first request can take ~a minute).
- **CORS errors in the browser console** — `CORS_ORIGINS` must exactly match
  the frontend origin (scheme + host, no trailing slash, no path).
- **401/403 everywhere** — guest mode is disabled in production
  (`ALLOW_GUEST_WORKSPACE=false`); register a real account. Check
  `JWT_SECRET` is set and identical across restarts (changing it invalidates
  existing tokens).
- **Screening/RAG configuration error** — no LLM key and `DEMO_MODE=false`;
  either set `DEMO_MODE=true` or add one key.
- **RAG ingest/query fails but ATS works** — pgvector missing; see §2 step 4.
- **Candidate role rejected on an old database** — restart the node API once
  (startup migration) or run `db/migrations/001_candidate_role.sql` manually.

## 7. Known limitations before real users

Phase 1 makes the product work end-to-end; it is not yet safe for real
resumes at scale:

- The AI service endpoints do not verify JWTs yet (the frontend sends one,
  FastAPI ignores it). Put the AI service behind authenticated gateway checks
  before exposing it to untrusted traffic.
- No company tenancy: recruiters share one candidate pipeline. Add
  companies/memberships and per-company scoping before multi-company use.
- Candidate analysis does not persist resumes (by design); there is no
  application flow linking a candidate account to a recruiter's job yet.
- Add rate limiting, file scanning, consent/retention/deletion, and audit
  logs before handling real candidate data.
