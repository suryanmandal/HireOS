import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import type { QueryExecutor } from "../db/pool.js";
import {
  isSyntheticGuest,
  requireAuth,
  requireRole,
} from "../middleware/auth.js";
import { AppError } from "../middleware/errorHandler.js";
import {
  APPLICATION_STAGES,
  type ApplicationRecord,
  type ApplicationStage,
} from "../types/index.js";
import { escapeCsvCell } from "./candidates.js";
import { isUuid, parseBodyOr422 } from "./shared.js";

const patchApplicationSchema = z
  .object({
    stage: z
      .enum(APPLICATION_STAGES as [ApplicationStage, ...ApplicationStage[]])
      .optional(),
    notes: z.string().max(5_000).optional(),
    recruiterNotes: z.string().max(5_000).optional(),
    recruiter_notes: z.string().max(5_000).optional(),
  })
  .refine(
    (data) =>
      data.stage !== undefined ||
      data.notes !== undefined ||
      data.recruiterNotes !== undefined ||
      data.recruiter_notes !== undefined,
    { message: "Provide stage and/or notes to update" },
  );

interface ApplicationFilters {
  applicationId?: string;
  jobId?: string;
  stage?: string;
}

/**
 * Applications visible to a recruiter: only those whose job belongs to a
 * company the recruiter is a member of. Jobs without a company (legacy or
 * company-less postings) have no recruiter pipeline. Ranked by job fit,
 * best first, unscored last, earliest applicant first within a score.
 */
async function queryOwnedApplications(
  db: QueryExecutor,
  recruiterId: string,
  filters: ApplicationFilters = {},
): Promise<ApplicationRecord[]> {
  const clauses: string[] = [];
  const params: unknown[] = [recruiterId];

  if (filters.applicationId) {
    params.push(filters.applicationId);
    clauses.push(`a.id = $${params.length}`);
  }
  if (filters.jobId) {
    params.push(filters.jobId);
    clauses.push(`a.job_id = $${params.length}`);
  }
  if (filters.stage) {
    params.push(filters.stage);
    clauses.push(`a.stage = $${params.length}`);
  }
  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";

  const result = await db.query<ApplicationRecord>(
    `SELECT a.id, a.candidate_id, a.job_id, a.analysis_id,
            a.resume_filename, a.resume_text, a.resume_health_score,
            a.job_fit_score, a.analysis, a.cover_note, a.stage,
            a.recruiter_notes, a.consent_at, a.created_at, a.updated_at,
            u.full_name AS candidate_name, u.email AS candidate_email,
            j.title AS job_title, j.status AS job_status,
            co.name AS company_name
     FROM applications a
     JOIN jobs j ON j.id = a.job_id
     JOIN company_members cm
       ON cm.company_id = j.company_id AND cm.user_id = $1
     JOIN users u ON u.id = a.candidate_id
     LEFT JOIN companies co ON co.id = j.company_id
     ${whereSql}
     ORDER BY a.job_fit_score DESC NULLS LAST, a.created_at ASC`,
    params,
  );
  return result.rows;
}

function parseListFilters(req: Request): ApplicationFilters {
  const jobId =
    typeof req.query.jobId === "string" && req.query.jobId !== ""
      ? req.query.jobId
      : undefined;
  const stage =
    typeof req.query.stage === "string" && req.query.stage !== ""
      ? req.query.stage
      : undefined;
  if (jobId && !isUuid(jobId)) {
    throw new AppError(422, "jobId must be a valid id", "VALIDATION_ERROR", false);
  }
  if (stage && !APPLICATION_STAGES.includes(stage as ApplicationStage)) {
    throw new AppError(
      422,
      `stage must be one of: ${APPLICATION_STAGES.join(", ")}`,
      "VALIDATION_ERROR",
      false,
    );
  }
  return { jobId, stage };
}

export function createRecruiterRouter(db: QueryExecutor): Router {
  const router = Router();
  const recruiterOnly = [requireAuth, requireRole("recruiter")] as const;

  router.get(
    "/applications",
    ...recruiterOnly,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const filters = parseListFilters(req);
        if (isSyntheticGuest(req)) {
          res.status(200).json({ applications: [] });
          return;
        }
        const applications = await queryOwnedApplications(
          db,
          req.user!.sub,
          filters,
        );
        res.status(200).json({ applications });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/applications/export",
    ...recruiterOnly,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const formatParam =
          typeof req.query.format === "string" ? req.query.format : "csv";
        if (formatParam !== "csv" && formatParam !== "json") {
          throw new AppError(
            422,
            "format must be csv or json",
            "VALIDATION_ERROR",
            false,
          );
        }
        const filters = parseListFilters(req);
        const applications = isSyntheticGuest(req)
          ? []
          : await queryOwnedApplications(db, req.user!.sub, filters);
        const ranked = applications.map((row, idx) => ({
          rank: idx + 1,
          ...row,
        }));

        if (formatParam === "json") {
          res.setHeader(
            "Content-Disposition",
            'attachment; filename="hireos_applications.json"',
          );
          res.status(200).json({
            exportedAt: new Date().toISOString(),
            count: ranked.length,
            applications: ranked,
          });
          return;
        }

        const header = [
          "Rank",
          "Candidate Name",
          "Candidate Email",
          "Job Title",
          "Company",
          "Stage",
          "Resume Health Score",
          "Job Fit Score",
          "Resume File",
          "Cover Note",
          "Recruiter Notes",
          "Applied At",
        ].join(",");
        const lines = ranked.map((a) =>
          [
            a.rank,
            a.candidate_name ?? "",
            a.candidate_email ?? "",
            a.job_title ?? "",
            a.company_name ?? "",
            a.stage,
            a.resume_health_score ?? "",
            a.job_fit_score ?? "",
            a.resume_filename,
            a.cover_note ?? "",
            a.recruiter_notes,
            a.created_at,
          ]
            .map(escapeCsvCell)
            .join(","),
        );

        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader(
          "Content-Disposition",
          'attachment; filename="hireos_applications.csv"',
        );
        res.status(200).send([header, ...lines].join("\n"));
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    "/applications/:id",
    ...recruiterOnly,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const data = parseBodyOr422(
          patchApplicationSchema,
          req.body ?? {},
          "Invalid application update payload",
        );
        const notes = data.recruiterNotes ?? data.notes ?? data.recruiter_notes;

        const applicationId = req.params.id;
        if (isSyntheticGuest(req) || !isUuid(applicationId)) {
          throw new AppError(
            404,
            "Application not found",
            "APPLICATION_NOT_FOUND",
            false,
          );
        }

        // Ownership is enforced inside the UPDATE itself (job's company
        // must include this recruiter), so applications belonging to other
        // companies are indistinguishable from nonexistent ones: 404.
        const updated = await db.query<{ id: string }>(
          `UPDATE applications a
           SET stage = COALESCE($1, a.stage),
               recruiter_notes = COALESCE($2, a.recruiter_notes),
               updated_at = NOW()
           FROM jobs j, company_members cm
           WHERE a.id = $3
             AND j.id = a.job_id
             AND cm.company_id = j.company_id
             AND cm.user_id = $4
           RETURNING a.id`,
          [data.stage ?? null, notes ?? null, applicationId, req.user!.sub],
        );
        if (updated.rows.length === 0) {
          throw new AppError(
            404,
            "Application not found",
            "APPLICATION_NOT_FOUND",
            false,
          );
        }

        const [application] = await queryOwnedApplications(db, req.user!.sub, {
          applicationId,
        });
        res.status(200).json({ application });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
