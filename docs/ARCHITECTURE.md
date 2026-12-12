# HireOS — System Architecture & Engineering Trade-Offs

HireOS is structured as a decoupled, three-tier full-stack AI system separating **interactive UI rendering**, **transactional RBAC & workflow orchestration**, and **Python AI inference & vector retrieval**, unified by a single **PostgreSQL 16 + `pgvector`** database.

---

## 1. High-Level Topology

```mermaid
flowchart LR
    Client["Next.js 15 App Router (:3000)"]
    Node["Node.js / Express Gateway (:4000)"]
    AI["Python FastAPI AI Engine (:8000)"]
    DB[("PostgreSQL 16 + pgvector (:5432)")]
    OpenAI["OpenAI Primary (gpt-4o-mini / text-embedding-3-small)"]
    Gemini["Google Gemini Fallback (gemini-2.5-flash / gemini-embedding-001)"]

    Client -->|"Auth, Jobs, Candidates, Exports"| Node
    Client -->|"ATS Screening & RAG Queries"| AI
    Node -->|"pg Pool (Relational CRUD & Aggregates)"| DB
    AI -->|"SQLAlchemy + psycopg (Candidates & HNSW Vectors)"| DB
    AI -->|"Primary Inference"| OpenAI
    AI -.->|"Silent Failover on 429 / Timeout"| Gemini
```

---

## 2. Architectural Decisions & Trade-Offs

### Why Decouple `backend-node` and `ai-service`?
1. **Workload Isolation:** PDF/DOCX extraction, embedding generation, and multi-step LLM calls are high-latency I/O and Python-ecosystem tasks (`LangGraph`, `pypdf`, `scikit-learn`). Isolating them inside FastAPI (`ai-service/`) prevents event-loop congestion on low-latency transactional endpoints (`auth`, `dashboard/metrics`, `jobs`, `CSV/JSON exports`) in Express (`backend-node/`).
2. **Independent Scaling & Failover:** In production, `ai-service` can scale horizontally behind a queue or higher-timeout ingress independently of the Node API gateway.
3. **Strict Contracts:** Both services enforce identical `{ "error": string, "code": string, "retryable": boolean }` error envelopes (`backend-node/src/middleware/errorHandler.ts` and `ai-service/app/errors.py`).

### Why PostgreSQL + `pgvector` Over Dedicated Vector Databases?
* Storing relational candidate records (`jobs`, `candidates`, `shortlist_invites`) alongside `1536`-dimensional HR policy embeddings (`policy_documents`, `policy_chunks`) inside **PostgreSQL 16 (`pgvector`)** eliminates cross-datastore synchronization bugs, supports transactional cascading deletes (`ON DELETE CASCADE`), and leverages an **HNSW cosine index** (`USING hnsw (embedding vector_cosine_ops)`) with zero extra infrastructure containers.

---

## 3. LangGraph ATS Screening Pipeline (`ai-service/app/graphs/ats_graph.py`)

Rather than single-prompt LLM scoring or unguarded autonomous loops, HireOS models resume screening as a bounded, deterministic `StateGraph` executed with `recursion_limit=10`:

```mermaid
flowchart TD
    Start(["START"]) --> Parse["parse_resume_node\n(Bias Scrub + Injection Guard + Profile Extraction)"]
    Parse --> Route{"route_after_parse\nis_valid_resume?"}
    Route -->|"False (Invoice / Non-CV)"| Reject["reject_invalid_document_node\n(fit_score = 0, status = Rejected)"]
    Route -->|"True"| Score["score_ats_fit_node\n(Skill Alias Taxonomy + TF-IDF + LLM Rubric)"]
    Score --> Gaps["generate_gap_and_questions_node\n(Strengths, Gaps, 5 Questions, Invite Draft if >= 75)"]
    Reject --> EndNode(["END"])
    Gaps --> EndNode
```

### Node Responsibilities
1. **`parse_resume_node`:** Detects prompt-injection payloads (`detect_prompt_injection`), redacts protected demographic identifiers (`strip_demographic_signals`), evaluates ATS parsability checks (`evaluate_ats_formatting`), and extracts a Pydantic v2 `ParsedResumeProfile`.
2. **`route_after_parse`:** Conditional edge short-circuiting non-resume documents (invoices, recipes, spam) straight to `reject_invalid_document_node`, avoiding wasted downstream LLM token calls.
3. **`score_ats_fit_node`:** Combines deterministic skill canonicalization (`ai-service/app/services/skills.py` — mapping aliases such as `postgres` → `PostgreSQL`, `ts` → `TypeScript`, and partial-credit relationships) with structured LLM evaluation (`AtsScoreEvaluation`).
4. **`generate_gap_and_questions_node`:** Produces structured strengths, skill gaps, **5 tailored interview questions** (`Technical`, `Behavioral`, `Architecture`, `Systems`), and—when `fit_score >= 75`—auto-tags the candidate `Shortlisted` (`auto_shortlisted=True`) with a ready-to-send interview invitation draft.

---

## 4. Multi-LLM Router & Embedding Resilience

Implemented in [`ai-service/app/llm/router.py`](../ai-service/app/llm/router.py) and [`ai-service/app/rag/embeddings.py`](../ai-service/app/rag/embeddings.py):

* **Primary Provider:** OpenAI (`gpt-4o-mini` for structured output & LCEL text generation; `text-embedding-3-small` for `1536`-dim embeddings) configured with `temperature=0`, request timeouts, and `max_retries=2`.
* **Silent Fallback:** If OpenAI raises a timeout, rate-limit (`429`), or upstream connection error, the router transparently retries on Google Gemini (`gemini-2.5-flash` / `models/gemini-embedding-001` configured with `output_dimensionality=1536` to stay schema-compatible with `vector(1536)`).
* **Explicit Error Propagation:** If all configured providers fail (and `DEMO_MODE=false`), the API returns HTTP `504` (`LLM_TIMEOUT`) or `502` (`LLM_UPSTREAM_ERROR`) with `retryable: true` rather than silently fabricating data.

---

## 5. RAG HR Policy Copilot Pipeline (`ai-service/app/rag/`)

1. **Ingestion (`ingest.py`):** Validates `.pdf` / `.docx` files (`<= 10 MB`, magic-byte check), extracts text per page, splits with `RecursiveCharacterTextSplitter(chunk_size=900, chunk_overlap=150)`, preserves `(filename, page_number, chunk_index)` metadata, generates `1536`-dim embeddings, and persists rows atomically into `policy_documents` and `policy_chunks`.
2. **Hybrid Retrieval (`retriever.py`):** Embeds the user's question, executes `pgvector` cosine similarity ranking (`1 - (embedding <=> :qvec)`), applies a bounded lexical keyword overlap boost (`_lexical_overlap_boost`), and filters weak matches below threshold.
3. **Citation-Grounded Synthesis:** Invokes a modern LCEL pipeline (`ChatPromptTemplate | llm | StrOutputParser`) with strict instructions to cite every claim inline as `[Filename, Page X]` or respond verbatim with `"I could not find this information in the uploaded HR policy documents."`.
