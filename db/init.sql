-- HireOS PostgreSQL + pgvector Schema Initialization
-- Ensures vector extension and core relational + vector tables exist.

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    full_name VARCHAR(255) NOT NULL,
    role VARCHAR(32) NOT NULL CONSTRAINT users_role_check CHECK (role IN ('recruiter', 'employee', 'candidate')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS companies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    owner_id UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS company_members (
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role VARCHAR(32) NOT NULL DEFAULT 'member'
        CHECK (role IN ('owner', 'admin', 'member')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (company_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_company_members_user_id
    ON company_members(user_id);

CREATE TABLE IF NOT EXISTS jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title VARCHAR(255) NOT NULL,
    department VARCHAR(120) NOT NULL DEFAULT 'Engineering',
    location VARCHAR(120) NOT NULL DEFAULT 'Remote',
    description TEXT NOT NULL,
    required_skills JSONB NOT NULL DEFAULT '[]'::jsonb,
    nice_to_have_skills JSONB NOT NULL DEFAULT '[]'::jsonb,
    min_years_experience DOUBLE PRECISION NOT NULL DEFAULT 0,
    status VARCHAR(32) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'closed')),
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    -- Nullable: jobs created before companies existed (or without a
    -- company) stay valid; recruiter application access is scoped through
    -- company membership, so company-less jobs simply have no pipeline.
    company_id UUID REFERENCES companies(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- For databases whose jobs table predates companies, CREATE TABLE above is
-- a no-op, so add the column explicitly. Idempotent; mirrors
-- db/migrations/002_full_product.sql and backend ensureSchemaAndSeed.
ALTER TABLE jobs
    ADD COLUMN IF NOT EXISTS company_id UUID
        REFERENCES companies(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_jobs_company_id ON jobs(company_id);

CREATE TABLE IF NOT EXISTS candidates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id UUID REFERENCES jobs(id) ON DELETE SET NULL,
    full_name VARCHAR(255) NOT NULL,
    email VARCHAR(255),
    role_title VARCHAR(255) NOT NULL DEFAULT 'General Application',
    resume_filename VARCHAR(255) NOT NULL,
    resume_text TEXT NOT NULL DEFAULT '',
    fit_score INTEGER NOT NULL CHECK (fit_score >= 0 AND fit_score <= 100),
    status VARCHAR(32) NOT NULL DEFAULT 'Screened' CHECK (status IN ('Screened', 'Shortlisted', 'Review', 'Rejected')),
    matched_skills JSONB NOT NULL DEFAULT '[]'::jsonb,
    partial_skills JSONB NOT NULL DEFAULT '[]'::jsonb,
    missing_skills JSONB NOT NULL DEFAULT '[]'::jsonb,
    ats_formatting_checks JSONB NOT NULL DEFAULT '[]'::jsonb,
    interview_questions JSONB NOT NULL DEFAULT '[]'::jsonb,
    strengths JSONB NOT NULL DEFAULT '[]'::jsonb,
    gaps JSONB NOT NULL DEFAULT '[]'::jsonb,
    summary TEXT NOT NULL DEFAULT '',
    bias_audit_passed BOOLEAN NOT NULL DEFAULT TRUE,
    llm_provider_used VARCHAR(64) NOT NULL DEFAULT 'openai',
    draft_invite_subject VARCHAR(500),
    draft_invite_body TEXT,
    invite_sent BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_candidates_job_id ON candidates(job_id);
CREATE INDEX IF NOT EXISTS idx_candidates_fit_score ON candidates(fit_score DESC);
CREATE INDEX IF NOT EXISTS idx_candidates_status ON candidates(status);

-- Candidate-owned resume analyses (saved ATS / job-fit results). Rows are
-- only ever readable by the candidate who created them; deleting the user
-- cascades so no resume text outlives the account.
CREATE TABLE IF NOT EXISTS candidate_analyses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    candidate_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    resume_filename VARCHAR(255) NOT NULL,
    resume_text TEXT NOT NULL DEFAULT '',
    target_role VARCHAR(255),
    job_description TEXT,
    resume_health_score INTEGER NOT NULL
        CHECK (resume_health_score >= 0 AND resume_health_score <= 100),
    job_fit_score INTEGER
        CHECK (job_fit_score IS NULL OR (job_fit_score >= 0 AND job_fit_score <= 100)),
    analysis JSONB NOT NULL DEFAULT '{}'::jsonb,
    consent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_candidate_analyses_candidate_id
    ON candidate_analyses(candidate_id, created_at DESC);

-- Candidate applications to jobs. One application per candidate per job;
-- withdrawing deletes the row, which also frees the candidate to re-apply.
-- analysis_id is nullable and SET NULL on analysis deletion so removing a
-- saved analysis never destroys a submitted application.
CREATE TABLE IF NOT EXISTS applications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    candidate_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    analysis_id UUID REFERENCES candidate_analyses(id) ON DELETE SET NULL,
    resume_filename VARCHAR(255) NOT NULL,
    resume_text TEXT NOT NULL DEFAULT '',
    resume_health_score INTEGER
        CHECK (resume_health_score IS NULL OR (resume_health_score >= 0 AND resume_health_score <= 100)),
    job_fit_score INTEGER
        CHECK (job_fit_score IS NULL OR (job_fit_score >= 0 AND job_fit_score <= 100)),
    analysis JSONB NOT NULL DEFAULT '{}'::jsonb,
    cover_note TEXT,
    stage VARCHAR(32) NOT NULL DEFAULT 'Applied'
        CONSTRAINT applications_stage_check
        CHECK (stage IN ('Applied', 'Screening', 'Shortlisted', 'Interview',
                         'Rejected', 'Hired', 'Withdrawn')),
    recruiter_notes TEXT NOT NULL DEFAULT '',
    consent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT applications_candidate_job_unique UNIQUE (candidate_id, job_id)
);

CREATE INDEX IF NOT EXISTS idx_applications_candidate_id
    ON applications(candidate_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_applications_job_stage
    ON applications(job_id, stage);
CREATE INDEX IF NOT EXISTS idx_applications_job_fit_score
    ON applications(job_fit_score DESC NULLS LAST, created_at);

CREATE TABLE IF NOT EXISTS policy_documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    filename VARCHAR(255) NOT NULL,
    file_size_bytes INTEGER NOT NULL DEFAULT 0,
    page_count INTEGER NOT NULL DEFAULT 1,
    chunk_count INTEGER NOT NULL DEFAULT 0,
    embedding_model VARCHAR(120) NOT NULL DEFAULT 'text-embedding-3-small',
    uploaded_by VARCHAR(255),
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS policy_chunks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id UUID NOT NULL REFERENCES policy_documents(id) ON DELETE CASCADE,
    filename VARCHAR(255) NOT NULL,
    page_number INTEGER NOT NULL DEFAULT 1,
    chunk_index INTEGER NOT NULL DEFAULT 0,
    content TEXT NOT NULL,
    embedding vector(1536) NOT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_policy_chunks_document_id ON policy_chunks(document_id);
CREATE INDEX IF NOT EXISTS idx_policy_chunks_embedding_hnsw
    ON policy_chunks USING hnsw (embedding vector_cosine_ops);

CREATE TABLE IF NOT EXISTS shortlist_invites (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    candidate_id UUID NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
    job_id UUID REFERENCES jobs(id) ON DELETE SET NULL,
    recipient_email VARCHAR(255),
    subject VARCHAR(500) NOT NULL,
    body TEXT NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
