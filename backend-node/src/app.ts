import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import { config } from "./config.js";
import { pool, type QueryExecutor } from "./db/pool.js";
import { AppError, errorHandler } from "./middleware/errorHandler.js";
import { createAuthRouter } from "./routes/auth.js";
import { createCandidateRouter } from "./routes/candidate.js";
import { createCandidatesRouter } from "./routes/candidates.js";
import { createCompaniesRouter } from "./routes/companies.js";
import { createDashboardRouter } from "./routes/dashboard.js";
import { createJobsRouter, createPublicJobsRouter } from "./routes/jobs.js";
import { createRecruiterRouter } from "./routes/recruiter.js";

export function createApp(db: QueryExecutor = pool): Express {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: config.corsOrigins,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "2mb" }));

  app.get("/health", async (_req, res) => {
    let dbStatus = "ok";
    try {
      await db.query("SELECT 1");
    } catch {
      dbStatus = "unreachable";
    }
    res.status(200).json({
      status: "ok",
      service: "hireos-backend-node",
      database: dbStatus,
    });
  });

  app.use("/api/auth", createAuthRouter(db));
  app.use("/api/dashboard", createDashboardRouter(db));
  app.use("/api/jobs", createJobsRouter(db));
  app.use("/api/candidates", createCandidatesRouter(db));
  app.use("/api/companies", createCompaniesRouter(db));
  // Singular /api/candidate is the candidate's own data; plural
  // /api/candidates above is the recruiter screening pipeline.
  app.use("/api/candidate", createCandidateRouter(db));
  app.use("/api/recruiter", createRecruiterRouter(db));
  app.use("/api/public", createPublicJobsRouter(db));

  app.use((_req, _res, next) => {
    next(new AppError(404, "Endpoint not found", "NOT_FOUND", false));
  });

  app.use(errorHandler);
  return app;
}
