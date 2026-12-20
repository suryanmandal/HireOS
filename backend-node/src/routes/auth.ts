import bcrypt from "bcryptjs";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { config } from "../config.js";
import type { QueryExecutor } from "../db/pool.js";
import { requireAuth, signAuthToken } from "../middleware/auth.js";
import { AppError } from "../middleware/errorHandler.js";
import type { PublicUser, UserRecord } from "../types/index.js";

const registerSchema = z.object({
  email: z.string().trim().email("Valid email address is required"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters long")
    .max(128),
  fullName: z.string().trim().min(2, "Full name is required").max(120),
  role: z.enum(["recruiter", "employee", "candidate"]),
});

const loginSchema = z.object({
  email: z.string().trim().email("Valid email address is required"),
  password: z.string().min(1, "Password is required"),
});

const guestSchema = z.object({
  role: z.enum(["recruiter", "employee", "candidate"]),
});

function toPublicUser(row: UserRecord): PublicUser {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    createdAt: row.created_at,
  };
}

export function createAuthRouter(db: QueryExecutor): Router {
  const router = Router();

  router.post(
    "/register",
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = registerSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            422,
            parsed.error.issues[0]?.message ?? "Invalid registration payload",
            "VALIDATION_ERROR",
            false,
          );
        }

        const email = parsed.data.email.toLowerCase();
        const existing = await db.query<{ id: string }>(
          "SELECT id FROM users WHERE email = $1",
          [email],
        );
        if (existing.rows.length > 0) {
          throw new AppError(
            409,
            "An account with this email already exists",
            "EMAIL_ALREADY_EXISTS",
            false,
          );
        }

        const passwordHash = await bcrypt.hash(parsed.data.password, 10);
        const inserted = await db.query<UserRecord>(
          `INSERT INTO users (email, password_hash, full_name, role)
           VALUES ($1, $2, $3, $4)
           RETURNING id, email, password_hash, full_name, role, created_at`,
          [email, passwordHash, parsed.data.fullName, parsed.data.role],
        );

        const user = toPublicUser(inserted.rows[0]);
        const token = signAuthToken({
          sub: user.id,
          email: user.email,
          fullName: user.fullName,
          role: user.role,
        });

        res.status(201).json({ token, user });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/login",
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = loginSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            422,
            parsed.error.issues[0]?.message ?? "Invalid login credentials",
            "VALIDATION_ERROR",
            false,
          );
        }

        const email = parsed.data.email.toLowerCase();
        const found = await db.query<UserRecord>(
          `SELECT id, email, password_hash, full_name, role, created_at
           FROM users WHERE email = $1`,
          [email],
        );
        const userRow = found.rows[0];
        if (!userRow) {
          throw new AppError(
            401,
            "Invalid email or password",
            "INVALID_CREDENTIALS",
            false,
          );
        }

        const valid = await bcrypt.compare(
          parsed.data.password,
          userRow.password_hash,
        );
        if (!valid) {
          throw new AppError(
            401,
            "Invalid email or password",
            "INVALID_CREDENTIALS",
            false,
          );
        }

        const user = toPublicUser(userRow);
        const token = signAuthToken({
          sub: user.id,
          email: user.email,
          fullName: user.fullName,
          role: user.role,
        });

        res.status(200).json({ token, user });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/guest",
    (req: Request, res: Response, next: NextFunction) => {
      try {
        if (!config.allowGuestWorkspace) {
          throw new AppError(
            403,
            "Guest workspace access is disabled in this environment. Please sign in.",
            "GUEST_DISABLED",
            false,
          );
        }
        const parsed = guestSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            422,
            "Guest workspace role must be 'recruiter', 'employee', or 'candidate'",
            "VALIDATION_ERROR",
            false,
          );
        }
        const role = parsed.data.role;
        const guestUser: PublicUser = {
          id: `guest-${role}`,
          email: `${role}-guest@hireos.io`,
          fullName:
            role === "recruiter"
              ? "Guest Recruiter"
              : role === "employee"
                ? "Guest Employee"
                : "Guest Candidate",
          role,
          isGuest: true,
          createdAt: new Date().toISOString(),
        };
        const token = signAuthToken({
          sub: guestUser.id,
          email: guestUser.email,
          fullName: guestUser.fullName,
          role: guestUser.role,
          isGuest: true,
        });
        res.status(200).json({ token, user: guestUser });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/me",
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (req.user?.isGuest) {
          res.status(200).json({
            user: {
              id: req.user.sub,
              email: req.user.email,
              fullName: req.user.fullName,
              role: req.user.role,
              isGuest: true,
              createdAt: new Date().toISOString(),
            },
          });
          return;
        }
        const found = await db.query<UserRecord>(
          `SELECT id, email, password_hash, full_name, role, created_at
           FROM users WHERE id = $1`,
          [req.user!.sub],
        );
        const userRow = found.rows[0];
        if (!userRow) {
          throw new AppError(404, "User account not found", "USER_NOT_FOUND", false);
        }
        res.status(200).json({ user: toPublicUser(userRow) });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
