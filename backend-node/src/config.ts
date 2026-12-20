import crypto from "node:crypto";
import dotenv from "dotenv";
import path from "node:path";

dotenv.config({ path: path.resolve(process.cwd(), ".env") });
dotenv.config({ path: path.resolve(process.cwd(), "../.env") });

function resolveJwtSecret(): string {
  const configured = process.env.JWT_SECRET?.trim();
  if (configured && configured.length >= 32) {
    return configured;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "JWT_SECRET must be explicitly configured (min 32 characters) in production.",
    );
  }
  // Ephemeral runtime secret for local dev/tests when JWT_SECRET is omitted
  return crypto.randomBytes(32).toString("hex");
}

function positiveIntFromEnv(name: string, fallback: number): number {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : fallback;
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  databaseUrl:
    process.env.DATABASE_URL ??
    "postgresql://hireos:hireos_dev_password@localhost:5432/hireos",
  jwtSecret: resolveJwtSecret(),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? "24h",
  allowGuestWorkspace: process.env.ALLOW_GUEST_WORKSPACE !== "false",
  seedDemoData: process.env.SEED_DEMO_DATA !== "false",
  aiServiceUrl: process.env.AI_SERVICE_URL ?? "http://localhost:8000",
  // In-memory fixed-window rate limits (see middleware/rateLimit.ts).
  // Defaults are deliberately generous so normal product use and the test
  // suite never trip them; tighten per deployment via env, e.g.
  // RATE_LIMIT_AUTH_MAX=20. A value < 1 or non-numeric falls back.
  rateLimit: {
    windowMs: positiveIntFromEnv("RATE_LIMIT_WINDOW_MS", 15 * 60 * 1000),
    authMax: positiveIntFromEnv("RATE_LIMIT_AUTH_MAX", 100),
    candidateWriteMax: positiveIntFromEnv(
      "RATE_LIMIT_CANDIDATE_WRITE_MAX",
      120,
    ),
    publicMax: positiveIntFromEnv("RATE_LIMIT_PUBLIC_MAX", 600),
  },
  corsOrigins: (
    process.env.CORS_ORIGINS ?? "http://localhost:3000,http://127.0.0.1:3000"
  )
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
};
