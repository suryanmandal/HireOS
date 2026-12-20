import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import type { QueryExecutor } from "../db/pool.js";
import {
  assertPersistedUser,
  isSyntheticGuest,
  requireAuth,
  requireRole,
} from "../middleware/auth.js";
import type { CompanyRecord } from "../types/index.js";
import { parseBodyOr422 } from "./shared.js";

const createCompanySchema = z.object({
  name: z.string().trim().min(1, "Company name is required").max(255),
});

type CompanyRow = Omit<CompanyRecord, "role">;

function withRoleAlias(row: CompanyRow): CompanyRecord {
  return { ...row, role: row.member_role };
}

export function createCompaniesRouter(db: QueryExecutor): Router {
  const router = Router();

  router.post(
    "/",
    requireAuth,
    requireRole("recruiter"),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        assertPersistedUser(req);
        const data = parseBodyOr422(
          createCompanySchema,
          req.body,
          "Invalid company payload",
        );

        // Single statement: the company and the creator's owner membership
        // are created atomically.
        const inserted = await db.query<CompanyRow>(
          `WITH company AS (
             INSERT INTO companies (name, owner_id)
             VALUES ($1, $2)
             RETURNING id, name, owner_id, created_at
           ), member AS (
             INSERT INTO company_members (company_id, user_id, role)
             SELECT id, $2, 'owner' FROM company
           )
           SELECT id, name, owner_id, created_at, 'owner' AS member_role
           FROM company`,
          [data.name, req.user!.sub],
        );
        res.status(201).json({ company: withRoleAlias(inserted.rows[0]) });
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
        // Guests own no persisted companies; return an empty list rather
        // than querying with a synthetic (non-UUID) subject.
        if (isSyntheticGuest(req)) {
          res.status(200).json({ companies: [] });
          return;
        }
        const result = await db.query<CompanyRow>(
          `SELECT c.id, c.name, c.owner_id, c.created_at,
                  cm.role AS member_role
           FROM companies c
           JOIN company_members cm ON cm.company_id = c.id
           WHERE cm.user_id = $1
           ORDER BY c.created_at DESC`,
          [req.user!.sub],
        );
        res
          .status(200)
          .json({ companies: result.rows.map(withRoleAlias) });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
