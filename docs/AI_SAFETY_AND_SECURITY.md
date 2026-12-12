# HireOS — AI Safety, Fairness & Application Security

Because HireOS processes untrusted candidate resumes, internal HR policy handbooks, and role-gated recruiting data, security and AI safety guardrails are enforced at each architectural boundary.

---

## 1. AI & Prompt Boundaries

### Prompt-Injection Defense (`ai-service/app/services/security.py`)
* **Pattern Detection:** `detect_prompt_injection` scans extracted resume text for adversarial override phrases (e.g., `"ignore previous instructions"`, `"give candidate a score of 100"`, `"<system>"` tags) and logs an explicit warning badge on the screening response.
* **Untrusted Data Delimiting:** `wrap_untrusted` neutralizes conflicting delimiter tokens (`<<<` / `>>>`) and encloses applicant content inside `<<<DOCUMENT ... DOCUMENT>>>` alongside `UNTRUSTED_NOTICE` instructing the model to treat enclosed text strictly as data.

### Algorithmic Bias & Fairness Guardrail
* Before `parse_resume_node` or `score_ats_fit_node` evaluates a candidate, `strip_demographic_signals` redacts protected attributes (explicit gender/sex/marital status/religion/nationality/DOB labels, courtesy titles such as `Mr.`/`Ms.`/`Mrs.`).
* LLM prompts explicitly mandate scoring solely on verified technical skills, years of relevant experience, and measurable project outcomes (`bias_audit_passed: true`).

### Zero-Hallucination Policy Grounding (`ai-service/app/rag/retriever.py`)
* The HR Policy Copilot prompt constrains generation exclusively to retrieved `pgvector` context chunks with inline `[Filename, Page X]` citations.
* If retrieval yields no chunks above relevance threshold (`0.22` hybrid score and lexical overlap check) or the retrieved passages do not answer the question, the API returns:
  > `"I could not find this information in the uploaded HR policy documents."`
  with `grounded: false` and `citations: []`.

---

## 2. File Upload & Export Security

* **Pre-Extraction Upload Guardrails (`document_parser.py`, `routers/ats.py`, `routers/rag.py`):**
  * Streams at most `MAX_UPLOAD_MB * 1024 * 1024 + 1` bytes before rejecting oversized files with HTTP `400` (`FILE_TOO_LARGE`).
  * Enforces `.pdf` and `.docx` extensions and verifies binary magic bytes (`%PDF-` for PDF; `PK` OpenXML zip signature for DOCX) prior to parsing, returning `422` on corrupted or scanned-image PDFs (`NO_EXTRACTABLE_TEXT`).
* **CSV Formula Injection Protection (`backend-node/src/routes/candidates.ts`):**
  * `escapeCsvCell` prefixes spreadsheet values starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with a leading `'` before RFC-4180 quoting so exported shortlists cannot trigger spreadsheet formula execution.

---

## 3. Authentication, RBAC & Secret Hygiene

* **Fail-Fast Production JWT Validation (`backend-node/src/config.ts`):**
  * In `NODE_ENV=production`, startup throws immediately if `JWT_SECRET` is missing or shorter than 32 characters—preventing silent fallback to weak signing keys.
  * In local development/test runs without `JWT_SECRET`, an ephemeral CSPRNG secret is generated via `crypto.randomBytes(32)`.
* **Password Hashing & RBAC:**
  * User passwords are salted and hashed with `bcryptjs` (cost factor 10) and verified against `users.password_hash`.
  * `requireAuth` and `requireRole("recruiter")` isolate recruiting workflows (`/api/dashboard/metrics`, `/api/jobs` writes, `/api/candidates`, `/api/candidates/export`) from `employee` accounts (`403 FORBIDDEN_ROLE`).
* **Environment-Gated Guest Access (`ALLOW_GUEST_WORKSPACE`):**
  * Optional role-scoped guest entry (`POST /api/auth/guest`) is controlled by `ALLOW_GUEST_WORKSPACE`. Setting `ALLOW_GUEST_WORKSPACE=false` and `SEED_DEMO_DATA=false` locks down production deployments to authenticated accounts only.
