import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { config } from "../config.js";
import type { QueryExecutor } from "../db/pool.js";
import {
  isSyntheticGuest,
  requireAuth,
  requireRole,
} from "../middleware/auth.js";
import { AppError } from "../middleware/errorHandler.js";
import { createRateLimiter } from "../middleware/rateLimit.js";
import type { JobRecord } from "../types/index.js";
import { isUuid, parseBodyOr422 } from "./shared.js";

const createJobSchema = z.object({
  title: z.string().trim().min(2, "Job title is required").max(200),
  department: z.string().trim().min(1).max(120).default("Engineering"),
  location: z.string().trim().min(1).max(120).default("Remote"),
  description: z.string().trim().min(20, "Job description must be at least 20 characters"),
  required_skills: z.array(z.string().trim().min(1)).default([]),
  nice_to_have_skills: z.array(z.string().trim().min(1)).default([]),
  min_years_experience: z.number().min(0).max(50).default(0),
  // Optional company the posting belongs to; the recruiter must be a
  // member of it. company_id is accepted as a snake_case alias.
  companyId: z.string().uuid().nullable().optional(),
  company_id: z.string().uuid().nullable().optional(),
});

const JOB_SELECT = `SELECT j.id, j.title, j.department, j.location,
  j.description, j.required_skills, j.nice_to_have_skills,
  j.min_years_experience, j.status, j.created_by, j.company_id,
  co.name AS company_name, j.created_at
  FROM jobs j
  LEFT JOIN companies co ON co.id = j.company_id`;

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
          `${JOB_SELECT}
           ${candidateOnlyActive ? "WHERE j.status = 'active'" : ""}
           ORDER BY j.created_at DESC`,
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
        const data = parseBodyOr422(
          createJobSchema,
          req.body,
          "Invalid job payload",
        );
        const companyId = data.companyId ?? data.company_id ?? null;
        let companyName: string | null = null;

        if (companyId) {
          // A recruiter may only post under a company they belong to.
          // Nonexistent companies fail the same check (403), so company
          // existence is not leaked. Guests are members of nothing.
          const membership = isSyntheticGuest(req)
            ? { rows: [] as Array<{ company_name: string }> }
            : await db.query<{ company_name: string }>(
                `SELECT co.name AS company_name
                 FROM company_members cm
                 JOIN companies co ON co.id = cm.company_id
                 WHERE cm.company_id = $1 AND cm.user_id = $2`,
                [companyId, req.user!.sub],
              );
          if (membership.rows.length === 0) {
            throw new AppError(
              403,
              "You are not a member of this company",
              "COMPANY_FORBIDDEN",
              false,
            );
          }
          companyName = membership.rows[0].company_name;
        }

        const inserted = await db.query<JobRecord>(
          `INSERT INTO jobs (
             title, department, location, description,
             required_skills, nice_to_have_skills, min_years_experience,
             created_by, company_id
           )
           VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9)
           RETURNING id, title, department, location, description,
                     required_skills, nice_to_have_skills, min_years_experience,
                     status, created_by, company_id, created_at`,
          [
            data.title,
            data.department,
            data.location,
            data.description,
            JSON.stringify(data.required_skills),
            JSON.stringify(data.nice_to_have_skills),
            data.min_years_experience,
            // Guest subjects are synthetic non-UUIDs with no users row.
            isSyntheticGuest(req) ? null : req.user!.sub,
            companyId,
          ],
        );
        res.status(201).json({
          job: { ...inserted.rows[0], company_name: companyName },
        });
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
        if (!isUuid(req.params.id)) {
          throw new AppError(404, "Job role not found", "JOB_NOT_FOUND", false);
        }
        const candidateOnlyActive = req.user?.role === "candidate";
        const result = await db.query<JobRecord>(
          `${JOB_SELECT}
           WHERE j.id = $1${candidateOnlyActive ? " AND j.status = 'active'" : ""}`,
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
        if (!isUuid(req.params.id)) {
          throw new AppError(404, "Job role not found", "JOB_NOT_FOUND", false);
        }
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

/**
 * Unauthenticated job view for shareable posting links: active jobs only,
 * everything else (paused/closed/missing/malformed id) is a plain 404.
 * Mounted at /api/public, so the route is GET /api/public/jobs/:id.
 */
export function createPublicJobsRouter(db: QueryExecutor): Router {
  const router = Router();
  const publicLimiter = createRateLimiter({ max: config.rateLimit.publicMax });

  router.get(
    "/jobs/:id",
    publicLimiter,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (!isUuid(req.params.id)) {
          throw new AppError(404, "Job role not found", "JOB_NOT_FOUND", false);
        }
        const result = await db.query<JobRecord>(
          `${JOB_SELECT}
           WHERE j.id = $1 AND j.status = 'active'`,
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

  return router;
}
