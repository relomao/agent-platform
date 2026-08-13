/** 统一错误响应格式（与 PROJECT_.md 第十九章一致） */
export interface ApiErrorShape {
  success: false;
  error: { code: string; message: string; details?: unknown };
}

export const ERROR_CODES = {
  VALIDATION_ERROR: "VALIDATION_ERROR",
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  NOT_FOUND: "NOT_FOUND",
  RATE_LIMITED: "RATE_LIMITED",
  UPSTREAM_ERROR: "UPSTREAM_ERROR",
  INTERNAL: "INTERNAL",
} as const;

export function apiError(code: string, message: string, details?: unknown): ApiErrorShape {
  return { success: false, error: { code, message, details } };
}

export class ApiException extends Error {
  constructor(public code: string, message: string, public status = 400, public details?: unknown) {
    super(message);
  }
}
