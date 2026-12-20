import { z } from "zod";
import { AppError } from "../middleware/errorHandler.js";

/** 0–100 integer score, as produced by the ATS analysis service. */
export const scoreSchema = z.number().int().min(0).max(100);

/**
 * Explicit consent to store/share resume data. Only literal `true` passes;
 * missing or `false` is a 422 via parseBodyOr422.
 */
export const consentSchema = z.literal(true, {
  message: "Consent is required to store and share your resume data",
});

/** Free-form analysis payload persisted as JSONB. */
export const analysisSchema = z.unknown().optional();

export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

/**
 * Validate a request body with zod, throwing the standard 422
 * VALIDATION_ERROR AppError (first issue message) on failure — the same
 * pattern the existing routes inline.
 */
export function parseBodyOr422<T>(
  schema: z.ZodType<T>,
  body: unknown,
  fallbackMessage = "Invalid request payload",
): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(
      422,
      parsed.error.issues[0]?.message ?? fallbackMessage,
      "VALIDATION_ERROR",
      false,
    );
  }
  return parsed.data;
}
