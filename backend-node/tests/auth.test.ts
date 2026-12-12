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
        const user: UserRecord = {
          id: crypto.randomUUID(),
          email: String(params[0]),
          password_hash: String(params[1]),
          full_name: String(params[2]),
          role: params[3] as UserRecord["role"],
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
});
