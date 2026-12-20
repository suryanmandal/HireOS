import bcrypt from "bcryptjs";
import { Pool, type QueryResult, type QueryResultRow } from "pg";
import { config } from "../config.js";

export interface QueryExecutor {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<T>>;
}

export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: 15,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

export async function ensureSchemaAndSeed(db: QueryExecutor = pool): Promise<void> {
  await db.query(`CREATE EXTENSION IF NOT EXISTS vector;`);
  await db.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto;`);

  await db.query(`
    CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      email VARCHAR(255) NOT NULL UNIQUE,
      password_hash VARCHAR(255) NOT NULL,
      full_name VARCHAR(255) NOT NULL,
      role VARCHAR(32) NOT NULL CONSTRAINT users_role_check CHECK (role IN ('recruiter', 'employee', 'candidate')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // Idempotent migration for databases created before the 'candidate' role:
  // CREATE TABLE IF NOT EXISTS above is a no-op there, so the old two-role
  // CHECK would still reject candidate inserts. The original inline CHECK
  // was auto-named users_role_check by PostgreSQL (fresh tables now name it
  // explicitly), so drop-and-recreate under that name is safe to repeat on
  // every startup. Mirrors db/migrations/001_candidate_role.sql.
  await db.query(`
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
  `);
  await db.query(`
    ALTER TABLE users
      ADD CONSTRAINT users_role_check
      CHECK (role IN ('recruiter', 'employee', 'candidate'));
  `);

  // Full-product tables (migration 002). Companies come before jobs so a
  // fresh jobs table can reference them; every statement here is
  // IF NOT EXISTS / ADD COLUMN IF NOT EXISTS so existing databases upgrade
  // in place without touching data. Mirrors db/init.sql and
  // db/migrations/002_full_product.sql.
  await db.query(`
    CREATE TABLE IF NOT EXISTS companies (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name VARCHAR(255) NOT NULL,
      owner_id UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS company_members (
      company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role VARCHAR(32) NOT NULL DEFAULT 'member'
        CHECK (role IN ('owner', 'admin', 'member')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (company_id, user_id)
    );
  `);

  await db.query(`
    CREATE INDEX IF NOT EXISTS idx_company_members_user_id
      ON company_members(user_id);
  `);

  await db.query(`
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
      company_id UUID REFERENCES companies(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // Jobs tables created before companies existed need the (nullable)
  // column added; pre-company jobs keep company_id NULL and keep working.
  await db.query(`
    ALTER TABLE jobs
      ADD COLUMN IF NOT EXISTS company_id UUID
        REFERENCES companies(id) ON DELETE SET NULL;
  `);

  await db.query(`
    CREATE INDEX IF NOT EXISTS idx_jobs_company_id ON jobs(company_id);
  `);

  await db.query(`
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
  `);

  await db.query(`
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
  `);

  await db.query(`
    CREATE INDEX IF NOT EXISTS idx_candidate_analyses_candidate_id
      ON candidate_analyses(candidate_id, created_at DESC);
  `);

  await db.query(`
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
  `);

  await db.query(`
    CREATE INDEX IF NOT EXISTS idx_applications_candidate_id
      ON applications(candidate_id, created_at DESC);
  `);

  await db.query(`
    CREATE INDEX IF NOT EXISTS idx_applications_job_stage
      ON applications(job_id, stage);
  `);

  await db.query(`
    CREATE INDEX IF NOT EXISTS idx_applications_job_fit_score
      ON applications(job_fit_score DESC NULLS LAST, created_at);
  `);

  await db.query(`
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
  `);

  await db.query(`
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
  `);

  await db.query(`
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
  `);

  if (!config.seedDemoData) {
    return;
  }

  // Idempotent seed for demo Recruiter, Employee, and Candidate accounts.
  // Only runs when SEED_DEMO_DATA is enabled (checked above); keep it off
  // in production so these well-known demo credentials are never created.
  const existingUsers = await db.query<{ count: string }>(
    "SELECT COUNT(*)::text AS count FROM users",
  );
  if (Number(existingUsers.rows[0]?.count ?? 0) === 0) {
    const recruiterHash = await bcrypt.hash("Recruiter123!", 10);
    const employeeHash = await bcrypt.hash("Employee123!", 10);
    const candidateHash = await bcrypt.hash("Candidate123!", 10);

    const recruiterRes = await db.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, full_name, role)
       VALUES ($1, $2, $3, 'recruiter')
       ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name
       RETURNING id`,
      ["recruiter@hireos.io", recruiterHash, "Elena Vance"],
    );
    await db.query(
      `INSERT INTO users (email, password_hash, full_name, role)
       VALUES ($1, $2, $3, 'employee')
       ON CONFLICT (email) DO NOTHING`,
      ["employee@hireos.io", employeeHash, "Marcus Chen"],
    );
    await db.query(
      `INSERT INTO users (email, password_hash, full_name, role)
       VALUES ($1, $2, $3, 'candidate')
       ON CONFLICT (email) DO NOTHING`,
      ["candidate@hireos.io", candidateHash, "Priya Nair"],
    );

    const recruiterId = recruiterRes.rows[0]?.id ?? null;

    const existingJobs = await db.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM jobs",
    );
    if (Number(existingJobs.rows[0]?.count ?? 0) === 0) {
      // Seeded jobs belong to a demo company owned by the seeded recruiter,
      // so the company-scoped recruiter pipeline works out of the box.
      let seedCompanyId: string | null = null;
      if (recruiterId) {
        const companyRes = await db.query<{ id: string }>(
          `WITH company AS (
             INSERT INTO companies (name, owner_id) VALUES ($1, $2)
             RETURNING id
           ), member AS (
             INSERT INTO company_members (company_id, user_id, role)
             SELECT id, $2, 'owner' FROM company
           )
           SELECT id FROM company`,
          ["HireOS", recruiterId],
        );
        seedCompanyId = companyRes.rows[0]?.id ?? null;
      }

      const job1 = await db.query<{ id: string }>(
        `INSERT INTO jobs (title, department, location, description, required_skills, nice_to_have_skills, min_years_experience, status, created_by, company_id)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, 'active', $8, $9)
         RETURNING id`,
        [
          "Senior AI Systems Engineer",
          "Applied AI",
          "San Francisco / Hybrid",
          "Build multi-agent LangGraph workflows, production FastAPI microservices, and PostgreSQL pgvector RAG pipelines with TypeScript/Next.js interfaces.",
          JSON.stringify(["Python", "FastAPI", "LangGraph", "PostgreSQL", "TypeScript", "RAG"]),
          JSON.stringify(["Next.js", "Docker", "Kubernetes"]),
          4,
          recruiterId,
          seedCompanyId,
        ],
      );
      await db.query(
        `INSERT INTO jobs (title, department, location, description, required_skills, nice_to_have_skills, min_years_experience, status, created_by, company_id)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, 'active', $8, $9)`,
        [
          "Staff Full-Stack Engineer",
          "Platform",
          "Remote",
          "Lead minimalist React/Next.js product interfaces and Node.js APIs with strong PostgreSQL schema design and CI/CD reliability.",
          JSON.stringify(["TypeScript", "React", "Next.js", "Node.js", "PostgreSQL"]),
          JSON.stringify(["Docker", "Observability", "CI/CD"]),
          5,
          recruiterId,
          seedCompanyId,
        ],
      );
      await db.query(
        `INSERT INTO jobs (title, department, location, description, required_skills, nice_to_have_skills, min_years_experience, status, created_by, company_id)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, 'active', $8, $9)`,
        [
          "People Operations Partner",
          "Human Resources",
          "New York",
          "Own onboarding policies, employee handbook governance, compliance audits, and HR knowledge base curation.",
          JSON.stringify(["Compliance", "Stakeholder Management", "Agile"]),
          JSON.stringify(["Data Analysis"]),
          3,
          recruiterId,
          seedCompanyId,
        ],
      );

      await db.query(
        `INSERT INTO jobs (title, department, location, description, required_skills, nice_to_have_skills, min_years_experience, status, created_by, company_id)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, 'active', $8, $9)`,
        [
          "Product Manager",
          "Product",
          "Remote",
          "Own product strategy and roadmapping, run user research and A/B testing, and partner with engineering and design using product analytics to prioritise outcomes.",
          JSON.stringify(["Product Management", "Product Strategy", "Roadmapping", "User Research", "A/B Testing"]),
          JSON.stringify(["Product Analytics", "Stakeholder Management", "Data Analysis"]),
          3,
          recruiterId,
          seedCompanyId,
        ],
      );
      await db.query(
        `INSERT INTO jobs (title, department, location, description, required_skills, nice_to_have_skills, min_years_experience, status, created_by, company_id)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, 'active', $8, $9)`,
        [
          "Product Designer",
          "Design",
          "Hybrid",
          "Design intuitive UX and UI flows in Figma, run usability testing and UX research, and maintain a consistent design system with product and engineering.",
          JSON.stringify(["UX Design", "UI Design", "Figma", "UX Research"]),
          JSON.stringify(["User Research", "Product Analytics"]),
          2,
          recruiterId,
          seedCompanyId,
        ],
      );

      const job1Id = job1.rows[0]?.id ?? null;
      await db.query(
        `INSERT INTO candidates (
          job_id, full_name, email, role_title, resume_filename, fit_score, status,
          matched_skills, partial_skills, missing_skills, ats_formatting_checks,
          interview_questions, strengths, gaps, summary, bias_audit_passed,
          llm_provider_used, draft_invite_subject, draft_invite_body
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7,
          $8::jsonb, $9::jsonb, $10::jsonb, $11::jsonb,
          $12::jsonb, $13::jsonb, $14::jsonb, $15, true,
          $16, $17, $18
        )`,
        [
          job1Id,
          "Aria Patel",
          "aria.patel@example.com",
          "Senior AI Systems Engineer",
          "aria_patel_resume.pdf",
          88,
          "Shortlisted",
          JSON.stringify(["Python", "FastAPI", "LangGraph", "PostgreSQL", "RAG"]),
          JSON.stringify(["TypeScript"]),
          JSON.stringify(["Kubernetes"]),
          JSON.stringify([
            { check: "Single-column parseable text", passed: true, detail: "Clean section headers and extractable text layer." },
            { check: "Quantified experience timeline", passed: true, detail: "6 years of verifiable engineering delivery." },
            { check: "Contact metadata detected", passed: true, detail: "Valid email and repository references extracted." },
          ]),
          JSON.stringify([
            { question: "How do you prevent infinite loops and stale state in cyclic LangGraph workflows?", category: "Technical", target_skill: "LangGraph" },
            { question: "Walk us through indexing and tuning HNSW cosine search in pgvector for 1M+ chunks.", category: "Architecture", target_skill: "PostgreSQL" },
            { question: "How have you structured OpenAI-to-Gemini silent fallback under 429 rate limits?", category: "Resilience", target_skill: "RAG" },
            { question: "Describe a production FastAPI latency bottleneck you profiled and resolved.", category: "Systems", target_skill: "FastAPI" },
            { question: "How do you partner with frontend engineers on strict TypeScript API contracts?", category: "Collaboration", target_skill: "TypeScript" },
          ]),
          JSON.stringify(["Deep production experience with LangGraph StateGraph and pgvector RAG", "Strong Python & FastAPI backend throughput optimization"]),
          JSON.stringify(["Limited hands-on Kubernetes cluster administration"]),
          "Strong technical alignment across core AI orchestration and pgvector persistence; recommended for immediate technical loop.",
          "openai",
          "Interview Invitation: Senior AI Systems Engineer at HireOS",
          "Hi Aria,\n\nWe reviewed your background for the Senior AI Systems Engineer role and were especially impressed by your work across Python, FastAPI, LangGraph, and pgvector RAG pipelines. We would love to schedule a 45-minute technical architecture conversation this week.\n\nBest regards,\nHireOS Talent Team",
        ],
      );

      await db.query(
        `INSERT INTO candidates (
          job_id, full_name, email, role_title, resume_filename, fit_score, status,
          matched_skills, partial_skills, missing_skills, ats_formatting_checks,
          interview_questions, strengths, gaps, summary, bias_audit_passed, llm_provider_used
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7,
          $8::jsonb, $9::jsonb, $10::jsonb, $11::jsonb,
          $12::jsonb, $13::jsonb, $14::jsonb, $15, true, $16
        )`,
        [
          job1Id,
          "David Kim",
          "david.kim@example.com",
          "Senior AI Systems Engineer",
          "david_kim_cv.pdf",
          64,
          "Review",
          JSON.stringify(["Python", "PostgreSQL", "TypeScript"]),
          JSON.stringify(["LangChain"]),
          JSON.stringify(["LangGraph", "FastAPI", "RAG"]),
          JSON.stringify([
            { check: "Single-column parseable text", passed: true, detail: "Text layer extracted cleanly." },
            { check: "Quantified experience timeline", passed: true, detail: "3.5 years backend engineering." },
          ]),
          JSON.stringify([
            { question: "How would you design a stateful multi-step agent using LangGraph?", category: "Technical", target_skill: "LangGraph" },
            { question: "Compare Django/Flask concurrency patterns against async FastAPI.", category: "Systems", target_skill: "FastAPI" },
            { question: "How do you prevent hallucinations in enterprise RAG pipelines?", category: "AI Safety", target_skill: "RAG" },
            { question: "Explain how you optimize SQL queries and composite indexes in PostgreSQL.", category: "Data", target_skill: "PostgreSQL" },
            { question: "Tell us about a time you learned an unfamiliar stack rapidly under deadline.", category: "Behavioral", target_skill: "Adaptability" },
          ]),
          JSON.stringify(["Solid PostgreSQL and TypeScript full-stack fundamentals"]),
          JSON.stringify(["Missing direct LangGraph and production FastAPI experience"]),
          "Moderate match with strong software fundamentals but requires ramp-up on LangGraph and RAG retrieval pipelines.",
          "openai",
        ],
      );
    }
  }
}
