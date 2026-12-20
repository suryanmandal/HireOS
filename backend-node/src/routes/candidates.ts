import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import type { QueryExecutor } from "../db/pool.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { AppError } from "../middleware/errorHandler.js";
import type { CandidateRecord } from "../types/index.js";

const statusUpdateSchema = z.object({
  status: z.enum(["Screened", "Shortlisted", "Review", "Rejected"]),
});

const shortlistInviteSchema = z.object({
  subject: z.string().trim().min(3).max(500).optional(),
  body: z.string().trim().min(10).max(5000).optional(),
  recipientEmail: z.string().trim().email().optional(),
});

/**
 * Formula-safe CSV cell: values starting with =, +, -, @ (or tab/CR) are
 * prefixed with a single quote so spreadsheets never execute them, then
 * standard quoting is applied.
 */
export function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildDefaultInviteDraft(candidate: CandidateRecord): {
  subject: string;
  body: string;
} {
  const topSkills =
    candidate.matched_skills?.slice(0, 3).join(", ") || "your technical background";
  return {
    subject: `Interview Invitation: ${candidate.role_title} at HireOS`,
    body: `Hi ${candidate.full_name},\n\nThank you for applying for the ${candidate.role_title} position. Our recruiting team reviewed your profile (ATS fit score: ${candidate.fit_score}/100) and was particularly impressed by your experience with ${topSkills}.\n\nWe would love to invite you to a 45-minute technical interview this week. Please reply with two preferred time slots.\n\nBest regards,\nHireOS Talent Acquisition`,
  };
}

export function createCandidatesRouter(db: QueryExecutor): Router {
  const router = Router();

  router.get(
    "/export",
    requireAuth,
    requireRole("recruiter"),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const format = req.query.format === "json" ? "json" : "csv";
        const statusFilter =
          typeof req.query.status === "string" ? req.query.status : undefined;
        const jobIdFilter =
          typeof req.query.jobId === "string" ? req.query.jobId : undefined;

        const clauses: string[] = [];
        const params: unknown[] = [];

        if (statusFilter && statusFilter !== "All") {
          params.push(statusFilter);
          clauses.push(`status = $${params.length}`);
        }
        if (jobIdFilter) {
          params.push(jobIdFilter);
          clauses.push(`job_id = $${params.length}`);
        }

        const whereSql =
          clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";

        const result = await db.query<CandidateRecord>(
          `SELECT id, job_id, full_name, email, role_title, resume_filename,
                  fit_score, status, matched_skills, partial_skills, missing_skills,
                  ats_formatting_checks, interview_questions, strengths, gaps,
                  summary, bias_audit_passed, llm_provider_used,
                  draft_invite_subject, draft_invite_body, invite_sent, created_at
           FROM candidates
           ${whereSql}
           ORDER BY fit_score DESC, created_at DESC`,
          params,
        );

        const ranked = result.rows.map((row, idx) => ({
          rank: idx + 1,
          ...row,
        }));

        if (format === "json") {
          res.setHeader(
            "Content-Disposition",
            'attachment; filename="hireos_candidates_shortlist.json"',
          );
          res.status(200).json({ exportedAt: new Date().toISOString(), count: ranked.length, candidates: ranked });
          return;
        }

        const header = [
          "Rank",
          "Full Name",
          "Email",
          "Role Title",
          "Fit Score",
          "Status",
          "Matched Skills",
          "Missing Skills",
          "Invite Sent",
          "Resume File",
        ].join(",");

        const lines = ranked.map((c) =>
          [
            c.rank,
            c.full_name,
            c.email ?? "",
            c.role_title,
            c.fit_score,
            c.status,
            (c.matched_skills ?? []).join("; "),
            (c.missing_skills ?? []).join("; "),
            c.invite_sent ? "Yes" : "No",
            c.resume_filename,
          ]
            .map(escapeCsvCell)
            .join(","),
        );

        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader(
          "Content-Disposition",
          'attachment; filename="hireos_candidates_shortlist.csv"',
        );
        res.status(200).send([header, ...lines].join("\n"));
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/",
    requireAuth,
    requireRole("recruiter"),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const statusFilter =
          typeof req.query.status === "string" ? req.query.status : undefined;
        const jobIdFilter =
          typeof req.query.jobId === "string" ? req.query.jobId : undefined;

        const clauses: string[] = [];
        const params: unknown[] = [];

        if (statusFilter && statusFilter !== "All") {
          params.push(statusFilter);
          clauses.push(`status = $${params.length}`);
        }
        if (jobIdFilter) {
          params.push(jobIdFilter);
          clauses.push(`job_id = $${params.length}`);
        }

        const whereSql =
          clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";

        const result = await db.query<CandidateRecord>(
          `SELECT id, job_id, full_name, email, role_title, resume_filename,
                  fit_score, status, matched_skills, partial_skills, missing_skills,
                  ats_formatting_checks, interview_questions, strengths, gaps,
                  summary, bias_audit_passed, llm_provider_used,
                  draft_invite_subject, draft_invite_body, invite_sent, created_at
           FROM candidates
           ${whereSql}
           ORDER BY fit_score DESC, created_at DESC`,
          params,
        );

        res.status(200).json({ candidates: result.rows });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/:id",
    requireAuth,
    requireRole("recruiter"),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const result = await db.query<CandidateRecord>(
          `SELECT id, job_id, full_name, email, role_title, resume_filename,
                  fit_score, status, matched_skills, partial_skills, missing_skills,
                  ats_formatting_checks, interview_questions, strengths, gaps,
                  summary, bias_audit_passed, llm_provider_used,
                  draft_invite_subject, draft_invite_body, invite_sent, created_at
           FROM candidates WHERE id = $1`,
          [req.params.id],
        );
        if (result.rows.length === 0) {
          throw new AppError(
            404,
            "Candidate record not found",
            "CANDIDATE_NOT_FOUND",
            false,
          );
        }
        res.status(200).json({ candidate: result.rows[0] });
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    "/:id/status",
    requireAuth,
    requireRole("recruiter"),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = statusUpdateSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            422,
            "Status must be Screened, Shortlisted, Review, or Rejected",
            "VALIDATION_ERROR",
            false,
          );
        }

        const updated = await db.query<CandidateRecord>(
          `UPDATE candidates
           SET status = $1
           WHERE id = $2
           RETURNING id, job_id, full_name, email, role_title, resume_filename,
                     fit_score, status, matched_skills, partial_skills, missing_skills,
                     ats_formatting_checks, interview_questions, strengths, gaps,
                     summary, bias_audit_passed, llm_provider_used,
                     draft_invite_subject, draft_invite_body, invite_sent, created_at`,
          [parsed.data.status, req.params.id],
        );
        if (updated.rows.length === 0) {
          throw new AppError(
            404,
            "Candidate record not found",
            "CANDIDATE_NOT_FOUND",
            false,
          );
        }
        res.status(200).json({ candidate: updated.rows[0] });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/:id/shortlist-invite",
    requireAuth,
    requireRole("recruiter"),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = shortlistInviteSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new AppError(
            422,
            parsed.error.issues[0]?.message ?? "Invalid invite payload",
            "VALIDATION_ERROR",
            false,
          );
        }

        const found = await db.query<CandidateRecord>(
          `SELECT id, job_id, full_name, email, role_title, resume_filename,
                  fit_score, status, matched_skills, partial_skills, missing_skills,
                  ats_formatting_checks, interview_questions, strengths, gaps,
                  summary, bias_audit_passed, llm_provider_used,
                  draft_invite_subject, draft_invite_body, invite_sent, created_at
           FROM candidates WHERE id = $1`,
          [req.params.id],
        );
        const candidate = found.rows[0];
        if (!candidate) {
          throw new AppError(
            404,
            "Candidate record not found",
            "CANDIDATE_NOT_FOUND",
            false,
          );
        }

        const defaults = buildDefaultInviteDraft(candidate);
        const subject =
          parsed.data.subject ?? candidate.draft_invite_subject ?? defaults.subject;
        const body =
          parsed.data.body ?? candidate.draft_invite_body ?? defaults.body;
        const recipientEmail = parsed.data.recipientEmail ?? candidate.email;

        const inviteRes = await db.query<{ id: string }>(
          `INSERT INTO shortlist_invites (candidate_id, job_id, recipient_email, subject, body, status)
           VALUES ($1, $2, $3, $4, $5, 'sent')
           RETURNING id`,
          [candidate.id, candidate.job_id, recipientEmail, subject, body],
        );

        const updatedRes = await db.query<CandidateRecord>(
          `UPDATE candidates
           SET status = 'Shortlisted',
               draft_invite_subject = $1,
               draft_invite_body = $2,
               invite_sent = TRUE
           WHERE id = $3
           RETURNING id, job_id, full_name, email, role_title, resume_filename,
                     fit_score, status, matched_skills, partial_skills, missing_skills,
                     ats_formatting_checks, interview_questions, strengths, gaps,
                     summary, bias_audit_passed, llm_provider_used,
                     draft_invite_subject, draft_invite_body, invite_sent, created_at`,
          [subject, body, candidate.id],
        );

        res.status(201).json({
          inviteId: inviteRes.rows[0]?.id,
          candidate: updatedRes.rows[0],
        });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
