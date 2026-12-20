import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import type { QueryExecutor } from "../db/pool.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { AppError } from "../middleware/errorHandler.js";
import type { JobRecord } from "../types/index.js";

const createJobSchema = z.object({
  title: z.string().trim().min(2, "Job title is required").max(200),
  department: z.string().trim().min(1).max(120).default("Engineering"),
  location: z.string().trim().min(1).max(120).default("Remote"),
  description: z.string().trim().min(20, "Job description must be at least 20 characters"),
  required_skills: z.array(z.string().trim().min(1)).default([]),
  nice_to_have_skills: z.array(z.string().trim().min(1)).default([]),
  min_years_experience: z.number().min(0).max(50).default(0),
});

export function createJobsRouter(db: QueryExecutor): Router {
  const router = Router();

  // Any authenticated role may list jobs, but candidates only see active
  // postings (paused/closed roles are internal). Creating and deleting
  // jobs below stays recruiter-only via requireRole("recruiter").
  router.get(
    "/",
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const candidateOnlyActive = req.user?.role === "candidate";
        const result = await db.query<JobRecord>(
          `SELECT id, title, department, location, description,
                  required_skills, nice_to_have_skills, min_years_experience,
                  status, created_by, created_at
           FROM jobs
           ${candidateOnlyActive ? "WHERE status = 'active'" : ""}
           ORDER BY created_at DESC`,
        );
        res.status(200).json({ jobs: result.rows });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/",
    requireAuth,
    requireRole("recruiter"),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = createJobSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            422,
            parsed.error.issues[0]?.message ?? "Invalid job payload",
            "VALIDATION_ERROR",
            false,
          );
        }
        const data = parsed.data;
        const inserted = await db.query<JobRecord>(
          `INSERT INTO jobs (
             title, department, location, description,
             required_skills, nice_to_have_skills, min_years_experience, created_by
           )
           VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8)
           RETURNING id, title, department, location, description,
                     required_skills, nice_to_have_skills, min_years_experience,
                     status, created_by, created_at`,
          [
            data.title,
            data.department,
            data.location,
            data.description,
            JSON.stringify(data.required_skills),
            JSON.stringify(data.nice_to_have_skills),
            data.min_years_experience,
            req.user!.sub,
          ],
        );
        res.status(201).json({ job: inserted.rows[0] });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/:id",
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const candidateOnlyActive = req.user?.role === "candidate";
        const result = await db.query<JobRecord>(
          `SELECT id, title, department, location, description,
                  required_skills, nice_to_have_skills, min_years_experience,
                  status, created_by, created_at
           FROM jobs
           WHERE id = $1${candidateOnlyActive ? " AND status = 'active'" : ""}`,
          [req.params.id],
        );
        if (result.rows.length === 0) {
          throw new AppError(404, "Job role not found", "JOB_NOT_FOUND", false);
        }
        res.status(200).json({ job: result.rows[0] });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    "/:id",
    requireAuth,
    requireRole("recruiter"),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const deleted = await db.query<{ id: string }>(
          "DELETE FROM jobs WHERE id = $1 RETURNING id",
          [req.params.id],
        );
        if (deleted.rows.length === 0) {
          throw new AppError(404, "Job role not found", "JOB_NOT_FOUND", false);
        }
        res.status(204).send();
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
