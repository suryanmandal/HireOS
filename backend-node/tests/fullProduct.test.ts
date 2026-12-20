import crypto from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { config } from "../src/config.js";
import type { QueryExecutor } from "../src/db/pool.js";
import { signAuthToken } from "../src/middleware/auth.js";
import type { UserRole } from "../src/types/index.js";

/**
 * In-memory fake DB following the existing test pattern (auth.test.ts,
 * pipeline.test.ts): dispatch on normalized SQL shape and emulate the
 * ownership joins/filters the real queries express, so route-level
 * authorization is genuinely exercised.
 */

interface FakeUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
}

const recruiterA: FakeUser = {
  id: "a0000000-0000-4000-8000-000000000001",
  email: "a@acme.example",
  fullName: "Recruiter A",
  role: "recruiter",
};
const recruiterB: FakeUser = {
  id: "a0000000-0000-4000-8000-000000000002",
  email: "b@other.example",
  fullName: "Recruiter B",
  role: "recruiter",
};
const candidate1: FakeUser = {
  id: "b0000000-0000-4000-8000-000000000001",
  email: "cand1@example.com",
  fullName: "Candidate One",
  role: "candidate",
};
const candidate2: FakeUser = {
  id: "b0000000-0000-4000-8000-000000000002",
  email: "cand2@example.com",
  fullName: "Candidate Two",
  role: "candidate",
};
const ALL_USERS = [recruiterA, recruiterB, candidate1, candidate2];

function tokenFor(user: FakeUser): string {
  return signAuthToken({
    sub: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
  });
}

function auth(user: FakeUser): { Authorization: string } {
  return { Authorization: `Bearer ${tokenFor(user)}` };
}

type Row = Record<string, unknown>;

function createFakeDb() {
  const companies: Row[] = [];
  const members: Row[] = [];
  const jobs: Row[] = [];
  const analyses: Row[] = [];
  const applications: Row[] = [];
  let tick = 0;
  const now = () =>
    new Date(Date.UTC(2026, 0, 1) + ++tick * 1000).toISOString();
  const companyName = (companyId: unknown) =>
    companies.find((c) => c.id === companyId)?.name ?? null;
  const isMember = (companyId: unknown, userId: unknown) =>
    members.some((m) => m.company_id === companyId && m.user_id === userId);

  const db: QueryExecutor = {
    async query(sql: string, params: unknown[] = []) {
      const normalized = sql.replace(/\s+/g, " ").trim().toLowerCase();
      const result = (rows: Row[]) =>
        ({ rows, rowCount: rows.length }) as never;

      if (normalized === "select 1") return result([{ "?column?": 1 }]);

      // Companies ------------------------------------------------------
      if (normalized.startsWith("with company as ( insert into companies")) {
        const company: Row = {
          id: crypto.randomUUID(),
          name: params[0],
          owner_id: params[1],
          created_at: now(),
        };
        companies.push(company);
        members.push({
          company_id: company.id,
          user_id: params[1],
          role: "owner",
        });
        return result([{ ...company, member_role: "owner" }]);
      }
      if (normalized.includes("from companies c join company_members")) {
        const rows = members
          .filter((m) => m.user_id === params[0])
          .map((m) => ({
            ...companies.find((c) => c.id === m.company_id),
            member_role: m.role,
          }));
        return result(rows);
      }
      if (normalized.includes("from company_members cm join companies")) {
        return result(
          isMember(params[0], params[1])
            ? [{ company_name: companyName(params[0]) }]
            : [],
        );
      }

      // Jobs -----------------------------------------------------------
      if (normalized.startsWith("insert into jobs")) {
        const job: Row = {
          id: crypto.randomUUID(),
          title: params[0],
          department: params[1],
          location: params[2],
          description: params[3],
          required_skills: JSON.parse(String(params[4])),
          nice_to_have_skills: JSON.parse(String(params[5])),
          min_years_experience: params[6],
          status: "active",
          created_by: params[7] ?? null,
          company_id: params[8] ?? null,
          created_at: now(),
        };
        jobs.push(job);
        return result([{ ...job }]);
      }
      if (normalized.startsWith("select j.id, j.title, j.status")) {
        const job = jobs.find((j) => j.id === params[0]);
        return result(
          job
            ? [
                {
                  id: job.id,
                  title: job.title,
                  status: job.status,
                  company_id: job.company_id,
                  company_name: companyName(job.company_id),
                },
              ]
            : [],
        );
      }
      if (normalized.includes("from jobs j left join companies")) {
        let rows = jobs;
        if (normalized.includes("where j.id =")) {
          rows = rows.filter((j) => j.id === params[0]);
        }
        if (normalized.includes("j.status = 'active'")) {
          rows = rows.filter((j) => j.status === "active");
        }
        return result(
          rows.map((j) => ({ ...j, company_name: companyName(j.company_id) })),
        );
      }
      if (normalized.startsWith("delete from jobs")) {
        const idx = jobs.findIndex((j) => j.id === params[0]);
        if (idx === -1) return result([]);
        const [removed] = jobs.splice(idx, 1);
        return result([{ id: removed.id }]);
      }

      // Candidate analyses ---------------------------------------------
      if (normalized.startsWith("insert into candidate_analyses")) {
        const row: Row = {
          id: crypto.randomUUID(),
          candidate_id: params[0],
          resume_filename: params[1],
          resume_text: params[2],
          target_role: params[3],
          job_description: params[4],
          resume_health_score: params[5],
          job_fit_score: params[6],
          analysis: JSON.parse(String(params[7])),
          consent_at: now(),
          created_at: now(),
        };
        analyses.push(row);
        return result([{ ...row }]);
      }
      if (normalized.startsWith("select id from candidate_analyses")) {
        return result(
          analyses
            .filter((a) => a.id === params[0] && a.candidate_id === params[1])
            .map((a) => ({ id: a.id })),
        );
      }
      if (
        normalized.startsWith("select") &&
        normalized.includes("from candidate_analyses where candidate_id")
      ) {
        return result(
          analyses
            .filter((a) => a.candidate_id === params[0])
            .sort((x, y) =>
              String(y.created_at).localeCompare(String(x.created_at)),
            )
            .map((a) => ({ ...a })),
        );
      }
      if (normalized.startsWith("delete from candidate_analyses where id")) {
        const idx = analyses.findIndex(
          (a) => a.id === params[0] && a.candidate_id === params[1],
        );
        if (idx === -1) return result([]);
        const [removed] = analyses.splice(idx, 1);
        return result([{ id: removed.id }]);
      }
      if (
        normalized.startsWith("delete from candidate_analyses where candidate_id")
      ) {
        const before = analyses.length;
        for (let i = analyses.length - 1; i >= 0; i--) {
          if (analyses[i].candidate_id === params[0]) analyses.splice(i, 1);
        }
        return { rows: [], rowCount: before - analyses.length } as never;
      }

      // Applications -----------------------------------------------------
      if (normalized.startsWith("insert into applications")) {
        const duplicate = applications.some(
          (a) => a.candidate_id === params[0] && a.job_id === params[1],
        );
        if (duplicate) return result([]);
        const row: Row = {
          id: crypto.randomUUID(),
          candidate_id: params[0],
          job_id: params[1],
          analysis_id: params[2],
          resume_filename: params[3],
          resume_text: params[4],
          resume_health_score: params[5],
          job_fit_score: params[6],
          analysis: JSON.parse(String(params[7])),
          cover_note: params[8],
          stage: "Applied",
          recruiter_notes: "",
          consent_at: now(),
          created_at: now(),
          updated_at: now(),
        };
        applications.push(row);
        return result([{ ...row }]);
      }
      if (normalized.startsWith("update applications a")) {
        const [stage, notes, id, userId] = params;
        const app = applications.find((a) => a.id === id);
        const job = app ? jobs.find((j) => j.id === app.job_id) : undefined;
        if (!app || !job || !isMember(job.company_id, userId)) {
          return result([]);
        }
        if (stage !== null && stage !== undefined) app.stage = stage;
        if (notes !== null && notes !== undefined) {
          app.recruiter_notes = notes;
        }
        app.updated_at = now();
        return result([{ id: app.id }]);
      }
      if (
        normalized.includes("from applications a") &&
        normalized.includes("join company_members cm")
      ) {
        const userId = params[0];
        let idx = 1;
        const filters: Record<string, unknown> = {};
        if (normalized.includes("a.id =")) filters.id = params[idx++];
        if (normalized.includes("a.job_id =")) filters.job_id = params[idx++];
        if (normalized.includes("a.stage =")) filters.stage = params[idx++];
        const rows = applications
          .filter((a) => {
            const job = jobs.find((j) => j.id === a.job_id);
            if (!job || !isMember(job.company_id, userId)) return false;
            if (filters.id && a.id !== filters.id) return false;
            if (filters.job_id && a.job_id !== filters.job_id) return false;
            if (filters.stage && a.stage !== filters.stage) return false;
            return true;
          })
          .map((a) => {
            const job = jobs.find((j) => j.id === a.job_id)!;
            const candidate = ALL_USERS.find((u) => u.id === a.candidate_id);
            return {
              ...a,
              candidate_name: candidate?.fullName,
              candidate_email: candidate?.email,
              job_title: job.title,
              job_status: job.status,
              company_name: companyName(job.company_id),
            };
          })
          .sort((x, y) => {
            const fx = x.job_fit_score as number | null;
            const fy = y.job_fit_score as number | null;
            if (fx === null && fy !== null) return 1;
            if (fy === null && fx !== null) return -1;
            if (fx !== null && fy !== null && fy !== fx) return fy - fx;
            return String(x.created_at).localeCompare(String(y.created_at));
          });
        return result(rows);
      }
      if (
        normalized.includes("from applications a") &&
        normalized.includes("where a.candidate_id")
      ) {
        const rows = applications
          .filter((a) => a.candidate_id === params[0])
          .map((a) => {
            const job = jobs.find((j) => j.id === a.job_id)!;
            return {
              ...a,
              job_title: job.title,
              job_status: job.status,
              company_name: companyName(job.company_id),
            };
          })
          .sort((x, y) =>
            String(y.created_at).localeCompare(String(x.created_at)),
          );
        return result(rows);
      }
      if (normalized.startsWith("delete from applications where id")) {
        const idx = applications.findIndex(
          (a) => a.id === params[0] && a.candidate_id === params[1],
        );
        if (idx === -1) return result([]);
        const [removed] = applications.splice(idx, 1);
        return result([{ id: removed.id }]);
      }
      if (normalized.startsWith("delete from applications where candidate_id")) {
        const before = applications.length;
        for (let i = applications.length - 1; i >= 0; i--) {
          if (applications[i].candidate_id === params[0]) {
            applications.splice(i, 1);
          }
        }
        return { rows: [], rowCount: before - applications.length } as never;
      }

      return result([]);
    },
  };

  return { db, state: { companies, members, jobs, analyses, applications } };
}

const JOB_BODY = {
  title: "Backend Engineer",
  department: "Engineering",
  location: "Remote",
  description: "Build and operate production Node.js and PostgreSQL services.",
  required_skills: ["TypeScript", "PostgreSQL"],
};

async function setupCompanyJob(app: ReturnType<typeof createApp>) {
  const companyRes = await request(app)
    .post("/api/companies")
    .set(auth(recruiterA))
    .send({ name: "Acme Inc" });
  expect(companyRes.status).toBe(201);
  const company = companyRes.body.company;
  const jobRes = await request(app)
    .post("/api/jobs")
    .set(auth(recruiterA))
    .send({ ...JOB_BODY, companyId: company.id });
  expect(jobRes.status).toBe(201);
  return { company, job: jobRes.body.job };
}

describe("HireOS full product: companies & jobs", () => {
  it("creates companies, scopes job creation to members, and serves public jobs", async () => {
    const { db, state } = createFakeDb();
    const app = createApp(db);

    const { company, job } = await setupCompanyJob(app);
    expect(company.name).toBe("Acme Inc");
    expect(company.owner_id).toBe(recruiterA.id);
    expect(company.member_role).toBe("owner");
    expect(job.company_id).toBe(company.id);
    expect(job.company_name).toBe("Acme Inc");

    // Only members see the company.
    const aCompanies = await request(app)
      .get("/api/companies")
      .set(auth(recruiterA));
    expect(aCompanies.body.companies).toHaveLength(1);
    const bCompanies = await request(app)
      .get("/api/companies")
      .set(auth(recruiterB));
    expect(bCompanies.body.companies).toHaveLength(0);

    // Candidates cannot use company endpoints.
    const candidateCreate = await request(app)
      .post("/api/companies")
      .set(auth(candidate1))
      .send({ name: "Nope LLC" });
    expect(candidateCreate.status).toBe(403);

    // Recruiter B is not a member of A's company: posting under it is 403,
    // as is posting under a company that does not exist.
    for (const companyId of [company.id, crypto.randomUUID()]) {
      const forbidden = await request(app)
        .post("/api/jobs")
        .set(auth(recruiterB))
        .send({ ...JOB_BODY, companyId });
      expect(forbidden.status).toBe(403);
      expect(forbidden.body.code).toBe("COMPANY_FORBIDDEN");
    }

    // Company-less jobs still work and report null company fields.
    const plainJob = await request(app)
      .post("/api/jobs")
      .set(auth(recruiterB))
      .send(JOB_BODY);
    expect(plainJob.status).toBe(201);
    expect(plainJob.body.job.company_id).toBeNull();
    expect(plainJob.body.job.company_name).toBeNull();

    // Public job: no auth, active only, includes company_name.
    const publicJob = await request(app).get(`/api/public/jobs/${job.id}`);
    expect(publicJob.status).toBe(200);
    expect(publicJob.body.job.title).toBe(JOB_BODY.title);
    expect(publicJob.body.job.company_name).toBe("Acme Inc");

    const missing = await request(app).get(
      `/api/public/jobs/${crypto.randomUUID()}`,
    );
    expect(missing.status).toBe(404);
    const malformed = await request(app).get("/api/public/jobs/not-a-uuid");
    expect(malformed.status).toBe(404);

    // Paused jobs disappear publicly and for candidates, not recruiters.
    state.jobs.find((j) => j.id === job.id)!.status = "paused";
    expect((await request(app).get(`/api/public/jobs/${job.id}`)).status).toBe(
      404,
    );
    const candidateJobs = await request(app)
      .get("/api/jobs")
      .set(auth(candidate1));
    expect(
      candidateJobs.body.jobs.map((j: Row) => j.id),
    ).not.toContain(job.id);
    const recruiterJobs = await request(app)
      .get("/api/jobs")
      .set(auth(recruiterA));
    expect(recruiterJobs.body.jobs.map((j: Row) => j.id)).toContain(job.id);
    expect(
      recruiterJobs.body.jobs.find((j: Row) => j.id === job.id).company_name,
    ).toBe("Acme Inc");
  });
});

describe("HireOS full product: candidate analyses", () => {
  it("requires consent and scopes analyses to their owner", async () => {
    const { db } = createFakeDb();
    const app = createApp(db);
    const payload = {
      resumeFilename: "one.pdf",
      resumeText: "TypeScript engineer",
      targetRole: "Backend Engineer",
      resumeHealthScore: 82,
      jobFitScore: 74,
      analysis: { matched_skills: ["TypeScript"] },
    };

    for (const consent of [undefined, false]) {
      const rejected = await request(app)
        .post("/api/candidate/analyses")
        .set(auth(candidate1))
        .send({ ...payload, consent });
      expect(rejected.status).toBe(422);
      expect(rejected.body.code).toBe("VALIDATION_ERROR");
    }

    const created = await request(app)
      .post("/api/candidate/analyses")
      .set(auth(candidate1))
      .send({ ...payload, consent: true });
    expect(created.status).toBe(201);
    expect(created.body.analysis.candidate_id).toBe(candidate1.id);
    expect(created.body.analysis.resume_health_score).toBe(82);
    expect(created.body.analysis.consent_at).toBeTruthy();
    const analysisId = created.body.analysis.id;

    // Other candidates neither see nor delete it; recruiters are excluded.
    const otherList = await request(app)
      .get("/api/candidate/analyses")
      .set(auth(candidate2));
    expect(otherList.body.analyses).toHaveLength(0);
    const otherDelete = await request(app)
      .delete(`/api/candidate/analyses/${analysisId}`)
      .set(auth(candidate2));
    expect(otherDelete.status).toBe(404);
    const recruiterCreate = await request(app)
      .post("/api/candidate/analyses")
      .set(auth(recruiterA))
      .send({ ...payload, consent: true });
    expect(recruiterCreate.status).toBe(403);

    const ownList = await request(app)
      .get("/api/candidate/analyses")
      .set(auth(candidate1));
    expect(ownList.body.analyses).toHaveLength(1);

    const ownDelete = await request(app)
      .delete(`/api/candidate/analyses/${analysisId}`)
      .set(auth(candidate1));
    expect(ownDelete.status).toBe(204);
    const deleteAgain = await request(app)
      .delete(`/api/candidate/analyses/${analysisId}`)
      .set(auth(candidate1));
    expect(deleteAgain.status).toBe(404);
  });
});

describe("HireOS full product: applications & recruiter pipeline", () => {
  it("enforces consent, duplicates, candidate ownership, and company scoping", async () => {
    const { db, state } = createFakeDb();
    const app = createApp(db);
    const { job } = await setupCompanyJob(app);

    const apply = (user: FakeUser, body: Row) =>
      request(app)
        .post("/api/candidate/applications")
        .set(auth(user))
        .send(body);
    const baseApplication = {
      jobId: job.id,
      resumeFilename: "resume.pdf",
      resumeText: "Experience...",
      resumeHealthScore: 80,
      analysis: { matched_skills: ["TypeScript"] },
      consent: true,
    };

    // Consent is mandatory.
    const noConsent = await apply(candidate1, {
      ...baseApplication,
      consent: false,
    });
    expect(noConsent.status).toBe(422);

    // Missing / non-active jobs cannot be applied to.
    const missingJob = await apply(candidate1, {
      ...baseApplication,
      jobId: crypto.randomUUID(),
    });
    expect(missingJob.status).toBe(404);

    // Candidate 1 saves an analysis and applies with it.
    const analysisRes = await request(app)
      .post("/api/candidate/analyses")
      .set(auth(candidate1))
      .send({
        resumeFilename: "resume.pdf",
        resumeHealthScore: 80,
        jobFitScore: 70,
        consent: true,
      });
    const analysisId = analysisRes.body.analysis.id;

    // Candidate 2 cannot attach candidate 1's analysis.
    const stolenAnalysis = await apply(candidate2, {
      ...baseApplication,
      analysisId,
      jobFitScore: 92,
    });
    expect(stolenAnalysis.status).toBe(422);

    const first = await apply(candidate1, {
      ...baseApplication,
      analysisId,
      jobFitScore: 70,
      coverNote: "Excited to apply",
    });
    expect(first.status).toBe(201);
    expect(first.body.application.stage).toBe("Applied");
    expect(first.body.application.job_title).toBe(JOB_BODY.title);
    expect(first.body.application.company_name).toBe("Acme Inc");
    const firstApplicationId = first.body.application.id;

    // Duplicate application to the same job conflicts.
    const duplicate = await apply(candidate1, {
      ...baseApplication,
      jobFitScore: 70,
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe("APPLICATION_ALREADY_EXISTS");

    const second = await apply(candidate2, {
      ...baseApplication,
      jobFitScore: 92,
      coverNote: "=SUM(A1:A2)",
    });
    expect(second.status).toBe(201);

    // Candidates only see/delete their own applications.
    const ownList = await request(app)
      .get("/api/candidate/applications")
      .set(auth(candidate1));
    expect(ownList.body.applications).toHaveLength(1);
    expect(ownList.body.applications[0].job_title).toBe(JOB_BODY.title);
    expect(ownList.body.applications[0].company_name).toBe("Acme Inc");
    const otherDelete = await request(app)
      .delete(`/api/candidate/applications/${firstApplicationId}`)
      .set(auth(candidate2));
    expect(otherDelete.status).toBe(404);

    // Recruiter B (different company) sees nothing and cannot update.
    const bList = await request(app)
      .get("/api/recruiter/applications")
      .set(auth(recruiterB));
    expect(bList.body.applications).toHaveLength(0);
    const bPatch = await request(app)
      .patch(`/api/recruiter/applications/${firstApplicationId}`)
      .set(auth(recruiterB))
      .send({ stage: "Rejected" });
    expect(bPatch.status).toBe(404);
    const bExport = await request(app)
      .get("/api/recruiter/applications/export?format=json")
      .set(auth(recruiterB));
    expect(bExport.body.count).toBe(0);

    // Recruiter A sees both, ranked by job fit, with candidate identity.
    const aList = await request(app)
      .get("/api/recruiter/applications")
      .set(auth(recruiterA));
    expect(aList.body.applications).toHaveLength(2);
    expect(aList.body.applications[0].candidate_email).toBe(candidate2.email);
    expect(aList.body.applications[0].candidate_name).toBe(
      candidate2.fullName,
    );
    expect(aList.body.applications[0].job_fit_score).toBe(92);
    expect(aList.body.applications[1].candidate_email).toBe(candidate1.email);

    // Filters.
    const byJob = await request(app)
      .get(`/api/recruiter/applications?jobId=${job.id}`)
      .set(auth(recruiterA));
    expect(byJob.body.applications).toHaveLength(2);
    const badStage = await request(app)
      .get("/api/recruiter/applications?stage=Bogus")
      .set(auth(recruiterA));
    expect(badStage.status).toBe(422);

    // Stage + notes update (both notes spellings), invalid stage rejected.
    const patched = await request(app)
      .patch(`/api/recruiter/applications/${firstApplicationId}`)
      .set(auth(recruiterA))
      .send({ stage: "Shortlisted", notes: "Strong systems background" });
    expect(patched.status).toBe(200);
    expect(patched.body.application.stage).toBe("Shortlisted");
    expect(patched.body.application.recruiter_notes).toBe(
      "Strong systems background",
    );
    expect(patched.body.application.candidate_email).toBe(candidate1.email);

    const patchedAlias = await request(app)
      .patch(`/api/recruiter/applications/${firstApplicationId}`)
      .set(auth(recruiterA))
      .send({ recruiterNotes: "Updated note" });
    expect(patchedAlias.body.application.recruiter_notes).toBe("Updated note");
    expect(patchedAlias.body.application.stage).toBe("Shortlisted");

    const invalidStage = await request(app)
      .patch(`/api/recruiter/applications/${firstApplicationId}`)
      .set(auth(recruiterA))
      .send({ stage: "Maybe" });
    expect(invalidStage.status).toBe(422);

    const shortlisted = await request(app)
      .get("/api/recruiter/applications?stage=Shortlisted")
      .set(auth(recruiterA));
    expect(shortlisted.body.applications).toHaveLength(1);

    // Exports: ranked JSON and formula-safe CSV.
    const jsonExport = await request(app)
      .get("/api/recruiter/applications/export?format=json")
      .set(auth(recruiterA));
    expect(jsonExport.body.count).toBe(2);
    expect(jsonExport.body.applications[0].rank).toBe(1);
    expect(jsonExport.body.applications[0].job_fit_score).toBe(92);

    const csvExport = await request(app)
      .get("/api/recruiter/applications/export?format=csv")
      .set(auth(recruiterA));
    expect(csvExport.status).toBe(200);
    expect(csvExport.headers["content-type"]).toContain("text/csv");
    expect(csvExport.text).toContain("Rank,Candidate Name,Candidate Email");
    expect(csvExport.text).toContain(candidate1.email);
    // The "=SUM(...)" cover note must be neutralized for spreadsheets.
    expect(csvExport.text).toContain("'=SUM(A1:A2)");
    expect(csvExport.text).not.toContain(",=SUM");

    // Applying to a paused job 404s.
    state.jobs.find((j) => j.id === job.id)!.status = "paused";
    const pausedApply = await apply(
      { ...candidate2, id: "b0000000-0000-4000-8000-000000000003" },
      baseApplication,
    );
    expect(pausedApply.status).toBe(404);
  });

  it("withdraws applications and deletes all of a candidate's data", async () => {
    const { db } = createFakeDb();
    const app = createApp(db);
    const { job } = await setupCompanyJob(app);

    const apply = (user: FakeUser) =>
      request(app)
        .post("/api/candidate/applications")
        .set(auth(user))
        .send({
          jobId: job.id,
          resumeFilename: "resume.pdf",
          jobFitScore: 65,
          consent: true,
        });
    const saveAnalysis = (user: FakeUser) =>
      request(app)
        .post("/api/candidate/analyses")
        .set(auth(user))
        .send({
          resumeFilename: "resume.pdf",
          resumeHealthScore: 75,
          consent: true,
        });

    const applied = await apply(candidate1);
    expect(applied.status).toBe(201);
    await saveAnalysis(candidate1);
    await saveAnalysis(candidate2);

    // Withdraw (delete) frees the candidate to apply again.
    const withdrawn = await request(app)
      .delete(`/api/candidate/applications/${applied.body.application.id}`)
      .set(auth(candidate1));
    expect(withdrawn.status).toBe(204);
    expect((await apply(candidate1)).status).toBe(201);

    const deleted = await request(app)
      .delete("/api/candidate/data")
      .set(auth(candidate1));
    expect(deleted.status).toBe(200);
    expect(deleted.body).toEqual({
      deleted: { applications: 1, analyses: 1 },
    });

    const ownAnalyses = await request(app)
      .get("/api/candidate/analyses")
      .set(auth(candidate1));
    expect(ownAnalyses.body.analyses).toHaveLength(0);
    const ownApplications = await request(app)
      .get("/api/candidate/applications")
      .set(auth(candidate1));
    expect(ownApplications.body.applications).toHaveLength(0);

    // Candidate 2's data is untouched.
    const otherAnalyses = await request(app)
      .get("/api/candidate/analyses")
      .set(auth(candidate2));
    expect(otherAnalyses.body.analyses).toHaveLength(1);
  });
});

describe("HireOS full product: guests & rate limiting", () => {
  it("keeps guests out of persisted data without erroring reads", async () => {
    const { db } = createFakeDb();
    const app = createApp(db);
    const guestCandidate = signAuthToken({
      sub: "guest-candidate",
      email: "candidate-guest@hireos.io",
      fullName: "Guest Candidate",
      role: "candidate",
      isGuest: true,
    });
    const guestRecruiter = signAuthToken({
      sub: "guest-recruiter",
      email: "recruiter-guest@hireos.io",
      fullName: "Guest Recruiter",
      role: "recruiter",
      isGuest: true,
    });

    const write = await request(app)
      .post("/api/candidate/analyses")
      .set({ Authorization: `Bearer ${guestCandidate}` })
      .send({
        resumeFilename: "resume.pdf",
        resumeHealthScore: 50,
        consent: true,
      });
    expect(write.status).toBe(403);
    expect(write.body.code).toBe("GUEST_NOT_ALLOWED");

    const analyses = await request(app)
      .get("/api/candidate/analyses")
      .set({ Authorization: `Bearer ${guestCandidate}` });
    expect(analyses.status).toBe(200);
    expect(analyses.body.analyses).toEqual([]);

    const companies = await request(app)
      .get("/api/companies")
      .set({ Authorization: `Bearer ${guestRecruiter}` });
    expect(companies.body.companies).toEqual([]);
    const pipeline = await request(app)
      .get("/api/recruiter/applications")
      .set({ Authorization: `Bearer ${guestRecruiter}` });
    expect(pipeline.body.applications).toEqual([]);
  });

  it("returns 429 RATE_LIMITED when auth / candidate-write limits trip", async () => {
    const original = { ...config.rateLimit };
    config.rateLimit.authMax = 2;
    config.rateLimit.candidateWriteMax = 1;
    try {
      const { db } = createFakeDb();
      const app = createApp(db);

      for (let i = 0; i < 2; i++) {
        const ok = await request(app)
          .post("/api/auth/guest")
          .send({ role: "candidate" });
        expect(ok.status).toBe(200);
      }
      const limited = await request(app)
        .post("/api/auth/guest")
        .send({ role: "candidate" });
      expect(limited.status).toBe(429);
      expect(limited.body.code).toBe("RATE_LIMITED");
      expect(limited.body.retryable).toBe(true);
      expect(limited.headers["retry-after"]).toBeTruthy();

      const analysisBody = {
        resumeFilename: "resume.pdf",
        resumeHealthScore: 60,
        consent: true,
      };
      const first = await request(app)
        .post("/api/candidate/analyses")
        .set(auth(candidate1))
        .send(analysisBody);
      expect(first.status).toBe(201);
      const second = await request(app)
        .post("/api/candidate/analyses")
        .set(auth(candidate1))
        .send(analysisBody);
      expect(second.status).toBe(429);
      expect(second.body.code).toBe("RATE_LIMITED");

      // A different candidate has an independent bucket.
      const other = await request(app)
        .post("/api/candidate/analyses")
        .set(auth(candidate2))
        .send(analysisBody);
      expect(other.status).toBe(201);
    } finally {
      Object.assign(config.rateLimit, original);
    }
  });
});
