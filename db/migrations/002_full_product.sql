-- Migration 002: full-product tables (companies, candidate analyses,
-- applications) and jobs.company_id.
--
-- Idempotent: safe to run repeatedly, including against a database already
-- created from the current db/init.sql. The backend also applies this same
-- DDL at startup (ensureSchemaAndSeed in backend-node/src/db/pool.ts), so
-- running this file manually is optional for deployments that prefer
-- explicit migrations.
--
-- Existing data is untouched: jobs.company_id is nullable, so pre-company
-- jobs keep working; they simply have no company-scoped recruiter pipeline
-- until a recruiter creates new postings under a company.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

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

ALTER TABLE jobs
    ADD COLUMN IF NOT EXISTS company_id UUID
        REFERENCES companies(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_jobs_company_id ON jobs(company_id);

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
