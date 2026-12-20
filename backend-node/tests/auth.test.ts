import crypto from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { config } from "../src/config.js";
import type { QueryExecutor } from "../src/db/pool.js";
import type { UserRecord } from "../src/types/index.js";

function createFakeDb(): QueryExecutor {
  const users: UserRecord[] = [];
  return {
    async query(sql: string, params: unknown[] = []) {
      const normalized = sql.replace(/\s+/g, " ").trim().toLowerCase();

      if (normalized === "select 1") {
        return { rows: [{ "?column?": 1 }], rowCount: 1 } as never;
      }
      if (normalized.startsWith("select id from users where email")) {
        const email = String(params[0]).toLowerCase();
        const matches = users.filter((u) => u.email === email).map((u) => ({ id: u.id }));
        return { rows: matches, rowCount: matches.length } as never;
      }
      if (normalized.startsWith("insert into users")) {
        const hasId = normalized.includes("insert into users (id,");
        const offset = hasId ? 1 : 0;
        const user: UserRecord = {
          id: hasId ? String(params[0]) : crypto.randomUUID(),
          email: String(params[offset]),
          password_hash: String(params[offset + 1]),
          full_name: String(params[offset + 2]),
          role: params[offset + 3] as UserRecord["role"],
          created_at: new Date().toISOString(),
        };
        users.push(user);
        return { rows: [user], rowCount: 1 } as never;
      }
      if (normalized.includes("from users where email =")) {
        const email = String(params[0]).toLowerCase();
        const matches = users.filter((u) => u.email === email);
        return { rows: matches, rowCount: matches.length } as never;
      }
      if (normalized.includes("from users where id =")) {
        const id = String(params[0]);
        const matches = users.filter((u) => u.id === id);
        return { rows: matches, rowCount: matches.length } as never;
      }
      return { rows: [], rowCount: 0 } as never;
    },
  };
}

describe("HireOS Auth & Foundation API", () => {
  it("registers recruiter and employee accounts, enforces duplicate checks, and validates JWT", async () => {
    const app = createApp(createFakeDb());

    const health = await request(app).get("/health");
    expect(health.status).toBe(200);
    expect(health.body.service).toBe("hireos-backend-node");

    const regRecruiter = await request(app).post("/api/auth/register").send({
      email: "elena@hireos.io",
      password: "Password123!",
      fullName: "Elena Vance",
      role: "recruiter",
    });
    expect(regRecruiter.status).toBe(201);
    expect(regRecruiter.body.token).toBeTruthy();
    expect(regRecruiter.body.user.role).toBe("recruiter");

    const duplicate = await request(app).post("/api/auth/register").send({
      email: "elena@hireos.io",
      password: "Password123!",
      fullName: "Elena Vance",
      role: "recruiter",
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body).toEqual({
      error: "An account with this email already exists",
      code: "EMAIL_ALREADY_EXISTS",
      retryable: false,
    });

    const loginOk = await request(app).post("/api/auth/login").send({
      email: "elena@hireos.io",
      password: "Password123!",
    });
    expect(loginOk.status).toBe(200);
    expect(loginOk.body.user.email).toBe("elena@hireos.io");

    const me = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${loginOk.body.token}`);
    expect(me.status).toBe(200);
    expect(me.body.user.fullName).toBe("Elena Vance");

    const meUnauthorized = await request(app).get("/api/auth/me");
    expect(meUnauthorized.status).toBe(401);
    expect(meUnauthorized.body.code).toBe("UNAUTHORIZED");

    const guestRes = await request(app)
      .post("/api/auth/guest")
      .send({ role: "recruiter" });
    expect(guestRes.status).toBe(200);
    expect(guestRes.body.user.isGuest).toBe(true);
    expect(guestRes.body.user.role).toBe("recruiter");

    const guestMe = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${guestRes.body.token}`);
    expect(guestMe.status).toBe(200);
    expect(guestMe.body.user.isGuest).toBe(true);

    // Verify guest workspace access can be locked down in production
    config.allowGuestWorkspace = false;
    try {
      const blocked = await request(app)
        .post("/api/auth/guest")
        .send({ role: "recruiter" });
      expect(blocked.status).toBe(403);
      expect(blocked.body.code).toBe("GUEST_DISABLED");
    } finally {
      config.allowGuestWorkspace = true;
    }
  });

  it("registers and guests candidate accounts, and keeps candidates out of recruiter-only routes", async () => {
    const app = createApp(createFakeDb());

    const regCandidate = await request(app).post("/api/auth/register").send({
      email: "priya@hireos.io",
      password: "Password123!",
      fullName: "Priya Nair",
      role: "candidate",
    });
    expect(regCandidate.status).toBe(201);
    expect(regCandidate.body.token).toBeTruthy();
    expect(regCandidate.body.user.role).toBe("candidate");
    expect(regCandidate.body.user.email).toBe("priya@hireos.io");

    const loginCandidate = await request(app).post("/api/auth/login").send({
      email: "priya@hireos.io",
      password: "Password123!",
    });
    expect(loginCandidate.status).toBe(200);
    expect(loginCandidate.body.user.role).toBe("candidate");

    const candidateMe = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${loginCandidate.body.token}`);
    expect(candidateMe.status).toBe(200);
    expect(candidateMe.body.user.role).toBe("candidate");
    expect(candidateMe.body.user.fullName).toBe("Priya Nair");

    const guestCandidate = await request(app)
      .post("/api/auth/guest")
      .send({ role: "candidate" });
    expect(guestCandidate.status).toBe(200);
    expect(guestCandidate.body.user.isGuest).toBe(true);
    expect(guestCandidate.body.user.role).toBe("candidate");
    expect(guestCandidate.body.user.fullName).toBe("Guest Candidate");
    expect(guestCandidate.body.user.email).toMatch(/^guest-.+@guest\.hireos\.io$/);
    expect(guestCandidate.body.user.id).toMatch(/^[0-9a-f-]{36}$/);

    const guestCandidateMe = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${guestCandidate.body.token}`);
    expect(guestCandidateMe.status).toBe(200);
    expect(guestCandidateMe.body.user.role).toBe("candidate");
    expect(guestCandidateMe.body.user.isGuest).toBe(true);

    const invalidGuest = await request(app)
      .post("/api/auth/guest")
      .send({ role: "admin" });
    expect(invalidGuest.status).toBe(422);
    expect(invalidGuest.body.error).toBe(
      "Guest workspace role must be 'recruiter', 'employee', or 'candidate'",
    );

    // Candidates may browse (active) jobs...
    const candidateJobs = await request(app)
      .get("/api/jobs")
      .set("Authorization", `Bearer ${loginCandidate.body.token}`);
    expect(candidateJobs.status).toBe(200);
    expect(Array.isArray(candidateJobs.body.jobs)).toBe(true);

    // ...but recruiter-only surfaces reject both registered and guest
    // candidates with 403 FORBIDDEN_ROLE.
    for (const token of [loginCandidate.body.token, guestCandidate.body.token]) {
      const auth = { Authorization: `Bearer ${token}` };

      const dashboard = await request(app)
        .get("/api/dashboard/metrics")
        .set(auth);
      expect(dashboard.status).toBe(403);
      expect(dashboard.body.code).toBe("FORBIDDEN_ROLE");

      const candidates = await request(app).get("/api/candidates").set(auth);
      expect(candidates.status).toBe(403);
      expect(candidates.body.code).toBe("FORBIDDEN_ROLE");

      const createJob = await request(app)
        .post("/api/jobs")
        .set(auth)
        .send({
          title: "Backend Engineer",
          description: "Build and operate production Node.js services.",
        });
      expect(createJob.status).toBe(403);
      expect(createJob.body.code).toBe("FORBIDDEN_ROLE");

      const deleteJob = await request(app)
        .delete("/api/jobs/00000000-0000-0000-0000-000000000000")
        .set(auth);
      expect(deleteJob.status).toBe(403);
      expect(deleteJob.body.code).toBe("FORBIDDEN_ROLE");
    }
  });
});
