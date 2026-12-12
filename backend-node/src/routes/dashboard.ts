import { Router, type NextFunction, type Request, type Response } from "express";
import type { QueryExecutor } from "../db/pool.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

export function createDashboardRouter(db: QueryExecutor): Router {
  const router = Router();

  router.get(
    "/metrics",
    requireAuth,
    requireRole("recruiter"),
    async (_req: Request, res: Response, next: NextFunction) => {
      try {
        const [rolesRes, candidatesRes, policiesRes] = await Promise.all([
          db.query<{ count: string }>(
            "SELECT COUNT(*)::text AS count FROM jobs WHERE status = 'active'",
          ),
          db.query<{
            total: string;
            shortlisted: string;
            avg_score: string | null;
          }>(
            `SELECT
               COUNT(*)::text AS total,
               COUNT(*) FILTER (WHERE status = 'Shortlisted')::text AS shortlisted,
               ROUND(AVG(fit_score))::text AS avg_score
             FROM candidates`,
          ),
          db.query<{ count: string }>(
            "SELECT COUNT(*)::text AS count FROM policy_documents",
          ),
        ]);

        res.status(200).json({
          activeRoles: Number(rolesRes.rows[0]?.count ?? 0),
          resumesScreened: Number(candidatesRes.rows[0]?.total ?? 0),
          shortlistedCount: Number(candidatesRes.rows[0]?.shortlisted ?? 0),
          indexedPolicies: Number(policiesRes.rows[0]?.count ?? 0),
          avgFitScore: Number(candidatesRes.rows[0]?.avg_score ?? 0),
        });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
