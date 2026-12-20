# HireOS — Autonomous ATS & RAG HR Copilot

**HireOS** is a decoupled full-stack recruiting and HR knowledge platform uniting an autonomous **LangGraph ATS Resume Screener** with a **PostgreSQL `pgvector` RAG HR Policy Copilot** inside an ultra-clean, **Pure White (`#FFFFFF`)** minimalist workspace.

---

## Architecture Overview

```text
┌──────────────────────────────────────────────────────────────────────────┐
│                 Next.js 15 App Router Frontend (:3000)                   │
│   / · /login · /candidate · /apply/[jobId] · /dashboard · /pipeline · /screener · /copilot         │
└───────────────┬──────────────────────────────────────────┬───────────────┘
                │ Auth, RBAC, Jobs, Pipeline CRUD, Exports │ AI Screening & RAG
                ▼                                          ▼
┌───────────────────────────────┐        ┌─────────────────────────────────┐
│ Node.js / Express API (:4000) │        │ Python FastAPI AI Engine (:8000)│
│  • JWT + bcrypt RBAC          │        │  • LangGraph ATS StateGraph     │
│  • Dashboard KPI Aggregations │        │    (recursion_limit=10)         │
│  • Shortlist Invite Triggers  │        │  • Pydantic v2 Structured JSON  │
│  • CSV / JSON Shortlist Export│        │  • OpenAI → Gemini Fallback     │
└───────────────┬───────────────┘        │  • LCEL pgvector RAG Pipeline   │
                │                        └────────────────┬────────────────┘
                │                                         │
                └──────────────────┬──────────────────────┘
                                   ▼
                ┌──────────────────────────────────────────┐
                │    PostgreSQL 16 + pgvector (:5432)      │
                │  users · companies · jobs · applications ·             │
                │  candidate_analyses · candidates · policy_chunks │
                └──────────────────────────────────────────┘
```

### Key Engineering Capabilities
* **Resilient Multi-LLM Router (`ai-service/app/llm/router.py`):** Routes primary inference to OpenAI (`gpt-4o-mini`) and silently falls back to Google Gemini (`gemini-2.5-flash`) on rate limits (`429`) or timeouts. Returns standardized `{ error, code, retryable }` envelopes on upstream failure (or supports `DEMO_MODE=true` for offline previews).
* **Deterministic LangGraph ATS Pipeline (`ai-service/app/graphs/ats_graph.py`):** `parse_resume` → `score_ats_fit` → `generate_gap_and_questions` bounded by `recursion_limit=10`, with conditional routing for invalid documents, prompt-injection delimiters, demographic PII redaction, canonical skill normalization, ATS parsability checks, and 5 tailored interview questions.
* **PostgreSQL `pgvector` HR Policy Copilot (`ai-service/app/rag/`):** Chunks `.pdf` / `.docx` handbooks (`<= 10 MB`), generates `1536`-dim embeddings (OpenAI primary → Gemini fallback), indexes them with an HNSW cosine index in `policy_chunks`, and enforces zero-hallucination inline `[Filename, Page X]` citations.
* **Candidate ATS Checker (`/candidate`, `POST /api/v1/ats/candidate-analyze`):** Candidates upload a PDF/DOCX (or paste text) and always get a deterministic **Resume Health** score; adding a job description also yields an explainable **Job Fit** score with breakdown, matched/missing skills and prioritised suggestions. It needs **no LLM API key** (scoring version `candidate-ats-v1`), never persists the resume, and keeps only date/role/scores in browser-local history.
* **Two-Sided Product Flow:** Candidates can save analyses (with explicit consent), browse active jobs, apply, track stages, withdraw, and delete their data. Recruiters create companies, post jobs under a company they belong to, share public `/apply/[jobId]` links, bulk-screen resumes, and manage a company-scoped ranked pipeline (`/pipeline`) with stage/notes updates and CSV/JSON export. Company ownership is enforced in the API: a recruiter cannot see or update another company's applications.
* **Trust & Quality:** The AI service verifies Node-issued HS256 JWTs and roles when `AI_AUTH_REQUIRED=true` (production), both services rate-limit sensitive endpoints, scoring runs on demographic-scrubbed text with prompt-injection lines dropped, matched skills carry evidence snippets, and the built-in taxonomy covers 263 canonical skills across software, data, product, design, sales, support, finance and operations.
* **Automated Shortlisting & Exports (`backend-node/src/routes/candidates.ts`):** Candidates scoring `>= 75` are automatically flagged `Shortlisted` with a pre-drafted interview invitation email; recruiters can trigger invites and download formula-safe CSV/JSON ranked shortlists.

---

## Monorepo Structure

```text
HireOS/
├── frontend/              # Next.js 15 (App Router), TypeScript, Tailwind CSS
│   └── src/
│       ├── app/           # /, /(auth)/login, /candidate, /apply/[jobId], /dashboard, /pipeline, /screener, /copilot
│       ├── components/    # ui/ (AppShell, KpiCard, Badge, ModalDialog), ats/, rag/
│       └── lib/           # Typed API client & domain interfaces
├── backend-node/          # Express + TypeScript gateway (Auth, KPIs, Jobs, Exports)
├── ai-service/            # FastAPI + LangGraph + LangChain + PostgreSQL pgvector
├── db/init.sql            # Relational + pgvector HNSW schema initialization
├── docs/                  # Architecture, Design System, Security & API docs
├── docker-compose.yml     # pgvector/pg16 + ai-service + backend-node + frontend
└── .env.example           # Environment template
```

### Engineering & Design Documentation
* [System Architecture & LangGraph Trade-Offs](docs/ARCHITECTURE.md)
* [Design System & Accessibility Standards](docs/DESIGN_SYSTEM.md)
* [AI Safety, Bias Guardrails & Security](docs/AI_SAFETY_AND_SECURITY.md)
* [PostgreSQL Schema & API Contracts](docs/DATABASE_AND_API.md)
* [Deployment Guide — Render + Vercel](docs/DEPLOYMENT.md)

---

## Quick Start (Docker Compose)

1. **Configure environment variables:**
   ```bash
   cp .env.example .env
   # Candidate ATS analysis needs no LLM key. For recruiter screening/RAG add ONE of
   # OPENAI_API_KEY / GEMINI_API_KEY, or set DEMO_MODE=true for heuristic fallback.
   ```

2. **Start all services:**
   ```bash
   docker compose up --build
   ```

3. **Access the workspace:**
   * **Web App:** `http://localhost:3000`
   * **Node.js API:** `http://localhost:4000/health`
   * **FastAPI AI Docs:** `http://localhost:8000/docs`

### Frictionless Role Entry & Seeded Accounts
* **Frictionless Role Entry:** By default (`ALLOW_GUEST_WORKSPACE=true`), visitors on `/` can immediately choose **Candidate**, **Recruiter** or **Employee** mode without signing in. Guest entry creates an ephemeral persisted user so public apply links work without sign-up; set `ALLOW_GUEST_WORKSPACE=false` for a private deployment where everyone must register, and `SEED_DEMO_DATA=false` in production.
* **Seeded Demo Accounts (when `SEED_DEMO_DATA=true`):**
  * **Recruiter (Full ATS + Policy Upload + Dashboard):** `recruiter@hireos.io` / `Recruiter123!`
  * **Employee (HR Policy Copilot Q&A):** `employee@hireos.io` / `Employee123!`
  * **Candidate (Resume Health + Job Fit):** `candidate@hireos.io` / `Candidate123!`

### Deploying Frontend to Vercel
Because HireOS is a multi-service repository, configure the Vercel project to build from the `frontend` directory:
1. In **Vercel Project Settings → General → Root Directory**, set **`frontend`**.
2. Set **Framework Preset** to **`Next.js`**.
3. Add environment variables `NEXT_PUBLIC_NODE_API_URL` and `NEXT_PUBLIC_AI_API_URL` pointing to your hosted `backend-node` and `ai-service` URLs, then **redeploy** (values are baked in at build time). Without them the browser calls `localhost` and visitors see "backend unreachable". Full steps: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) (Render blueprint: `render.yaml`).

---

## Local Development (Without Docker)

Ensure PostgreSQL 16 with `pgvector` is running and initialized with `db/init.sql`.

1. **Python AI Service (`ai-service/`):**
   ```bash
   cd ai-service
   uv venv --python python3.11 .venv
   uv pip install --python .venv/bin/python -r requirements.txt
   .venv/bin/uvicorn app.main:app --reload --port 8000
   ```

2. **Node.js Gateway (`backend-node/`):**
   ```bash
   cd backend-node
   npm install
   npm run dev
   ```

3. **Next.js Frontend (`frontend/`):**
   ```bash
   cd frontend
   npm install
   npm run dev
   ```

---

## API Reference

### Node.js Gateway (`:4000`)
| Method | Endpoint | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/register` | Public | Register Candidate, Recruiter or Employee account |
| `POST` | `/api/auth/login` | Public | Authenticate and issue JWT |
| `POST` | `/api/auth/guest` | Public (if enabled) | Issue guest workspace JWT (`ALLOW_GUEST_WORKSPACE=true`) |
| `GET` | `/api/auth/me` | Authenticated | Return current user profile |
| `GET` | `/api/dashboard/metrics` | Recruiter | Fetch KPI counts and average ATS score |
| `GET`/`POST` | `/api/jobs` | Auth / Recruiter | List or create job requisitions |
| `POST`/`GET` | `/api/companies` | Recruiter | Create/list companies the recruiter belongs to |
| `GET` | `/api/public/jobs/:id` | Public | Active job for public apply page |
| `POST`/`GET`/`DELETE` | `/api/candidate/analyses[/:id]` | Candidate | Save/list/delete own analyses (consent required) |
| `POST`/`GET`/`DELETE` | `/api/candidate/applications[/:id]` | Candidate | Apply/list/track/withdraw own applications |
| `DELETE` | `/api/candidate/data` | Candidate | Delete own analyses + applications |
| `GET`/`PATCH` | `/api/recruiter/applications[/:id]` | Recruiter | Company-scoped ranked pipeline, stage/notes |
| `GET` | `/api/recruiter/applications/export?format=csv\|json` | Recruiter | Export company pipeline |
| `GET` | `/api/candidates` | Recruiter | Filter ranked screened-candidate pipeline (legacy screener) |
| `PATCH` | `/api/candidates/:id/status` | Recruiter | Update candidate stage |
| `POST` | `/api/candidates/:id/shortlist-invite` | Recruiter | Persist and trigger interview invite |
| `GET` | `/api/candidates/export?format=csv\|json` | Recruiter | Download ranked candidate shortlist |

### Python AI Service (`:8000`)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/health` | Service, DB, LLM, `auth_required` and rate-limit status |
| `POST` | `/api/v1/ats/candidate-analyze` | Authenticated candidate/recruiter/employee resume check: deterministic Resume Health + optional Job Fit, matched-skill evidence, no LLM key, not persisted |
| `POST` | `/api/v1/ats/screen` | Recruiter-only multipart PDF/DOCX (`<= 10 MB`) or text ATS screening via LangGraph |
| `POST` | `/api/v1/rag/ingest` | Chunk, embed (`1536`-dim), and upsert policy PDF/DOCX into `pgvector` |
| `GET`/`DELETE` | `/api/v1/rag/documents` | List or remove indexed HR policy documents |
| `POST` | `/api/v1/rag/query` | Hybrid cosine + lexical search returning `[Filename, Page X]` grounded answers |

---

## Verification & Testing

```bash
# 1. Node.js Type Check, Build & Vitest Integration Suite
cd backend-node && npm run type-check && npm run build && npm test

# 2. Python FastAPI, LangGraph & RAG Pytest Suite
cd ai-service && .venv/bin/pytest -v

# 3. Next.js TypeScript & Production Build
cd frontend && npm run type-check && npm run build
```
