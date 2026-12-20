import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { config } from "../config.js";
import type { QueryExecutor } from "../db/pool.js";
import {
  assertPersistedUser,
  isSyntheticGuest,
  requireAuth,
  requireRole,
} from "../middleware/auth.js";
import { AppError } from "../middleware/errorHandler.js";
import { createRateLimiter, userOrIpKey } from "../middleware/rateLimit.js";
import type {
  ApplicationRecord,
  CandidateAnalysisRecord,
} from "../types/index.js";
import {
  analysisSchema,
  consentSchema,
  isUuid,
  parseBodyOr422,
  scoreSchema,
} from "./shared.js";

const createAnalysisSchema = z.object({
  resumeFilename: z
    .string()
    .trim()
    .min(1, "Resume filename is required")
    .max(255),
  resumeText: z.string().max(200_000).optional(),
  targetRole: z.string().trim().max(255).optional(),
  jobDescription: z.string().max(50_000).optional(),
  resumeHealthScore: scoreSchema,
  jobFitScore: scoreSchema.nullable().optional(),
  analysis: analysisSchema,
  consent: consentSchema,
});

const createApplicationSchema = z.object({
  jobId: z.string().uuid("A valid jobId is required"),
  analysisId: z.string().uuid().nullable().optional(),
  resumeFilename: z
    .string()
    .trim()
    .min(1, "Resume filename is required")
    .max(255),
  resumeText: z.string().max(200_000).optional(),
  resumeHealthScore: scoreSchema.nullable().optional(),
  jobFitScore: scoreSchema.nullable().optional(),
  analysis: analysisSchema,
  coverNote: z.string().max(5_000).optional(),
  consent: consentSchema,
});

const ANALYSIS_COLUMNS = `id, candidate_id, resume_filename, resume_text,
  target_role, job_description, resume_health_score, job_fit_score,
  analysis, consent_at, created_at`;

const APPLICATION_COLUMNS = `id, candidate_id, job_id, analysis_id,
  resume_filename, resume_text, resume_health_score, job_fit_score,
  analysis, cover_note, stage, recruiter_notes, consent_at,
  created_at, updated_at`;

/**
 * Candidate-owned data: saved analyses, applications, and delete-my-data.
 * Every query is scoped by candidate_id = token subject, so one candidate
 * can never list or delete another candidate's rows (they simply 404).
 */
export function createCandidateRouter(db: QueryExecutor): Router {
  const router = Router();
  const writeLimiter = createRateLimiter({
    max: config.rateLimit.candidateWriteMax,
    keyGenerator: userOrIpKey,
  });
  const candidateOnly = [requireAuth, requireRole("candidate")] as const;

  router.post(
    "/analyses",
    ...candidateOnly,
    writeLimiter,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        assertPersistedUser(req);
        const data = parseBodyOr422(
          createAnalysisSchema,
          req.body,
          "Invalid analysis payload",
        );
        const inserted = await db.query<CandidateAnalysisRecord>(
          `INSERT INTO candidate_analyses (
             candidate_id, resume_filename, resume_text, target_role,
             job_description, resume_health_score, job_fit_score,
             analysis, consent_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, NOW())
           RETURNING ${ANALYSIS_COLUMNS}`,
          [
            req.user!.sub,
            data.resumeFilename,
            data.resumeText ?? "",
            data.targetRole ?? null,
            data.jobDescription ?? null,
            data.resumeHealthScore,
            data.jobFitScore ?? null,
            JSON.stringify(data.analysis ?? {}),
          ],
        );
        res.status(201).json({ analysis: inserted.rows[0] });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/analyses",
    ...candidateOnly,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (isSyntheticGuest(req)) {
          res.status(200).json({ analyses: [] });
          return;
        }
        const result = await db.query<CandidateAnalysisRecord>(
          `SELECT ${ANALYSIS_COLUMNS}
           FROM candidate_analyses
           WHERE candidate_id = $1
           ORDER BY created_at DESC`,
          [req.user!.sub],
        );
        res.status(200).json({ analyses: result.rows });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    "/analyses/:id",
    ...candidateOnly,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (isSyntheticGuest(req) || !isUuid(req.params.id)) {
          throw new AppError(
            404,
            "Analysis not found",
            "ANALYSIS_NOT_FOUND",
            false,
          );
        }
        const deleted = await db.query<{ id: string }>(
          `DELETE FROM candidate_analyses
           WHERE id = $1 AND candidate_id = $2
           RETURNING id`,
          [req.params.id, req.user!.sub],
        );
        if (deleted.rows.length === 0) {
          throw new AppError(
            404,
            "Analysis not found",
            "ANALYSIS_NOT_FOUND",
            false,
          );
        }
        res.status(204).send();
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/applications",
    ...candidateOnly,
    writeLimiter,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        assertPersistedUser(req);
        const data = parseBodyOr422(
          createApplicationSchema,
          req.body,
          "Invalid application payload",
        );

        const jobResult = await db.query<{
          id: string;
          title: string;
          status: string;
          company_id: string | null;
          company_name: string | null;
        }>(
          `SELECT j.id, j.title, j.status, j.company_id,
                  co.name AS company_name
           FROM jobs j
           LEFT JOIN companies co ON co.id = j.company_id
           WHERE j.id = $1`,
          [data.jobId],
        );
        const job = jobResult.rows[0];
        // Missing and non-active jobs are indistinguishable to candidates.
        if (!job || job.status !== "active") {
          throw new AppError(404, "Job role not found", "JOB_NOT_FOUND", false);
        }

        if (data.analysisId) {
          const owned = await db.query<{ id: string }>(
            `SELECT id FROM candidate_analyses
             WHERE id = $1 AND candidate_id = $2`,
            [data.analysisId, req.user!.sub],
          );
          if (owned.rows.length === 0) {
            throw new AppError(
              422,
              "analysisId does not reference one of your saved analyses",
              "VALIDATION_ERROR",
              false,
            );
          }
        }

        // ON CONFLICT keeps the duplicate check race-safe against the
        // UNIQUE (candidate_id, job_id) constraint.
        const inserted = await db.query<ApplicationRecord>(
          `INSERT INTO applications (
             candidate_id, job_id, analysis_id, resume_filename, resume_text,
             resume_health_score, job_fit_score, analysis, cover_note,
             consent_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, NOW())
           ON CONFLICT (candidate_id, job_id) DO NOTHING
           RETURNING ${APPLICATION_COLUMNS}`,
          [
            req.user!.sub,
            data.jobId,
            data.analysisId ?? null,
            data.resumeFilename,
            data.resumeText ?? "",
            data.resumeHealthScore ?? null,
            data.jobFitScore ?? null,
            JSON.stringify(data.analysis ?? {}),
            data.coverNote ?? null,
          ],
        );
        if (inserted.rows.length === 0) {
          throw new AppError(
            409,
            "You have already applied to this job",
            "APPLICATION_ALREADY_EXISTS",
            false,
          );
        }
        res.status(201).json({
          application: {
            ...inserted.rows[0],
            job_title: job.title,
            company_name: job.company_name,
          },
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/applications",
    ...candidateOnly,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (isSyntheticGuest(req)) {
          res.status(200).json({ applications: [] });
          return;
        }
        const result = await db.query<ApplicationRecord>(
          `SELECT a.id, a.candidate_id, a.job_id, a.analysis_id,
                  a.resume_filename, a.resume_text, a.resume_health_score,
                  a.job_fit_score, a.analysis, a.cover_note, a.stage,
                  a.recruiter_notes, a.consent_at, a.created_at, a.updated_at,
                  j.title AS job_title, j.status AS job_status,
                  co.name AS company_name
           FROM applications a
           JOIN jobs j ON j.id = a.job_id
           LEFT JOIN companies co ON co.id = j.company_id
           WHERE a.candidate_id = $1
           ORDER BY a.created_at DESC`,
          [req.user!.sub],
        );
        res.status(200).json({ applications: result.rows });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    "/applications/:id",
    ...candidateOnly,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (isSyntheticGuest(req) || !isUuid(req.params.id)) {
          throw new AppError(
            404,
            "Application not found",
            "APPLICATION_NOT_FOUND",
            false,
          );
        }
        const deleted = await db.query<{ id: string }>(
          `DELETE FROM applications
           WHERE id = $1 AND candidate_id = $2
           RETURNING id`,
          [req.params.id, req.user!.sub],
        );
        if (deleted.rows.length === 0) {
          throw new AppError(
            404,
            "Application not found",
            "APPLICATION_NOT_FOUND",
            false,
          );
        }
        res.status(204).send();
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    "/data",
    ...candidateOnly,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (isSyntheticGuest(req)) {
          res
            .status(200)
            .json({ deleted: { applications: 0, analyses: 0 } });
          return;
        }
        // Applications first: they may reference analyses (FK is SET NULL,
        // but deleting in this order keeps counts unambiguous).
        const applications = await db.query(
          `DELETE FROM applications WHERE candidate_id = $1`,
          [req.user!.sub],
        );
        const analyses = await db.query(
          `DELETE FROM candidate_analyses WHERE candidate_id = $1`,
          [req.user!.sub],
        );
        res.status(200).json({
          deleted: {
            applications: applications.rowCount ?? 0,
            analyses: analyses.rowCount ?? 0,
          },
        });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
