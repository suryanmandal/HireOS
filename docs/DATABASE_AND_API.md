# HireOS — Database Schema & API Contracts

All relational entities and `pgvector` embeddings live inside a single PostgreSQL 16 database initialized by [`db/init.sql`](../db/init.sql).

---

## 1. Entity-Relationship Schema

```mermaid
erDiagram
    users ||--o{ jobs : "creates (created_by)"
    jobs ||--o{ candidates : "evaluates (job_id)"
    jobs ||--o{ shortlist_invites : "targets (job_id)"
    candidates ||--o{ shortlist_invites : "receives (candidate_id)"
    policy_documents ||--|{ policy_chunks : "splits into (document_id)"

    users {
        uuid id PK
        varchar email UK
        varchar password_hash
        varchar full_name
        varchar role "recruiter | employee"
        timestamptz created_at
    }

    jobs {
        uuid id PK
        varchar title
        varchar department
        varchar location
        text description
        jsonb required_skills
        jsonb nice_to_have_skills
        float min_years_experience
        varchar status "active | paused | closed"
        uuid created_by FK
    }

    candidates {
        uuid id PK
        uuid job_id FK
        varchar full_name
        varchar email
        varchar role_title
        varchar resume_filename
        int fit_score "0..100"
        varchar status "Screened | Shortlisted | Review | Rejected"
        jsonb matched_skills
        jsonb partial_skills
        jsonb missing_skills
        jsonb ats_formatting_checks
        jsonb interview_questions
        boolean bias_audit_passed
        varchar llm_provider_used
        boolean invite_sent
    }

    policy_documents {
        uuid id PK
        varchar filename
        int file_size_bytes
        int page_count
        int chunk_count
        varchar embedding_model
        varchar uploaded_by
        timestamptz uploaded_at
    }

    policy_chunks {
        uuid id PK
        uuid document_id FK
        varchar filename
        int page_number
        int chunk_index
        text content
        vector_1536 embedding "HNSW vector_cosine_ops"
        jsonb metadata
    }

    shortlist_invites {
        uuid id PK
        uuid candidate_id FK
        uuid job_id FK
        varchar recipient_email
        varchar subject
        text body
        varchar status "draft | sent"
    }
```

### Indexing Strategy
* **`idx_policy_chunks_embedding_hnsw`:** `USING hnsw (embedding vector_cosine_ops)` enables sub-linear approximate nearest-neighbor cosine queries across `1536`-dimensional policy chunks.
* **`idx_candidates_fit_score` / `idx_candidates_status` / `idx_candidates_job_id`:** Accelerates ranked shortlist queries (`ORDER BY fit_score DESC, created_at DESC`) and dashboard KPI filtered counts.

---

## 2. Standardized Error Contract

Every Express (`backend-node`) and FastAPI (`ai-service`) endpoint returns a uniform error payload:

```json
{
  "error": "Human-readable diagnostic summary",
  "code": "MACHINE_READABLE_CODE",
  "retryable": false
}
```

| HTTP Status | Typical Code(s) | Meaning |
| :--- | :--- | :--- |
| `400` | `UNSUPPORTED_FILE_TYPE`, `FILE_TOO_LARGE`, `EMPTY_FILE`, `MISSING_RESUME` | Client upload violated size (`> 10 MB`) or type (`.pdf`/`.docx`) constraints |
| `401` | `UNAUTHORIZED`, `INVALID_TOKEN`, `INVALID_CREDENTIALS` | Missing/expired Bearer JWT or invalid login password |
| `403` | `FORBIDDEN_ROLE`, `GUEST_DISABLED` | Role mismatch (e.g., `employee` calling recruiter endpoints) or disabled guest mode |
| `404` | `JOB_NOT_FOUND`, `CANDIDATE_NOT_FOUND`, `DOCUMENT_NOT_FOUND` | Missing resource UUID |
| `409` | `EMAIL_ALREADY_EXISTS` | Duplicate registration email |
| `422` | `VALIDATION_ERROR`, `INVALID_PDF_HEADER`, `NO_EXTRACTABLE_TEXT` | Pydantic/Zod validation failure or corrupt/scanned PDF |
| `502` | `LLM_UPSTREAM_ERROR`, `PGVECTOR_QUERY_ERROR` | Both primary & fallback LLM providers failed (`retryable: true`) |
| `504` | `LLM_TIMEOUT`, `EMBEDDING_TIMEOUT` | Upstream provider timed out after retries (`retryable: true`) |

---

## 3. Core Screening & RAG Payloads

### `POST /api/v1/ats/screen` (FastAPI)
Accepts `multipart/form-data` (`job_description`, `job_title`, optional `job_id`, `file` PDF/DOCX or `resume_text`) and returns:
* `fit_score` (`0–100`), `status` (`Shortlisted` automatically when `fit_score >= 75`), `auto_shortlisted`
* `matched_skills`, `partial_skills`, `missing_skills`, `ats_formatting_checks`
* `strengths`, `gaps`, `summary`, `interview_questions` (5 structured objects with `question`, `category`, `target_skill`)
* `draft_invite_subject`, `draft_invite_body`, `bias_audit_passed`, `llm_provider_used`, `warnings`

### `POST /api/v1/rag/query` (FastAPI)
Accepts `{ "question": string, "top_k": 5, "document_id": uuid | null }` and returns:
* `answer`: Citation-annotated response (`[Filename, Page X]`) or strict zero-hallucination fallback string
* `grounded`: boolean indicating whether verifiable context supported the answer
* `citations`: array of `{ filename, page_number, chunk_index, excerpt, similarity }`
* `llm_provider_used`: active model identifier (`openai:gpt-4o-mini` or `gemini-fallback:gemini-2.5-flash`)
