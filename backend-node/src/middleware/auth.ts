import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { config } from "../config.js";
import type { AuthTokenPayload, UserRole } from "../types/index.js";
import { AppError } from "./errorHandler.js";

declare global {
  namespace Express {
    interface Request {
      user?: AuthTokenPayload;
    }
  }
}

export function signAuthToken(payload: AuthTokenPayload): string {
  return jwt.sign(payload, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn as jwt.SignOptions["expiresIn"],
  });
}

export function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    next(
      new AppError(
        401,
        "Authentication token missing or malformed",
        "UNAUTHORIZED",
        false,
      ),
    );
    return;
  }

  const token = authHeader.slice("Bearer ".length).trim();
  try {
    const decoded = jwt.verify(token, config.jwtSecret) as AuthTokenPayload;
    req.user = decoded;
    next();
  } catch {
    next(
      new AppError(
        401,
        "Invalid or expired authentication token",
        "INVALID_TOKEN",
        false,
      ),
    );
  }
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Guest entry normally creates an ephemeral persisted users row (UUID
 * subject), so a guest candidate/recruiter can own analyses, applications
 * and companies for that browser session. Only the offline/synthetic
 * fallback token (subject like "guest-candidate", issued when the DB is
 * unreachable) has no users row and cannot own persisted records.
 */
export function isSyntheticGuest(req: Request): boolean {
  return Boolean(req.user?.isGuest && !UUID_RE.test(req.user.sub));
}

export function assertPersistedUser(req: Request): void {
  if (isSyntheticGuest(req)) {
    throw new AppError(
      403,
      "Guest workspace accounts cannot save data. Please create an account to continue.",
      "GUEST_NOT_ALLOWED",
      false,
    );
  }
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError(401, "Authentication required", "UNAUTHORIZED", false));
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      next(
        new AppError(
          403,
          `Access restricted to: ${allowedRoles.join(", ")}`,
          "FORBIDDEN_ROLE",
          false,
        ),
      );
      return;
    }
    next();
  };
}
