import crypto from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import type { QueryExecutor } from "../src/db/pool.js";
import { signAuthToken } from "../src/middleware/auth.js";
import type { CandidateRecord, JobRecord } from "../src/types/index.js";

function createPipelineDb(): QueryExecutor {
  const jobs: JobRecord[] = [
    {
      id: "11111111-1111-1111-1111-111111111111",
      title: "Senior AI Systems Engineer",
      department: "Applied AI",
      location: "Remote",
      description: "Build LangGraph agents and pgvector RAG systems.",
      required_skills: ["Python", "LangGraph", "PostgreSQL"],
      nice_to_have_skills: ["Next.js"],
      min_years_experience: 4,
      status: "active",
      created_by: null,
      company_id: null,
      company_name: null,
      created_at: new Date().toISOString(),
    },
  ];
  const candidates: CandidateRecord[] = [
    {
      id: "22222222-2222-2222-2222-222222222222",
      job_id: jobs[0].id,
      full_name: "Aria Patel",
      email: "aria@example.com",
      role_title: "Senior AI Systems Engineer",
      resume_filename: "aria.pdf",
      fit_score: 88,
      status: "Shortlisted",
      matched_skills: ["Python", "LangGraph", "PostgreSQL"],
      partial_skills: [],
      missing_skills: [],
      ats_formatting_checks: [],
      interview_questions: [],
      strengths: ["Strong LangGraph production systems"],
      gaps: [],
      summary: "Top match",
      bias_audit_passed: true,
      llm_provider_used: "openai",
      draft_invite_subject: "Interview Invitation",
      draft_invite_body: "We'd love to chat.",
      invite_sent: false,
      created_at: new Date().toISOString(),
    },
  ];

  return {
    async query(sql: string, params: unknown[] = []) {
      const normalized = sql.replace(/\s+/g, " ").trim().toLowerCase();

      if (normalized.includes("from jobs where status = 'active'")) {
        return {
          rows: [{ count: String(jobs.filter((j) => j.status === "active").length) }],
          rowCount: 1,
        } as never;
      }
      if (normalized.includes("count(*)::text as total") && normalized.includes("from candidates")) {
        const shortlisted = candidates.filter((c) => c.status === "Shortlisted").length;
        const avg = Math.round(
          candidates.reduce((sum, c) => sum + c.fit_score, 0) / candidates.length,
        );
        return {
          rows: [
            {
              total: String(candidates.length),
              shortlisted: String(shortlisted),
              avg_score: String(avg),
            },
          ],
          rowCount: 1,
        } as never;
      }
      if (normalized.includes("from policy_documents")) {
        return { rows: [{ count: "2" }], rowCount: 1 } as never;
      }
      if (normalized.startsWith("select id, title, department")) {
        return { rows: jobs, rowCount: jobs.length } as never;
      }
      if (normalized.startsWith("insert into jobs")) {
        const job: JobRecord = {
          id: crypto.randomUUID(),
          title: String(params[0]),
          department: String(params[1]),
          location: String(params[2]),
          description: String(params[3]),
          required_skills: JSON.parse(String(params[4])),
          nice_to_have_skills: JSON.parse(String(params[5])),
          min_years_experience: Number(params[6]),
          status: "active",
          created_by: params[7] ? String(params[7]) : null,
          company_id: params[8] ? String(params[8]) : null,
          company_name: null,
          created_at: new Date().toISOString(),
        };
        jobs.push(job);
        return { rows: [job], rowCount: 1 } as never;
      }
      if (normalized.includes("from candidates") && normalized.includes("order by fit_score")) {
        const statusFilter = params[0] ? String(params[0]) : null;
        const rows = statusFilter
          ? candidates.filter((c) => c.status === statusFilter)
          : candidates;
        return { rows, rowCount: rows.length } as never;
      }
      if (normalized.startsWith("update candidates set status")) {
        const nextStatus = params[0] as CandidateRecord["status"];
        const id = String(params[1]);
        const target = candidates.find((c) => c.id === id);
        if (!target) return { rows: [], rowCount: 0 } as never;
        target.status = nextStatus;
        return { rows: [target], rowCount: 1 } as never;
      }
      return { rows: [], rowCount: 0 } as never;
    },
  };
}

describe("HireOS Dashboard, Jobs & Candidate Pipeline API", () => {
  const recruiterToken = signAuthToken({
    sub: "rec-1",
    email: "recruiter@hireos.io",
    fullName: "Elena Vance",
    role: "recruiter",
  });
  const employeeToken = signAuthToken({
    sub: "emp-1",
    email: "employee@hireos.io",
    fullName: "Marcus Chen",
    role: "employee",
  });

  it("returns recruiter KPI metrics and restricts employee access with 403", async () => {
    const app = createApp(createPipelineDb());

    const forbidden = await request(app)
      .get("/api/dashboard/metrics")
      .set("Authorization", `Bearer ${employeeToken}`);
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.code).toBe("FORBIDDEN_ROLE");

    const metrics = await request(app)
      .get("/api/dashboard/metrics")
      .set("Authorization", `Bearer ${recruiterToken}`);
    expect(metrics.status).toBe(200);
    expect(metrics.body).toEqual({
      activeRoles: 1,
      resumesScreened: 1,
      shortlistedCount: 1,
      indexedPolicies: 2,
      avgFitScore: 88,
    });
  });

  it("creates jobs and filters/updates candidate statuses", async () => {
    const app = createApp(createPipelineDb());

    const createRes = await request(app)
      .post("/api/jobs")
      .set("Authorization", `Bearer ${recruiterToken}`)
      .send({
        title: "Staff Frontend Engineer",
        department: "Product",
        location: "San Francisco",
        description: "Build pure-white minimalist SaaS interfaces in Next.js and TypeScript.",
        required_skills: ["Next.js", "TypeScript", "Tailwind CSS"],
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.job.title).toBe("Staff Frontend Engineer");

    const listCandidates = await request(app)
      .get("/api/candidates?status=Shortlisted")
      .set("Authorization", `Bearer ${recruiterToken}`);
    expect(listCandidates.status).toBe(200);
    expect(listCandidates.body.candidates).toHaveLength(1);

    const patchRes = await request(app)
      .patch("/api/candidates/22222222-2222-2222-2222-222222222222/status")
      .set("Authorization", `Bearer ${recruiterToken}`)
      .send({ status: "Review" });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.candidate.status).toBe("Review");
  });
});
