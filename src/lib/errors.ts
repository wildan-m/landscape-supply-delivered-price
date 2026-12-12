/**
 * Errors the service layer raises on purpose. Route handlers map them to HTTP
 * status codes and Server Actions turn them into form messages, so the same
 * rule (such as "only your own yard's listings") reads the same everywhere.
 */
export type AppErrorCode = "unauthorized" | "forbidden" | "not_found" | "invalid" | "conflict" | "rate_limited";

export class AppError extends Error {
  constructor(
    readonly code: AppErrorCode,
    message: string,
    /** Per-field messages for form validation errors. */
    readonly fields?: Record<string, string>,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const HTTP_STATUS: Record<AppErrorCode, number> = {
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  invalid: 422,
  conflict: 409,
  rate_limited: 429,
};

export const unauthorized = (message = "Sign in to continue.") => new AppError("unauthorized", message);
export const forbiddenError = (message = "You do not have access to this.") => new AppError("forbidden", message);
export const notFoundError = (message = "Not found.") => new AppError("not_found", message);
export const invalid = (message: string, fields?: Record<string, string>) => new AppError("invalid", message, fields);

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}
