import { HttpError } from "./http/httpError.js";

export interface Pagination {
  limit: number;
  offset: number;
}

function parseInteger(value: string | null, field: string, fallback: number): number {
  if (value === null || value === "") return fallback;
  if (!/^-?\d+$/.test(value)) {
    throw new HttpError(400, "VALIDATION_ERROR", `${field} must be an integer`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new HttpError(400, "VALIDATION_ERROR", `${field} is out of range`);
  }
  return parsed;
}

export function parsePagination(searchParams: URLSearchParams): Pagination {
  const requestedLimit = parseInteger(searchParams.get("limit"), "limit", 25);
  const requestedOffset = parseInteger(searchParams.get("offset"), "offset", 0);

  return {
    limit: Math.min(Math.max(requestedLimit, 1), 100),
    offset: Math.max(requestedOffset, 0),
  };
}
