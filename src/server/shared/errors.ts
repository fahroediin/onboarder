export type ErrorCode =
  | "VALIDATION_ERROR"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "STATE_TRANSITION_ERROR"
  | "INTERNAL_ERROR";

export interface ErrorEnvelope {
  status: number;
  body: {
    error: {
      code: ErrorCode;
      message: string;
      details?: unknown;
    };
  };
}

/**
 * Base domain error carrying an HTTP status code and stable machine-readable code.
 */
export class DomainError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details?: unknown;

  constructor(
    status: number,
    code: ErrorCode,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = new.target.name;
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends DomainError {
  constructor(message: string, details?: unknown) {
    super(400, "VALIDATION_ERROR", message, details);
  }
}

export class UnauthorizedError extends DomainError {
  constructor(message = "Authentication required") {
    super(401, "UNAUTHORIZED", message);
  }
}

export class ForbiddenError extends DomainError {
  constructor(message = "Forbidden") {
    super(403, "FORBIDDEN", message);
  }
}

export class NotFoundError extends DomainError {
  constructor(message: string) {
    super(404, "NOT_FOUND", message);
  }
}

export class ConflictError extends DomainError {
  constructor(message: string, details?: unknown) {
    super(409, "CONFLICT", message, details);
  }
}

export class StateTransitionError extends DomainError {
  constructor(message: string, details?: unknown) {
    super(409, "STATE_TRANSITION_ERROR", message, details);
  }
}

/**
 * Maps any thrown value to a structured HTTP status and JSON error envelope.
 */
export function toErrorResponse(err: unknown): ErrorEnvelope {
  if (err instanceof DomainError) {
    return {
      status: err.status,
      body: {
        error: {
          code: err.code,
          message: err.message,
          ...(err.details !== undefined ? { details: err.details } : {}),
        },
      },
    };
  }

  return {
    status: 500,
    body: {
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected error occurred",
      },
    },
  };
}
