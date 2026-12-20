import type { NextFunction, Request, Response } from "express";
import { config } from "../config.js";
import { AppError } from "./errorHandler.js";

export interface RateLimitOptions {
  /** Max requests allowed per key inside the window. */
  max: number;
  /** Window length in milliseconds. Defaults to config.rateLimit.windowMs. */
  windowMs?: number;
  /** Bucket key for a request. Defaults to the client IP. */
  keyGenerator?: (req: Request) => string;
}

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * Basic in-memory fixed-window rate limiter.
 *
 * Each call creates an independent limiter (fresh bucket map), so routers
 * built per-app in tests never share counters. State is per-process: behind
 * multiple replicas the effective limit is max * replicas, which is fine
 * for abuse dampening but not a hard quota.
 *
 * On excess it forwards AppError(429, ..., "RATE_LIMITED", retryable=true)
 * and sets Retry-After, so clients get the standard error envelope.
 */
export function createRateLimiter(options: RateLimitOptions) {
  const max = Math.max(1, Math.floor(options.max));
  const windowMs = options.windowMs ?? config.rateLimit.windowMs;
  const keyGenerator =
    options.keyGenerator ?? ((req: Request) => req.ip ?? "unknown");
  const buckets = new Map<string, Bucket>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();

    // Opportunistic cleanup so a long-lived process does not accumulate a
    // bucket per IP/user forever.
    if (buckets.size > 10_000) {
      for (const [key, bucket] of buckets) {
        if (bucket.resetAt <= now) buckets.delete(key);
      }
    }

    const key = keyGenerator(req);
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;

    res.setHeader("X-RateLimit-Limit", String(max));
    res.setHeader(
      "X-RateLimit-Remaining",
      String(Math.max(0, max - bucket.count)),
    );
    res.setHeader(
      "X-RateLimit-Reset",
      String(Math.ceil(bucket.resetAt / 1000)),
    );

    if (bucket.count > max) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((bucket.resetAt - now) / 1000),
      );
      res.setHeader("Retry-After", String(retryAfterSeconds));
      next(
        new AppError(
          429,
          "Too many requests. Please wait and try again.",
          "RATE_LIMITED",
          true,
        ),
      );
      return;
    }
    next();
  };
}

/** Rate limit keyed by authenticated user, falling back to IP. */
export function userOrIpKey(req: Request): string {
  return req.user?.sub ?? req.ip ?? "unknown";
}
