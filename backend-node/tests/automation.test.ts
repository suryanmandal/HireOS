import crypto from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import type { QueryExecutor } from "../src/db/pool.js";
import { signAuthToken } from "../src/middleware/auth.js";
import type { CandidateRecord } from "../src/types/index.js";

function createAutomationDb(): QueryExecutor {
  const candidates: CandidateRecord[] = [
    {
      id: "aaaa1111-1111-1111-1111-111111111111",
      job_id: null,
      full_name: "Aria Patel",
      email: "aria@example.com",
      role_title: "Senior AI Systems Engineer",
      resume_filename: "aria.pdf",
      fit_score: 91,
      status: "Shortlisted",
      matched_skills: ["Python", "LangGraph", "PostgreSQL"],
      partial_skills: [],
      missing_skills: [],
      ats_formatting_checks: [],
      interview_questions: [],
      strengths: [],
      gaps: [],
      summary: "Strong technical alignment",
      bias_audit_passed: true,
      llm_provider_used: "openai",
      draft_invite_subject: null,
      draft_invite_body: null,
      invite_sent: false,
      created_at: new Date().toISOString(),
    },
    {
      id: "bbbb2222-2222-2222-2222-222222222222",
      job_id: null,
      full_name: "David Kim",
      email: "david@example.com",
      role_title: "Senior AI Systems Engineer",
      resume_filename: "david.pdf",
      fit_score: 62,
      status: "Review",
      matched_skills: ["Python"],
      partial_skills: ["SQL"],
      missing_skills: ["LangGraph"],
      ats_formatting_checks: [],
      interview_questions: [],
      strengths: [],
      gaps: [],
      summary: "Partial match",
      bias_audit_passed: true,
      llm_provider_used: "gemini-fallback",
      draft_invite_subject: null,
      draft_invite_body: null,
      invite_sent: false,
      created_at: new Date().toISOString(),
    },
  ];

  const invites: Array<Record<string, unknown>> = [];

  return {
    async query(sql: string, params: unknown[] = []) {
      const normalized = sql.replace(/\s+/g, " ").trim().toLowerCase();

      if (normalized.includes("from candidates") && normalized.includes("order by fit_score")) {
        const statusFilter = params[0] ? String(params[0]) : null;
        const rows = statusFilter
          ? candidates.filter((c) => c.status === statusFilter)
          : candidates;
        return { rows, rowCount: rows.length } as never;
      }
      if (normalized.includes("from candidates where id =")) {
        const id = String(params[0]);
        const rows = candidates.filter((c) => c.id === id);
        return { rows, rowCount: rows.length } as never;
      }
      if (normalized.startsWith("insert into shortlist_invites")) {
        const inviteId = crypto.randomUUID();
        invites.push({
          id: inviteId,
          candidate_id: params[0],
          subject: params[3],
          body: params[4],
        });
        return { rows: [{ id: inviteId }], rowCount: 1 } as never;
      }
      if (normalized.startsWith("update candidates set status = 'shortlisted'")) {
        const id = String(params[2]);
        const target = candidates.find((c) => c.id === id);
        if (!target) return { rows: [], rowCount: 0 } as never;
        target.status = "Shortlisted";
        target.draft_invite_subject = String(params[0]);
        target.draft_invite_body = String(params[1]);
        target.invite_sent = true;
        return { rows: [target], rowCount: 1 } as never;
      }
      return { rows: [], rowCount: 0 } as never;
    },
  };
}

describe("HireOS Phase 5 Workflow Automation & Exports", () => {
  const recruiterToken = signAuthToken({
    sub: "rec-1",
    email: "recruiter@hireos.io",
    fullName: "Elena Vance",
    role: "recruiter",
  });

  it("exports ranked candidate shortlists as CSV and JSON", async () => {
    const app = createApp(createAutomationDb());

    const csvRes = await request(app)
      .get("/api/candidates/export?format=csv&status=Shortlisted")
      .set("Authorization", `Bearer ${recruiterToken}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers["content-type"]).toContain("text/csv");
    expect(csvRes.text).toContain("Rank,Full Name,Email,Role Title,Fit Score");
    expect(csvRes.text).toContain("Aria Patel");
    expect(csvRes.text).not.toContain("David Kim");

    const jsonRes = await request(app)
      .get("/api/candidates/export?format=json")
      .set("Authorization", `Bearer ${recruiterToken}`);
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.body.count).toBe(2);
    expect(jsonRes.body.candidates[0].rank).toBe(1);
    expect(jsonRes.body.candidates[0].full_name).toBe("Aria Patel");
  });

  it("generates and records automated shortlist interview invites", async () => {
    const app = createApp(createAutomationDb());

    const inviteRes = await request(app)
      .post("/api/candidates/aaaa1111-1111-1111-1111-111111111111/shortlist-invite")
      .set("Authorization", `Bearer ${recruiterToken}`)
      .send({});

    expect(inviteRes.status).toBe(201);
    expect(inviteRes.body.inviteId).toBeTruthy();
    expect(inviteRes.body.candidate.invite_sent).toBe(true);
    expect(inviteRes.body.candidate.draft_invite_subject).toContain(
      "Senior AI Systems Engineer",
    );
    expect(inviteRes.body.candidate.draft_invite_body).toContain("Aria Patel");
  });
});
