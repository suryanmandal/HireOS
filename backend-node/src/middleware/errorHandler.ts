import type { NextFunction, Request, Response } from "express";
import type { ApiErrorPayload } from "../types/index.js";

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly retryable: boolean;

  constructor(
    statusCode: number,
    message: string,
    code = "INTERNAL_ERROR",
    retryable = false,
  ) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.retryable = retryable;
  }
}

export function formatErrorPayload(
  message: string,
  code: string,
  retryable: boolean,
): ApiErrorPayload {
  return {
    error: message,
    code,
    retryable,
  };
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof AppError) {
    res
      .status(err.statusCode)
      .json(formatErrorPayload(err.message, err.code, err.retryable));
    return;
  }

  const message =
    err instanceof Error ? err.message : "An unexpected error occurred";
  console.error("[backend-node] Unhandled error:", err);
  res
    .status(500)
    .json(formatErrorPayload(message, "INTERNAL_SERVER_ERROR", false));
}
