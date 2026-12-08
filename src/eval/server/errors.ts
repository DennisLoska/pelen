export type EvalErrorCode =
  | "bad_request"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "payload_too_large"
  | "rate_limited"
  | "timeout"
  | "cancelled"
  | "internal";

export interface SafeEvalError {
  code: EvalErrorCode;
  status: number;
  message: string;
  retryable: boolean;
}

export interface EvalEngineErrorOptions {
  code: EvalErrorCode;
  status: number;
  message: string;
  retryable?: boolean;
  cause?: unknown;
}

const DEFAULT_INTERNAL_ERROR: Readonly<SafeEvalError> = Object.freeze({
  code: "internal",
  status: 500,
  message: "Evaluation request failed.",
  retryable: false,
});

/**
 * Client-safe evaluation engine error with explicit HTTP status, machine-readable code,
 * and retryability flag. Only construct with messages that are safe to surface to clients.
 */
export class EvalEngineError extends Error {
  readonly code: EvalErrorCode;
  readonly status: number;
  readonly retryable: boolean;

  constructor(options: EvalEngineErrorOptions) {
    super(options.message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "EvalEngineError";
    this.code = options.code;
    this.status = options.status;
    this.retryable =
      options.retryable ?? (options.code === "rate_limited" || options.code === "timeout");
  }
}

/**
 * Maps any thrown value to a client-safe evaluation error payload.
 * Preserves `EvalEngineError` fields verbatim and masks all unknown/upstream errors
 * so API keys, Bearer tokens, raw provider bodies, and stack traces are never leaked.
 */
export function sanitizeEvalError(err: unknown): SafeEvalError {
  if (err instanceof EvalEngineError) {
    return {
      code: err.code,
      status: err.status,
      message: err.message,
      retryable: err.retryable,
    };
  }

  return {
    code: DEFAULT_INTERNAL_ERROR.code,
    status: DEFAULT_INTERNAL_ERROR.status,
    message: DEFAULT_INTERNAL_ERROR.message,
    retryable: DEFAULT_INTERNAL_ERROR.retryable,
  };
}
