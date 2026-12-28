export type AppErrorCode =
  | "validation"
  | "not_found"
  | "conflict"
  | "storage_unavailable"
  | "corrupt_data"
  | "unexpected";

export interface AppError {
  code: AppErrorCode;
  messageKey: string;
  fieldErrors?: Readonly<Record<string, string>>;
  retryable: boolean;
  cause?: unknown;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: AppError };

const APP_ERROR_CODES: ReadonlySet<string> = new Set<AppErrorCode>([
  "validation",
  "not_found",
  "conflict",
  "storage_unavailable",
  "corrupt_data",
  "unexpected",
]);

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((entry) => typeof entry === "string")
  );
}

/** Проверяет ошибку на границе application/adapters, не доверяя форме исключения. */
export function isAppError(value: unknown): value is AppError {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const candidate = value as Partial<AppError>;
  return (
    typeof candidate.code === "string" &&
    APP_ERROR_CODES.has(candidate.code) &&
    typeof candidate.messageKey === "string" &&
    candidate.messageKey.length > 0 &&
    typeof candidate.retryable === "boolean" &&
    (candidate.fieldErrors === undefined || isStringRecord(candidate.fieldErrors))
  );
}

export function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

export function fail<T = never>(error: AppError): Result<T> {
  return { ok: false, error };
}
